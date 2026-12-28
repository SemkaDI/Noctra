// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile} from 'node:fs/promises'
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

test('The room keeps separate movie and music queues and resumes both on pause', {timeout:14000}, async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'noctra-music-'))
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
  await reader.cancel()
 }finally{
  if(child.exitCode===null){child.stdin.end('stop\n');await once(child,'exit')}
 }
})
