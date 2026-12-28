// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {guestLink,submissions} from '../contributions.mjs'

const guest={guest:true,id:'first-tab',person:'private-profile-id',name:'Alex'}
const secondTab={...guest,id:'second-tab'}
const stranger={...guest,person:'someone-else'}
const file={action:'offer',kind:'file',music:true,name:'Track.mp3',size:128}
const link={action:'offer',kind:'link',music:false,src:'https://example.invalid/movie.mp4?ticket=private',label:'Film'}
const youtube={...link,music:true,src:'https://youtu.be/abcdefghijk'}
const diskPath='C:\\private\\temporary.mp3'

function parseLink({src,label}){
 const url=new URL(src)
 if(url.protocol!=='https:'||url.username||url.password)throw Error()
 if(url.hostname==='youtu.be'&&/^\/[\w-]{11}$/.test(url.pathname))
  return {mode:'youtube',src:url.pathname.slice(1),title:label}
 return {mode:'url',src:url.href,title:label}
}

function setup(t,overrides={}){
 const calls=[],items=[],updates=[]
 let time=1000
 const store={
  async begin(person,meta){calls.push(['begin',person,meta]);return {id:'private-transfer-id',chunkSize:64}},
  async write(person,id,offset){calls.push(['write',person,id]);return {offset:offset+64,complete:offset===64}},
  take(person,id){calls.push(['take',person,id]);return {path:diskPath,...file}},
  cancel(person,id){calls.push(['cancel',person,id])},
  release(path){calls.push(['release',path])},
  close(){calls.push(['close'])},
  ...overrides.store
 }
 const api=submissions({store,parseLink,now:()=>time,changed:list=>updates.push(list),
  append:overrides.append||((music,item)=>items.push({music,item}))})
 t.after(()=>api.close())
 return {api,calls,items,updates,advance:ms=>{time+=ms},
  status:id=>api.submit(guest,{action:'status',id})}
}

test('Only parsed YouTube ids go straight to the queue. Direct links require a decision',async t=>{
 const {api,items,updates,status}=setup(t)
 assert.deepEqual(api.submit(guest,youtube),{status:'added'})
 assert.deepEqual(items,[{music:true,item:{mode:'youtube',src:'abcdefghijk',title:'Film',by:'Alex'}}])
 const request=api.submit(guest,{...link,mode:'youtube',path:'C:\\local.mp4',by:'Host',accept:true})
 assert.equal(request.status,'pending')
 assert.equal(items.length,1)
 assert.equal(updates.at(-1)[0].url,link.src)
 assert.equal(updates.at(-1)[0].by,'Alex')
 assert.doesNotMatch(JSON.stringify(request),/ticket|example|private|first-tab/)
 assert.doesNotMatch(JSON.stringify(api.list()),/private-profile-id|first-tab|local\.mp4/)
 assert.throws(()=>api.submit(guest,{action:'review',id:request.id,accept:true}),{code:'INVALID'})
 await api.review({id:request.id,accept:true})
 assert.deepEqual(items[1],{music:false,item:{mode:'url',src:link.src,title:'Film',by:'Alex'}})
 assert.equal(status(request.id).status,'added')
 await assert.rejects(api.review({id:request.id,accept:true}),{code:'STALE'})
 const next=api.submit(guest,{...link,music:true,src:'https://example.invalid/song.flac'})
 await api.review({id:next.id,accept:false})
 assert.equal(status(next.id).status,'declined')
 assert.deepEqual(api.list(),[])
 assert.equal(items.length,2)
})

test('Guest links reject local addresses, credentials, wrong categories and invalid input',()=>{
 for(const src of ['http://example.invalid/movie.mp4','https://127.0.0.1/x.mp4','https://[::1]/x.mp4',
  'https://box.local/x.mp4','https://user@example.invalid/x.mp4','https://example.invalid:8443/x.mp4',
  'https://example.invalid/a.html?x=.mp4','https://example.invalid/a.mp3','https://example.invalid/x.mp4\n']){
  assert.throws(()=>guestLink({...link,src},parseLink),{code:'INVALID'})
 }
 for(const fields of [{music:'false'},{label:{}},{src:42},{src:'x'.repeat(2049)},{music:true,src:'https://example.invalid/a.html'}])
  assert.throws(()=>guestLink({...link,...fields},parseLink),{code:'INVALID'})
 assert.equal(guestLink({...link,label:'\u202e'+'a'.repeat(91)},parseLink).title,'a'.repeat(90))
})

