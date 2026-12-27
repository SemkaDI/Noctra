// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {PassThrough} from 'node:stream'
import {deliver,sendPart} from '../delivery.mjs'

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
