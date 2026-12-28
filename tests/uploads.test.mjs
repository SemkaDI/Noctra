// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {PassThrough,Readable} from 'node:stream'
import {setTimeout as delay} from 'node:timers/promises'
import {createUploads,validateUpload} from '../uploads.mjs'

const MiB=1024**2,GiB=1024**3
const stream=(...chunks)=>Readable.from(chunks)
const movie=(size=64)=>({name:'Фильм.MP4',size,music:false})
const song=(size=64)=>({name:'Title.mp3',size,music:true})
const mp4=n=>{
 const body=Buffer.alloc(n,17)
 body.writeUInt32BE(24);body.write('ftypisom',4)
 return body
}
const room=(t,options={})=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'noctra-upload-'))
 const store=createUploads({root,statfs:async()=>({bavail:64,bsize:GiB}),...options})
 t.after(()=>{store.close();fs.rmdirSync(root)})
 return {root,...store}
}

test('Guest upload accepts only a media basename and an explicit mode and size',()=>{
 assert.deepEqual(validateUpload({...movie(),path:'other'}),movie())
 assert.deepEqual(validateUpload(movie(8*GiB)),movie(8*GiB))
 assert.deepEqual(validateUpload(song(256*MiB)),song(256*MiB))
 for(const meta of [song(256*MiB+1),movie(8*GiB+1)])assert.throws(()=>validateUpload(meta),{code:'LIMIT'})
 for(const meta of [null,{},[],movie(0),movie(-2),movie(Infinity),movie('42'),movie(.2),{...movie(),music:0}])
  assert.throws(()=>validateUpload(meta),{code:'INVALID'})
 for(const name of ['../test.mp4','C:\\path\\x.mp4','a:b.mp4','a\x00b.mp4','a\u202eb.mp4','NUL.mp4','foo.mp4 ','x'.repeat(252)+'.mp4'])
  assert.throws(()=>validateUpload({...movie(),name}),{code:'INVALID'})
 for(const name of ['.mp4','..mp4','clip.m3u8','a.mp3','x.mp4.exe'])
  assert.throws(()=>validateUpload({...movie(),name}),{code:'FORMAT'})
 assert.throws(()=>validateUpload({...song(),name:'video.mkv'}),{code:'FORMAT'})
})

test('Owner, offsets and exact-byte retries are enforced without duplicating media',async t=>{
 const store=room(t)
 const meta=movie(MiB+33)
 const {id,chunkSize}=await store.begin('one',meta)
 assert.equal(chunkSize,MiB)
 const chunk=mp4(MiB),tail=Buffer.alloc(33,8)
 assert.equal(store.cancel('other',id),false)
 assert.throws(()=>store.take('other',id),{code:'STALE'})
 await assert.rejects(store.write('other',id,0,stream(chunk)),{code:'STALE'})
 const response={offset:MiB,complete:false}
 assert.deepEqual(await store.write('one',id,0,stream(chunk.subarray(0,6),chunk.subarray(6))),response)
 assert.deepEqual(await store.write('one',id,0,stream(chunk)),response)
 assert.throws(()=>store.take('one',id),{code:'OFFSET'})
 await assert.rejects(store.write('one',id,0,stream(Buffer.alloc(MiB))),{code:'OFFSET'})
 await assert.rejects(store.write('one',id,1,stream(tail)),{code:'OFFSET'})
 for(let i=0;i<2;i++)assert.deepEqual(await store.write('one',id,MiB,stream(tail)),{offset:meta.size,complete:true})
 const {path:filename,...returned}=store.take('one',id)
 assert.deepEqual(returned,meta)
 assert.equal(path.dirname(path.dirname(filename)),fs.realpathSync(store.root))
 assert.match(path.basename(filename),/^[a-f0-9]{48}\.mp4$/)
 assert.ok(!filename.includes(id))
 assert.deepEqual(fs.readFileSync(filename),Buffer.concat([chunk,tail]))
 assert.throws(()=>store.take('one',id),{code:'STALE'})
 assert.equal(store.release(filename),true)
 assert.equal(store.release(filename),false)
 assert.ok(!fs.existsSync(filename))
})

test('Only the declared number of bytes and a matching signature can finish a transfer',async t=>{
 const store=room(t)
 const {id}=await store.begin('owner',movie())
 for(const input of [stream(Buffer.alloc(63)),stream(Buffer.alloc(66)),stream(mp4(64),Buffer.alloc(1)),stream('text')])
  await assert.rejects(store.write('owner',id,0,input),{code:'INVALID'})
 await assert.rejects(store.write('owner',id,0,stream(Buffer.alloc(64))),{code:'FORMAT'})
 assert.throws(()=>store.take('owner',id),{code:'STALE'})
 const next=await store.begin('owner',song())
 await assert.rejects(store.write('owner',next.id,0,stream(mp4(64))),{code:'FORMAT'})
})

