// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,rm,rename} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'

const ffmpeg=path.resolve('runtime/ffmpeg.exe')
const skip=!existsSync(ffmpeg)||!existsSync('runtime/ffprobe.exe')
test('Seek previews require an active room session and never follow a previous movie',{skip,timeout:20000},async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'noctra-thumbs-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const clip=path.join(dir,'Локальный ролик.mp4')
 execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=10:d=6',
  '-c:v','libx264','-threads','1','-preset','ultrafast',clip],{windowsHide:true})
 const local=net.createServer().listen(0,'127.0.0.1')
 await once(local,'listening')
 const port=local.address().port
 await new Promise(resolve=>local.close(resolve))
 const host=randomUUID(),tab=randomUUID(),base='http://127.0.0.1:'+port+'/'
 const child=spawn(process.execPath,['server.mjs'],{windowsHide:true,env:{...process.env,
  PORT:String(port),NOCTRA_DATA:dir,LOCALAPPDATA:dir,HOST_KEY:host,ZAL_GUI:'1',OPEN_ZAL:'0'}})
 try{
  await once(child.stdout,'data')
  const headers={authorization:host,'X-Zal':'1','X-Noctra-Tab':tab}
  const location=(endpoint,id=tab)=>base+endpoint+'?id='+id
  assert.equal((await fetch(location('thumbnail'))).status,403)
  await (await fetch(base+'invite',{headers})).text()
  assert.equal((await fetch(location('thumbnail'))).status,403)
  const events=await fetch(location('events'))
  const reader=events.body.pipeThrough(new TextDecoderStream()).getReader()
  let text=''
  async function nextState(){
   for(;;){
    while(!text.includes('\n\n')){
     const chunk=await reader.read()
     assert.equal(chunk.done,false)
     text+=chunk.value
    }
    const idx=text.indexOf('\n\n'),entry=text.slice(0,idx)
    text=text.slice(idx+2)
    if(entry.startsWith('event: state\n'))return JSON.parse(entry.split('\ndata: ')[1])
   }
  }
  async function post(name,data){
   const response=await fetch(location(name),{method:'POST',headers,body:JSON.stringify(data)})
   assert.equal(response.status,200,await response.text())
  }
  await nextState()
  await post('open',{path:clip})
  const {movieKey}=await nextState()
  assert.ok(movieKey)
  const frame=(time,key=movieKey,id)=>fetch(location('thumbnail',id)+'&movie='+key+'&t='+time)
  assert.equal((await frame(1,movieKey,randomUUID())).status,403)
  assert.equal((await frame(1,'wrong')).status,404)
  for(const time of ['-2','1.2','6','NaN','002','1e4',''])assert.equal((await frame(time)).status,400)
  const response=await frame(1)
  assert.equal(response.status,200)
  assert.equal(response.headers.get('Content-Type'),'image/jpeg')
  assert.equal(response.headers.get('Cache-Control'),'no-store')
  const jpg=Buffer.from(await response.arrayBuffer())
  assert.equal(jpg.readUInt16BE(),0xffd8)
  assert.ok(jpg.length<65536)
  await wait(300)
  const another=await frame(4)
  assert.equal(another.status,200)
  assert.notDeepEqual(Buffer.from(await another.arrayBuffer()),jpg)
  await rename(clip,clip+'.bak')
  await wait(200)
  const cached=await frame(1)
  assert.equal(cached.status,200)
  assert.deepEqual(Buffer.from(await cached.arrayBuffer()),jpg)
  await post('clear',{})
  assert.equal((await frame(1)).status,404)
  await reader.cancel()
 }finally{
  if(child.exitCode===null){child.stdin.end('stop\n');await once(child,'exit')}
 }
})
