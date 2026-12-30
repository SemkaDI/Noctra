// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdtemp,readFile,rm,unlink} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'

test('Playback history survives server restart, with no raw URLs', {timeout:18000}, async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'noctra-test-'))
 const address='https://example.invalid/movie.mp4'
 for(let pass=0;pass<2;pass++){
  const probe=net.createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const port=probe.address().port
  await new Promise(resolve=>probe.close(resolve))
  const secret=randomUUID()
  const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,BIND:'127.0.0.1',PORT:String(port),NOCTRA_DATA:dir,HOST_KEY:secret,OPEN_ZAL:'0',ZAL_GUI:'1'},stdio:['pipe','pipe','inherit']})
  try{
   await once(child.stdout,'data')
   const base='http://127.0.0.1:'+port+'/'
   const tab=randomUUID()
   const headers={authorization:secret,'X-Zal':'1','X-Noctra-Tab':tab}
   const page=await fetch(base)
   if(!pass){
    // Check the final module with all server-supplied helpers and translations.
    const script=(await page.text()).match(/<script type="module">([\s\S]+?)<\/script>/)?.[1]
    assert.ok(script)
    execFileSync(process.execPath,['--input-type=module','--check'],{input:script,windowsHide:true})
   }
   assert.match(page.headers.get('content-security-policy'),/script-src 'sha256-/)
   assert.equal(page.headers.get('referrer-policy'),'no-referrer')
   assert.equal(page.headers.get('x-frame-options'),'DENY')
   assert.equal((await fetch(base+'invite')).status,403)
   const {room,settings}=await (await fetch(base+'invite',{headers})).json()
   assert.equal(settings.guestAdds,true)
   assert.ok(room)
   const query='?id='+tab
   assert.equal((await fetch(base+'time?id='+randomUUID())).status,403)
   const stream=await fetch(base+'events'+query)
   const reader=stream.body.getReader()
   await reader.read()
   const send=async(method,body)=>assert.equal((await fetch(base+method+query,{method:'POST',headers,body:JSON.stringify(body)})).status,200)
   const set='settings'+query+'&limit=3&funnel=false&radmin=false'
   assert.equal((await fetch(base+set,{method:'POST',headers:{'X-Zal':'1'}})).status,403)
   for(const action of ['review','suggest','upload']){
    const result=await fetch(base+action+query,{method:'POST',headers:{'X-Zal':'1'},body:'{}'})
    assert.equal(result.status,403)
   }
   assert.equal((await fetch(base+set+'&guestAdds=false',{method:'POST',headers})).status,200)
   assert.equal((await (await fetch(base+'invite',{headers})).json()).settings.guestAdds,false)
   assert.equal((await fetch(base+'invite',{headers})).status,200)
   assert.equal((await fetch(base+'settings'+query+'&limit=0',{method:'POST',headers})).status,400)
   assert.equal((await (await fetch(base+'invite',{headers})).json()).settings.limit,3)
   await send('url',{src:address})
   // A single read can contain any number of SSE frames, including a split frame.
   let data=''
   const decoder=new TextDecoder()
   while(!data.includes(address)||!data.slice(data.indexOf(address)).includes('\n\n')){
    const next=await reader.read()
    assert.equal(next.done,false)
    data+=decoder.decode(next.value,{stream:true})
   }
   data=data.slice(data.lastIndexOf('event: state',data.indexOf(address)))
   assert.match(data,new RegExp('"resume":'+(pass?42:0)))
   await send('sync',{playing:false,t:42,rev:1})
   await send('clear',{})
   const history=await readFile(path.join(dir,'positions.json'),'utf8')
   assert.equal(JSON.parse(history)[0][1],42)
   assert(!history.includes('example.invalid'))
   await reader.cancel()
  }finally{
   if(child.exitCode===null){child.stdin.end('stop\n');await once(child,'exit')}
  }
 }
})

async function withRoom(dir,check){
 const probe=net.createServer()
 probe.listen(0,'127.0.0.1')
 await once(probe,'listening')
 const port=probe.address().port
 await new Promise(resolve=>probe.close(resolve))
 const secret=randomUUID(),tab=randomUUID()
 const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,BIND:'127.0.0.1',PORT:String(port),NOCTRA_DATA:dir,HOST_KEY:secret,OPEN_ZAL:'0',ZAL_GUI:'1'},stdio:['pipe','pipe','inherit']})
 try{
  await once(child.stdout,'data')
  const base='http://127.0.0.1:'+port+'/'
  const headers={authorization:secret,'X-Zal':'1','X-Noctra-Tab':tab}
  await (await fetch(base+'invite',{headers})).text()
  const query='?id='+tab
  const stream=await fetch(base+'events'+query)
  const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader()
  let rest=''
  async function read(type){
   for(;;){
    while(!rest.includes('\n\n')){
     const chunk=await reader.read()
     assert.ok(!chunk.done)
     rest+=chunk.value
    }
    const end=rest.indexOf('\n\n'),entry=rest.slice(0,end)
    rest=rest.slice(end+2)
    if(entry.startsWith('event: '+type+'\n'))return JSON.parse(entry.split('\ndata: ')[1])
   }
  }
  async function post(method,body,status=200,auth=headers){
   const response=await fetch(base+method+query,{method:'POST',headers:auth,body:JSON.stringify(body)})
   assert.equal(response.status,status,method+': '+await response.text())
  }
  await check({read,post,headers,base,query})
  await reader.cancel()
 }finally{
  if(child.exitCode===null){child.stdin.end('stop\n');await once(child,'exit')}
 }
}

