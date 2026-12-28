// SPDX-License-Identifier: GPL-3.0-only
import {randomBytes} from 'node:crypto'
import {createUploads,validateUpload} from './uploads.mjs'
import {audioLink} from './music.mjs'

const fail=code=>{throw Object.assign(new Error(code),{code})}
const clean=s=>String(s||'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim()
const owner=(c,row)=>c.person===row.person&&c.id===row.tab
const expiry=5*60*1000

// Only a canonical YouTube id can enter the queue without a host decision.
// Direct links are shown to the host before any browser fetches their content.
export function guestLink(d,parseLink){
 if((d.label!==undefined&&typeof d.label!=='string')||typeof d.src!=='string'||d.src.length>2048||clean(d.src)!==d.src||typeof d.music!=='boolean')fail('INVALID')
 try{
  const item=parseLink({src:d.src,label:clean(d.label).slice(0,90)})
  if(item.mode==='youtube')return item
  const url=new URL(item.src)
  if(url.protocol!=='https:'||url.port||!/^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/i.test(url.hostname)||
     /\.(?:local|localhost|internal|lan|home|arpa)$/i.test(url.hostname))fail('INVALID')
  if(d.music)return audioLink(item)
  if(!/\.(?:mp4|mov|m4v|webm|mkv|avi|ts|m2ts|wmv)$/i.test(url.pathname))fail('INVALID')
  return item
 }catch{fail('INVALID')}
}

export function submissions({root,parseLink,append,changed,now=Date.now,store}){
 const uploads=store||createUploads({root})
 const offers=new Map(),rates=new Map(),tempPaths=new Set()
 let enabled=true
 function list(){
  return [...offers.values()].filter(r=>!r.done).map(r=>({
   id:r.id,by:r.by,music:r.music,title:r.file?.name||r.link.title,size:r.file?.size,
   url:r.link?.src,status:r.status,offset:r.offset
  }))
 }
 function update(){changed(list())}
 function view(r){
  return {id:r.id,status:r.status,offset:r.offset,chunkSize:r.chunkSize,code:r.code}
 }
 function finish(r,status,code){
  if(r.done)return
  if(r.transfer){uploads.cancel(r.person,r.transfer);r.transfer=null}
  r.status=status;r.code=code;r.done=true;r.at=now()
  update()
 }
 function sweep(){
  const time=now()
  for(const [id,r] of offers){
   if(r.done&&time-r.at>60000)offers.delete(id)
   if(!r.done&&time-r.at>expiry)finish(r,'expired')
  }
  for(const [id,entries] of rates)if(time-entries.at(-1)>60000)rates.delete(id)
 }
 const timer=setInterval(sweep,15000)
 timer.unref()
 function submit(c,d){
  sweep()
  if(d.action==='status'||d.action==='cancel'){
   const r=offers.get(d.id)
   if(!r||!owner(c,r))fail('STALE')
   if(d.action==='cancel')finish(r,'canceled')
   return view(r)
  }
  if(!enabled)fail('DISABLED')
  if(d.action!=='offer'||typeof d.music!=='boolean'||!c.guest||!c.person)fail('INVALID')
  const pending=[...offers.values()].filter(r=>!r.done)
  const mine=pending.filter(r=>r.person===c.person)
  const recent=(rates.get(c.person)||[]).filter(t=>now()-t<60000)
  if(recent.length>=10||mine.length>=4||pending.length>=24||offers.size>=192)fail('BUSY')
  rates.set(c.person,[...recent,now()])
  const r={id:randomBytes(20).toString('hex'),tab:c.id,person:c.person,by:clean(c.name).slice(0,24)||'Guest',
   status:'pending',at:now(),music:d.music,offset:0}
  if(d.kind==='file'){
   if(mine.some(item=>item.file))fail('BUSY')
   r.file=validateUpload({name:d.name,size:d.size,music:d.music})
   if(clean(r.file.name)!==r.file.name)fail('INVALID')
  }else if(d.kind==='link'){
   r.link=guestLink(d,parseLink)
   if(r.link.mode==='youtube'){
    append(r.music,{...r.link,by:r.by})
    return {status:'added'}
   }
  }else fail('INVALID')
  offers.set(r.id,r);update()
  return view(r)
 }
 async function review({id,accept}){
  sweep()
  const r=offers.get(id)
  if(!r||r.done||typeof accept!=='boolean')fail('STALE')
  if(!accept){finish(r,'declined');return}
  if(r.status!=='pending')fail('STALE')
  if(r.link){
   try{append(r.music,{...r.link,by:r.by})}
   catch(e){finish(r,'failed',e.code);throw e}
   finish(r,'added');return
  }
  r.status='starting'
  try{
   const t=await uploads.begin(r.person,r.file)
   if(r.done){uploads.cancel(r.person,t.id);return}
   r.transfer=t.id;r.chunkSize=t.chunkSize;r.status='uploading';r.at=now()
   update()
  }catch(e){finish(r,'failed',e.code);throw e}
 }
 async function write(c,id,offset,stream){
  const r=offers.get(id)
  if(!r||!owner(c,r)||!r.transfer||r.done||r.status!=='uploading')fail('STALE')
  if(r.writing)fail('BUSY')
  r.writing=true
  try{
   const result=await uploads.write(c.person,r.transfer,offset,stream)
   if(r.done)fail('STALE')
   r.offset=result.offset;r.at=now()
   if(result.complete){
    const uploaded=uploads.take(c.person,r.transfer);r.transfer=null
    try{
     append(r.music,{mode:'file',path:uploaded.path,title:uploaded.name,by:r.by,temporary:true})
     tempPaths.add(uploaded.path)
    }catch(e){uploads.release(uploaded.path);throw e}
    finish(r,'added')
   }else if(!r.reported||r.at-r.reported>1200){r.reported=r.at;update()}
   return view(r)
  }catch(e){
   if(!['BUSY','OFFSET','ECONNRESET','ERR_STREAM_PREMATURE_CLOSE','ABORT_ERR'].includes(e.code))finish(r,'failed',e.code)
   throw e
  }finally{r.writing=false}
 }
 function reset(music){
  for(const r of offers.values())if(music===undefined||music===r.music)finish(r,'canceled')
 }
 function collect(paths){
  const keep=new Set(paths.filter(Boolean).map(p=>p.toLowerCase()))
  for(const p of tempPaths)if(!keep.has(p.toLowerCase())){uploads.release(p);tempPaths.delete(p)}
 }
 return {submit,review,list,write,collect,reset,
  get enabled(){return enabled},
  setEnabled(on){enabled=!!on;if(!enabled)reset()},
  close(){clearInterval(timer);uploads.close()}
 }
}
