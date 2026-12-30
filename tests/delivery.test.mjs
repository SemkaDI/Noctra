// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {PassThrough} from 'node:stream'
import {suggestedRate,splitUpload,pacingBlock,deliver,sendPart,watchPartIdle,menuRates,adaptiveRates,frameSize,viewerRate} from '../delivery.mjs'

function sink(){
 const result=new PassThrough()
 result.received=[]
 result.on('data',part=>result.received.push(part.toString()))
 return result
}

test('Same stream shares its encoder and preserves the MP4 prefix for a second viewer',async()=>{
 const input=new PassThrough(),a=sink(),b=sink()
 let starts=0,stops=0
 const create=()=>{starts++;return {stream:input,stop:()=>stops++}}
 deliver('1/0/6/0',a,create)
 const first=once(a,'data')
 input.write('header')
 await first
 deliver('1/0/6/0',b,create)
 assert.equal(starts,1)
 assert.deepEqual(b.received,['header'])
 const closed=once(a,'close')
 a.destroy()
 await closed
 assert.equal(stops,0)
 const done=once(b,'end')
 input.end('video')
 await done
 assert.deepEqual(b.received,['header','video'])
 assert.equal(stops,1)
})

test('Independent audio and quality settings keep separate encoders',async()=>{
 let count=0
 const complete=[]
 for(const key of ['2/0/6/0','2/0/6/1','2/0/3/0','2/5/6/0']){
  const out=sink()
  complete.push(once(out,'end').then(()=>assert.deepEqual(out.received,[key])))
  deliver(key,out,()=>{count++;return {stream:new PassThrough().end(key),stop(){}}})
 }
 await Promise.all(complete)
 assert.equal(count,4)
})

test('Backpressure on one output does not block a healthy viewer',async()=>{
 const stream=new PassThrough(),slow=new PassThrough({highWaterMark:1}),fast=sink()
 const key='3/0/6/1'
 deliver(key,slow,()=>({stream,stop(){}}))
 deliver(key,fast,()=>assert.fail('duplicate encoder'))
 const received=once(fast,'data')
 stream.write('a')
 await received
 assert.ok(slow.writableNeedDrain)
 const done=once(fast,'end')
 stream.end('b')
 await done
 assert.deepEqual(fast.received,['a','b'])
 slow.destroy()
})

test('Tunnel delivers finite responses in order, rejects simultaneous reads and reports EOF',async()=>{
 const pipe=new PassThrough({highWaterMark:768*1024})
 const job={pipe,next:0,touch(){}}
 const data=Buffer.alloc(830000,42),out=[]
 data[800000]=77
 const res={writeHead(status,headers){assert.equal(status,200);assert.ok(headers['Content-Length']<=768*1024)},end(chunk){out.push(chunk)}}
 const read=()=>sendPart(job,res,status=>status)
 const first=read()
 assert.equal(await read(),409)
 pipe.end(data)
 await first
 await read()
 assert.deepEqual(Buffer.concat(out),data)
 assert.equal(job.next,2)
 assert.equal(await read(),204)
})

test('Movie and tab quality share presets, with lower adaptive steps and a per-viewer ceiling',()=>{
 assert.deepEqual(menuRates,[3,6,8,15,0])
 assert.deepEqual(adaptiveRates,[.75,1.5,3,6,8,15])
 for(const rate of menuRates){
  assert.equal(viewerRate(rate,0),rate)
  assert.equal(viewerRate(rate,99),rate)
  assert.equal(viewerRate(rate,NaN),rate)
  for(const cap of adaptiveRates)assert.equal(viewerRate(rate,cap),Math.min(rate||Infinity,cap))
 }
 for(const rate of [6,8,15])assert.deepEqual(frameSize(rate),[1920,1080])
 assert.deepEqual(frameSize(3),[1280,720])
 assert.deepEqual(frameSize(.75),[640,360])
})

test('A high-rate fxTunnel response can carry a larger bounded fragment',async()=>{
 const pipe=new PassThrough({highWaterMark:1536*1024})
 const job={pipe,partSize:1536*1024,next:0,touch(){}}
 pipe.end(Buffer.alloc(2*1024*1024))
 let bytes=0
 const res={writeHead(status){assert.equal(status,200)},end(chunk){bytes=chunk.length}}
 await sendPart(job,res,assert.fail)
 assert.equal(bytes,1536*1024)
 await sendPart(job,res,assert.fail)
 assert.equal(bytes,512*1024)
})