test('The room keeps separate movie and music queues and resumes both on pause', {timeout:14000}, async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'noctra-music-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 await withRoom(dir,async({read,post,headers})=>{
  await read('queue')
  await post('radio',{enabled:true},403,{...headers,authorization:''})
  await post('url',{src:'https://example.invalid/movie.mp4'})
  const movie=await read('state')
  await post('sync',{playing:false,t:46,rev:movie.rev})
  await read('state')
  await post('enqueue',{src:'https://example.invalid/next.mp4'})
  const cinema=await read('queue')
  await post('radio',{enabled:true})
  const music=await read('state')
  assert.equal(music.radio,true)
  assert.deepEqual(await read('queue'),[])
  await post('playlist',{action:'path',config:{path:'relative.mp3'}},400)
  await post('enqueue',{src:'https://example.invalid/page.html'},400)
  const config={format:'noctra-radio',version:1,tracks:[
   {url:'https://example.invalid/a.mp3?private=1',title:'One'},
   {youtube:'https://youtu.be/abcdefghijk',title:'Two'},
   {url:'https://example.invalid/b.flac',title:'Three'}
  ]}
  await post('playlist',{action:'import',config})
  const imported=await read('state'),queue=await read('queue')
  assert.equal(queue.length,3)
  assert.doesNotMatch(JSON.stringify(queue),/private|example\.invalid|abcdefghijk/)
  await post('next',{rev:imported.rev,uid:queue[0].uid})
  const track=await read('state')
  assert.equal(track.trackId,queue[0].uid)
  await post('sync',{playing:false,rev:track.rev,t:18})
  await read('state')
  await post('shuffle',{rev:track.rev},403,{...headers,authorization:''})
  await post('shuffle',{rev:track.rev})
  assert.equal(await read('mix'),true)
  const mixed=await read('queue')
  assert.equal(mixed[0].uid,track.trackId)
  assert.notDeepEqual(mixed,queue)
  await post('radio',{enabled:false})
  const film=await read('state')
  assert.equal(film.t,46);assert.equal(film.playing,false)
  assert.equal(film.src,movie.src)
  assert.deepEqual(await read('queue'),cinema)
  await post('radio',{enabled:true})
  const restored=await read('state')
  assert.equal(restored.trackId,track.trackId)
  assert.equal(restored.t,18);assert.equal(restored.playing,false)
  assert.equal(await read('mix'),true)
  assert.deepEqual(await read('queue'),mixed)
  await post('shuffle',{rev:track.rev},409)
  await post('shuffle',{rev:restored.rev})
  assert.deepEqual(await read('queue'),queue)
 })
})

test('Only the host sets stream quality, with Auto restored on demand',{timeout:14000},async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'noctra-rate-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 await withRoom(dir,async({read,post,headers})=>{
  const initial=await read('state')
  assert.equal(initial.outputRate,null)
  await post('rate',{rev:initial.rev,rate:15},403,{...headers,authorization:''})
  for(const rate of [1.5,0.75,'3',7,-1])await post('rate',{rev:initial.rev,rate},400)
  for(const rate of [3,6,8,15,0,null]){
   await post('rate',{rev:initial.rev,rate})
   assert.equal((await read('state')).outputRate,rate)
  }
  await post('rate',{rev:initial.rev+1,rate:3},400)
  await post('radio',{enabled:true})
  const music=await read('state')
  await post('rate',{rev:music.rev,rate:3},400)
 })
})