test('Supported audio and movie containers are recognized using their first bytes',async t=>{
 const store=room(t)
 const headers=[
  [false,['mp4','mov','m4v'],'\x00\x00\x00\x18ftypisom'],
  [true,['m4a'],'\x00\x00\x00\x18ftypM4A '],
  [false,['mkv','webm'],'\x1a\x45\xdf\xa3'],
  [false,['avi'],'RIFF0000AVI '],
  [true,['mp3'],'ID3'],[true,['mp3'],'\xff\xfb\x90\x00'],
  [true,['flac'],'fLaC'],[true,['wav'],'RIFF0000WAVE'],
  [true,['ogg'],'OggS\x00'],[true,['opus'],'OggS\x00\x00OpusHead'],
  [true,['aac'],'\xff\xf1'],[true,['aif','aiff'],'FORM0000AIFF'],
  [true,['wma'],'\x30\x26\xb2\x75\x8e\x66\xcf\x11\xa6\xd9\x00\xaa\x00\x62\xce\x6c'],
  [false,['wmv'],'\x30\x26\xb2\x75\x8e\x66\xcf\x11\xa6\xd9\x00\xaa\x00\x62\xce\x6c'],
  [false,['ts'],'G'.padEnd(188,'0').repeat(3)],
  [false,['m2ts'],'0000'+'G'.padEnd(192,'0').repeat(3)]
 ]
 for(const [music,extensions,magic] of headers)for(const ext of extensions){
  const payload=Buffer.alloc(640)
  payload.write(magic,0,'latin1')
  const {id}=await store.begin('guest',{music,name:'example.'+ext,size:payload.length})
  const result=await store.write('guest',id,0,stream(payload))
  assert.ok(result.complete,ext)
  assert.ok(store.release(store.take('guest',id).path))
 }
})

test('Concurrent and completed files count towards room limits until released',async t=>{
 const store=room(t)
 const started=store.begin('a',song())
 await assert.rejects(store.begin('a',movie()),{code:'BUSY'})
 const first=await started
 await store.write('a',first.id,0,stream(Buffer.alloc(64,'ID3')))
 const kept=store.take('a',first.id)
 const second=await store.begin('a',movie(8*GiB))
 await assert.rejects(store.begin('b',movie(4*GiB)),{code:'LIMIT'})
 assert.ok(store.release(kept.path))
 await store.begin('b',movie(4*GiB))
 await assert.rejects(store.begin('c',movie()),{code:'LIMIT'})
 assert.ok(store.cancel('a',second.id))
 await store.begin('c',movie())
 await store.begin('d',movie())
 await assert.rejects(store.begin('e',movie()),{code:'BUSY'})
})

test('The free-space check reserves other transfers and runs again before a write',async t=>{
 let bytes=3*GiB
 const store=room(t,{statfs:async()=>({bavail:bytes,bsize:1})})
 const first=await store.begin('a',movie(2*GiB))
 await assert.rejects(store.begin('b',movie()),{code:'SPACE'})
 assert.ok(store.cancel('a',first.id))
 const second=await store.begin('a',movie())
 bytes=GiB
 await assert.rejects(store.write('a',second.id,0,stream(mp4(64))),{code:'SPACE'})
})

test('Cancellation, competing writes and a room closing mid-transfer are safe',async t=>{
 const store=room(t)
 const {id}=await store.begin('a',movie())
 const upload=new PassThrough()
 const reading=store.write('a',id,0,upload)
 await assert.rejects(store.write('a',id,0,stream(mp4(64))),{code:'BUSY'})
 assert.throws(()=>store.take('a',id),{code:'BUSY'})
 assert.ok(store.cancel('a',id))
 await assert.rejects(reading,{code:'STALE'})
 const last=store.begin('b',movie())
 store.close()
 await assert.rejects(last,{code:'STALE'})
 await assert.rejects(store.begin('a',movie()),{code:'STALE'})
 assert.deepEqual(fs.readdirSync(store.root),[])
})

test('Expired jobs lose their reservation and shutdown never deletes foreign files',async t=>{
 const store=room(t,{timeoutMs:55})
 const {id}=await store.begin('a',movie())
 await delay(115)
 assert.throws(()=>store.take('a',id),{code:'STALE'})
 const next=await store.begin('a',movie())
 await store.write('a',next.id,0,stream(mp4(64)))
 const kept=store.take('a',next.id)
 const other=path.join(path.dirname(kept.path),'unrelated.txt')
 fs.writeFileSync(other,'keep',{flag:'wx'})
 try{
  assert.equal(store.release(other),false)
  store.close()
  assert.equal(fs.readFileSync(other,'utf8'),'keep')
  assert.ok(!fs.existsSync(kept.path))
 }finally{fs.unlinkSync(other)}
})

test('Connection reset mid-chunk leaves the last confirmed offset available for retry',async t=>{
 const store=room(t)
 const {id}=await store.begin('one',movie(MiB+64))
 await store.write('one',id,0,stream(mp4(MiB)))
 const interrupted=Readable.from((async function*(){
  yield Buffer.alloc(20)
  throw Object.assign(Error(),{code:'ECONNRESET'})
 })())
 await assert.rejects(store.write('one',id,MiB,interrupted),{code:'ECONNRESET'})
 const tail=Buffer.alloc(64,14)
 assert.equal((await store.write('one',id,MiB,stream(tail))).complete,true)
 assert.deepEqual(fs.readFileSync(store.take('one',id).path).subarray(MiB),tail)
})
