// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {backgroundStore} from '../background.mjs'

const ffmpeg=path.resolve('runtime/ffmpeg.exe'),ffprobe=path.resolve('runtime/ffprobe.exe')
const skip=!fs.existsSync(ffmpeg)||!fs.existsSync(ffprobe)
function setup(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'noctra-bg-test-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const root=path.join(dir,'profile'),source=path.join(dir,'Тишина.wav')
 const options={ffmpeg,ffprobe,root,inputOptions:['-protocol_whitelist','file','-format_whitelist','mp3,wav']}
 const manifest=path.join(root,'noctra-background.json')
 fs.mkdirSync(root)
 return {dir,root,source,options,manifest}
}
function silence(file){
 execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-t','1',
  '-metadata','title=do not copy this','-c:a','pcm_s16le',file],{windowsHide:true})
}

test('Malformed or foreign background settings never select or delete an external file',async t=>{
 const {root,source,options,manifest}=setup(t)
 fs.writeFileSync(source,'unrelated')
 for(const text of ['{','a'.repeat(5000),JSON.stringify({format:'noctra-background-v1',id:'../other',title:'bad',path:source,duration:1,size:9})]){
  fs.writeFileSync(manifest,text)
  const store=backgroundStore(options)
  assert.equal(store.current,null)
  store.clear()
  assert.equal(fs.readFileSync(manifest,'utf8'),text)
  assert.equal(fs.readFileSync(source,'utf8'),'unrelated')
 }
 const store=backgroundStore(options)
 await assert.rejects(store.select('../relative.wav'),{code:'INVALID'})
 await assert.rejects(store.select(source,AbortSignal.abort()),{name:'AbortError'})
 assert.equal(fs.readdirSync(root).length,1)
})

test('Background survives restart without source, strips metadata and replaces only its own MP3',{skip},async t=>{
 const {root,source,options,manifest}=setup(t)
 silence(source)
 const store=backgroundStore(options)
 const first=await store.select(source)
 assert.match(first.id,/^[a-f0-9]{32}$/)
 assert.equal(first.title,path.basename(source))
 assert.equal(path.dirname(first.path),root)
 assert.ok(first.duration>=.95&&first.duration<1.1)
 assert.equal(first.size,fs.statSync(first.path).size)
 assert.ok(!fs.readFileSync(manifest,'utf8').includes('profile'))
 assert.ok(!fs.readFileSync(manifest,'utf8').includes(path.basename(path.dirname(source))))
 const data=JSON.parse(execFileSync(ffprobe,['-v','error','-show_format','-show_streams','-of','json',first.path],{windowsHide:true}))
 assert.equal(data.streams.length,1)
 assert.equal(data.streams[0].codec_name,'mp3')
 assert.equal(Number(data.streams[0].bit_rate),160000)
 assert.ok(!JSON.stringify(data).includes('do not copy this'))
 const secondFile=path.join(path.dirname(source),'second.wav')
 fs.renameSync(source,secondFile)
 const restarted=backgroundStore(options)
 assert.deepEqual(restarted.current,first)
 const second=await restarted.select(secondFile)
 assert.notEqual(first.id,second.id)
 assert.equal(fs.existsSync(first.path),false)
 assert.deepEqual(backgroundStore(options).current,second)
 restarted.clear()
 restarted.clear()
 assert.equal(restarted.current,null)
 assert.equal(backgroundStore(options).current,null)
 assert.deepEqual(fs.readdirSync(root),[])
 assert.ok(fs.existsSync(secondFile))
})

test('Invalid, canceled and failed conversions keep the previous background intact',{skip},async t=>{
 const {root,source,options,dir}=setup(t)
 silence(source)
 const store=backgroundStore(options)
 const first=await store.select(source)
 const before=fs.readdirSync(root)
 const bad=path.join(dir,'bad.wav')
 fs.writeFileSync(bad,'bad')
 await assert.rejects(store.select(bad))
 const task=new AbortController()
 const next=store.select(source,task.signal)
 await assert.rejects(store.select(source),{code:'BUSY'})
 task.abort()
 await assert.rejects(next,{name:'AbortError'})
 const broken=backgroundStore({...options,ffmpeg:path.join(dir,'missing.exe')})
 await assert.rejects(broken.select(source),{code:'FAILED'})
 assert.deepEqual(fs.readdirSync(root),before)
 assert.deepEqual(store.current,first)
 assert.deepEqual(backgroundStore(options).current,first)
 const pending=store.select(source)
 store.clear()
 await assert.rejects(pending,{name:'AbortError'})
 assert.deepEqual(fs.readdirSync(root),[])
})

test('Reject tracks longer than an hour before converting and preserve externally replaced files',{skip},async t=>{
 const {root,source,options,dir}=setup(t)
 const long=path.join(dir,'long.wav')
 execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','anullsrc=r=8000:cl=mono',
  '-t','3601','-c:a','pcm_u8',long],{windowsHide:true})
 const store=backgroundStore(options)
 await assert.rejects(store.select(long),{code:'LIMIT'})
 assert.deepEqual(fs.readdirSync(root),[])
 silence(source)
 const track=await store.select(source)
 fs.writeFileSync(track.path,'unrelated')
 assert.equal(backgroundStore(options).current,null)
 store.clear()
 assert.equal(fs.readFileSync(track.path,'utf8'),'unrelated')
})