const ffmpeg=path.resolve('runtime/ffmpeg.exe')
test('Idle music survives restarting the room, stops on pause and returns after the last item',{
 timeout:22000,skip:!existsSync(ffmpeg)||!existsSync('runtime/ffprobe.exe')
},async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'noctra-idle-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const file=path.join(dir,'silence.wav')
 execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-t','1','-c:a','pcm_s16le',file],{windowsHide:true})
 let id
 await withRoom(dir,async({read,post})=>{
  await read('queue')
  await post('radio',{enabled:true})
  const music=await read('state')
  await read('queue')
  await post('playlist',{action:'path',config:{path:file,label:'Intermission'}})
  const [item]=await read('queue')
  await post('next',{rev:music.rev,uid:item.uid})
  await read('state')
  await post('background',{action:'current',uid:'wrong'},400)
  await post('background',{action:'current',uid:item.uid})
  const track=await read('background')
  assert.equal(track.title,'Intermission')
  assert.equal(track.since,0)
  assert.ok(!JSON.stringify(track).includes('silence.wav'))
  id=track.id
 })
 await unlink(file)
 await withRoom(dir,async({read,post,headers,base,query})=>{
  const track=(await read('state')).background
  assert.equal(track.id,id)
  assert.ok(track.since>0)
  const url=base+'background'+query+'&track='+id
  assert.equal((await fetch(url+'x')).status,404)
  assert.equal((await fetch(url.replace(query,'?id='+randomUUID()))).status,403)
  const part=await fetch(url,{headers:{Range:'bytes=0-63'}})
  assert.equal(part.status,206)
  assert.equal((await part.arrayBuffer()).byteLength,64)
  await post('background',{action:'clear'},403,{...headers,authorization:''})
  await post('url',{src:'https://example.invalid/movie.mp4'})
  const movie=await read('state')
  assert.equal(movie.background.since,0)
  await post('sync',{playing:false,t:5,rev:movie.rev})
  assert.equal((await read('state')).background.since,0)
  assert.equal((await fetch(url)).status,404)
  await post('next',{rev:movie.rev,ended:true})
  assert.ok((await read('state')).background.since>0)
  assert.equal((await fetch(url,{method:'HEAD'})).status,200)
  await post('background',{action:'clear'})
  assert.equal(await read('background'),null)
  assert.equal((await fetch(url)).status,404)
 })
})

test('The room shares one countdown, cancels on pause and honours opt-out', {timeout:14000}, async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'noctra-clock-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 await withRoom(dir,async({read,post,headers,base,query})=>{
  await read('queue')
  assert.equal((await fetch(base+'bandwidth'+query,{headers})).status,403)
  await post('retest',{},409)
  await post('hello',{})
  await post('optimize-radmin',{enabled:true},403)
  assert.equal((await fetch(base+'settings'+query+'&limit=3&uploadMbps=1',{method:'POST',headers})).status,400)
  await post('url',{src:'https://example.invalid/first.mp4'})
  const {rev}=await read('state')
  const sync=async(playing,t,seek=false)=>{
   await post('sync',{playing,t,rev,seek})
   return read('state')
  }
  const before=Date.now(),first=await sync(true,0)
  assert.equal(first.countdown,true)
  assert.ok(first.at>=before+3000&&first.at<=Date.now()+3000)
  assert.equal((await sync(true,11,true)).at,first.at)
  assert.equal((await sync(false,11)).countdown,false)
  assert.equal((await sync(true,11)).countdown,true)
  await sync(false,11)
  const url=base+'settings'+query+'&limit=3&saver=true&uploadMbps=5&countdown=false'
  assert.equal((await fetch(url,{method:'POST',headers})).status,200)
  const started=await sync(true,11)
  assert.equal(started.countdown,false)
  assert.ok(started.at<Date.now()+3000)
 })
})

test('Crossfade only serves a pending local track to the current room and revokes it on cancel',{
 timeout:18000,skip:!existsSync(ffmpeg)||!existsSync('runtime/ffprobe.exe')
},async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'noctra-fade-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 await withRoom(dir,async({read,post,headers,base,query})=>{
  const initial=await read('crossfade')
  assert.equal(initial.enabled,false)
  await post('crossfade',{enabled:true,repeat:false},403,{...headers,authorization:''})
  await post('crossfade',{enabled:true},400)
  await post('radio',{enabled:true})
  const music=await read('state')
  await read('queue')
  let queue
  for(const name of ['first','second']){
   const file=path.join(dir,name+'.wav')
   execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-t','9','-c:a','pcm_s16le',file],{windowsHide:true})
   await post('playlist',{action:'path',config:{path:file,label:name}})
   queue=await read('queue')
  }
  await post('crossfade',{enabled:true,repeat:false})
  assert.equal((await read('crossfade')).pair,null)
  await post('next',{rev:music.rev,uid:queue[0].uid})
  const first=await read('state')
  assert.ok(!first.countdown)
  const {pair}=await read('crossfade')
  assert.equal(pair.uid,queue[1].uid)
  assert.equal(pair.seconds,3)
  assert.ok(!JSON.stringify(pair).includes('.wav'))
  const url=base+'video'+query+'&rev='+first.rev+'&fade='+pair.id
  assert.equal((await fetch(url+'x')).status,404)
  assert.equal((await fetch(url.replace(query,'?id='+randomUUID()))).status,403)
  const part=await fetch(url,{headers:{Range:'bytes=0-63'}})
  assert.equal(part.status,206)
  assert.equal((await part.arrayBuffer()).byteLength,64)
  await post('crossfade',{enabled:false,repeat:false})
  assert.equal((await read('crossfade')).pair,null)
  assert.equal((await fetch(url)).status,404)
 })
})