test('File uploads are gated by approval, profile and originating tab. Internal ids and paths stay private',async t=>{
 const {api,items,calls,updates,status}=setup(t)
 const {id}=api.submit(guest,file)
 await assert.rejects(api.write(guest,id,0,{}),{code:'STALE'})
 assert.equal(calls.length,0)
 await api.review({id,accept:true})
 assert.equal(status(id).status,'uploading')
 await assert.rejects(api.review({id,accept:true}),{code:'STALE'})
 for(const peer of [secondTab,stranger]){
  for(const action of ['cancel','status'])assert.throws(()=>api.submit(peer,{action,id}),{code:'STALE'})
  await assert.rejects(api.write(peer,id,0,{}),{code:'STALE'})
 }
 assert.equal(calls.length,1)
 assert.equal((await api.write(guest,id,0,{})).offset,64)
 assert.equal(items.length,0)
 assert.equal((await api.write(guest,id,64,{})).status,'added')
 await assert.rejects(api.write(guest,id,64,{}),{code:'STALE'})
 assert.deepEqual(items,[{music:true,item:{mode:'file',path:diskPath,title:file.name,by:'Alex',temporary:true}}])
 assert.doesNotMatch(JSON.stringify([updates,status(id)]),/private|first-tab|temporary\.mp3/)
 api.collect([diskPath.toUpperCase(),null])
 assert.equal(calls.at(-1)[0],'take')
 api.collect([]);api.collect([])
 assert.deepEqual(calls.filter(([op])=>op==='release'),[['release',diskPath]])
})

test('Disabling additions cancels active transfers. Reset only affects the requested library',async t=>{
 const {api,calls,status}=setup(t)
 const song=api.submit(guest,file),movie=api.submit(guest,link)
 await api.review({id:song.id,accept:true})
 api.reset(false)
 assert.equal(status(movie.id).status,'canceled')
 assert.equal(status(song.id).status,'uploading')
 api.setEnabled(false)
 assert.equal(status(song.id).status,'canceled')
 assert.deepEqual(calls.at(-1),['cancel',guest.person,'private-transfer-id'])
 assert.throws(()=>api.submit(guest,youtube),{code:'DISABLED'})
 await assert.rejects(api.write(guest,song.id,0,{}),{code:'STALE'})
 api.setEnabled(true)
 assert.equal(api.submit(guest,link).status,'pending')
})

test('Per-person, room and time limits apply across tabs and immediate additions',t=>{
 const {api,advance,status}=setup(t)
 const {id}=api.submit(guest,file)
 assert.throws(()=>api.submit(secondTab,file),{code:'BUSY'})
 for(let i=0;i<3;i++)api.submit(guest,link)
 assert.throws(()=>api.submit(secondTab,link),{code:'BUSY'})
 for(let i=0;i<20;i++)api.submit({...guest,person:'guest'+i},link)
 assert.throws(()=>api.submit(stranger,link),{code:'BUSY'})
 advance(300001)
 api.submit(stranger,link)
 assert.equal(status(id).status,'expired')
 for(let i=0;i<10;i++)api.submit(guest,youtube)
 assert.throws(()=>api.submit(secondTab,youtube),{code:'BUSY'})
 advance(60001)
 assert.equal(api.submit(secondTab,youtube).status,'added')
 assert.throws(()=>status(id),{code:'STALE'})
})

test('Late completion after cancellation cannot start an upload or append to the queue',async t=>{
 const begin=Promise.withResolvers(),write=Promise.withResolvers()
 const {api,calls,items,status}=setup(t,{store:{begin:()=>begin.promise,write:()=>write.promise}})
 const {id}=api.submit(guest,file)
 const starting=api.review({id,accept:true})
 api.submit(guest,{id,action:'cancel'})
 begin.resolve({id:'job',chunkSize:64})
 await starting
 assert.deepEqual(calls,[['cancel',guest.person,'job']])
 assert.equal(status(id).status,'canceled')
 const next=api.submit(guest,file)
 await api.review({id:next.id,accept:true})
 const writing=api.write(guest,next.id,0,{})
 await assert.rejects(api.write(guest,next.id,0,{}),{code:'BUSY'})
 api.setEnabled(false)
 write.resolve({offset:file.size,complete:true})
 await assert.rejects(writing,{code:'STALE'})
 assert.equal(status(next.id).status,'canceled')
 assert.equal(items.length,0)
})

test('A queue that fills during a transfer releases the completed temporary file',async t=>{
 const {api,calls,status}=setup(t,{append(){throw Object.assign(Error(),{code:'FULL'})}})
 const {id}=api.submit(guest,file)
 await api.review({id,accept:true})
 await api.write(guest,id,0,{})
 await assert.rejects(api.write(guest,id,64,{}),{code:'FULL'})
 assert.deepEqual(calls.at(-1),['release',diskPath])
 assert.equal(status(id).status,'failed')
 assert.equal(status(id).code,'FULL')
 assert.deepEqual(api.list(),[])
})