test('A paused tunnel resumes at the same part and active playback still expires after 30 s',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout']})
 const pipe=new PassThrough({highWaterMark:768*1024})
 const job={pipe,next:3}
 let paused=true
 watchPartIdle(job,()=>paused)
 const chunk=Buffer.alloc(400*1024,23)
 pipe.write(chunk)
 for(let i=0;i<4;i++)t.mock.timers.tick(30000)
 assert.equal(pipe.destroyed,false)
 t.mock.timers.tick(17000)
 paused=false
 const res={writeHead(status){assert.equal(status,200)},end(bytes){assert.deepEqual(bytes,chunk)}}
 await sendPart(job,res,assert.fail)
 assert.equal(job.next,4)
 t.mock.timers.tick(29999)
 assert.equal(pipe.destroyed,false)
 t.mock.timers.tick(1)
 assert.equal(pipe.destroyed,true)
})

test('An abandoned paused tunnel cannot keep an encoder beyond 15 minutes',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout']})
 const job={pipe:new PassThrough()}
 watchPartIdle(job,()=>true)
 for(let i=0;i<29;i++)t.mock.timers.tick(30000)
 assert.equal(job.pipe.destroyed,false)
 t.mock.timers.tick(30000)
 assert.equal(job.pipe.destroyed,true)
})

test('The route estimate leaves headroom for peaks, audio and competing traffic',()=>{
 for(const bad of [NaN,Infinity,-5,0,undefined])assert.equal(suggestedRate(bad),null)
 assert.deepEqual([.2,2,4,5,9,12,25].map(suggestedRate),[.75,.75,1.5,3,6,8,15])
})

test('Sharing respects slow connections, manual quality and the room ceiling',()=>{
 const movie={mode:'file',duration:360,rate:15,bitrate:24},options={saver:true,uploadMbps:16}
 const three=[{},{},{}]
 assert.deepEqual(splitUpload(three,movie,options),[3,3,3])
 assert.deepEqual(splitUpload([{mbps:1},{},{}],movie,options),[.75,6,6])
 assert.deepEqual(splitUpload([{choice:1.5},{}],movie,options),[6,8])
 assert.deepEqual(splitUpload(three,{mode:'live',liveRate:3},options),[3,3,3])
 assert.deepEqual(splitUpload(three,{...movie,rate:0,bitrate:2},options),[0,0,0])
 assert.deepEqual(splitUpload(three,movie,{saver:true,uploadMbps:2}),[.75,.75,.75])
 assert.deepEqual(splitUpload(three,movie,{saver:false}),[15,15,15])
 assert.deepEqual(splitUpload(three,{...movie,radio:true,rate:0},options),[0,0,0])
 assert.deepEqual(splitUpload(three,{mode:'url'},options),[0,0,0])
})

test('Radmin uses route-specific limits without guessing a total upload budget',()=>{
 const peers=[{mbps:2.9},{mbps:30},{},{mbps:0}]
 const movie={mode:'file',duration:120,rate:6,bitrate:24}
 const saved=Object.freeze({saver:false,uploadMbps:2})
 assert.deepEqual(splitUpload(peers,movie,saved,true),[1.5,6,6,6])
 assert.deepEqual(splitUpload(peers,{mode:'live',liveRate:8},saved,true),[1.5,8,8,8])
 assert.deepEqual(splitUpload(peers,movie,saved,false),[6,6,6,6])
 const budget=Object.freeze({saver:true,uploadMbps:8})
 assert.deepEqual(splitUpload(peers,movie,budget,true),splitUpload(peers,movie,budget))
 assert.deepEqual(splitUpload(peers,{...movie,radio:true,rate:0},saved,true),[0,0,0,0])
 assert.deepEqual(splitUpload(peers,{mode:'url'},saved,true),[0,0,0,0])
})

test('Radmin retains compatible originals, including sources above the menu maximum',()=>{
 const file={mode:'file',duration:120,rate:0,bitrate:20}
 const viewers=[{mbps:40},{mbps:3},{}]
 assert.deepEqual(splitUpload(viewers,file,{},true),[0,1.5,0])
 assert.deepEqual(splitUpload(viewers,{...file,bitrate:1.9},{},true),[0,0,0])
 assert.deepEqual(splitUpload(viewers,{...file,duration:0},{},true),[0,0,0])
})

test('Radmin uses smaller writes on a constrained link and keeps a bounded block size',()=>{
 assert.equal(pacingBlock(500000,false),17500)
 assert.equal(pacingBlock(500000,true),8000)
 assert.equal(pacingBlock(5000000,true),32768)
 assert.equal(pacingBlock(10000,true),2048)
})
