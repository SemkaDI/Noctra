// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {admit,startFx} from '../tunnel.mjs'

test('Guest code, session binding, rate limit and rotation',()=>{
 const gate=admit('fx','секрет 🍿')
 const enter=(pin,room='a')=>{
  const res={setHeader(k,v){this.value=v},writeHead(s){this.status=s;return this},end(){}}
  gate.enter({headers:{'x-room':room,'x-pin':encodeURIComponent(pin)}},res,'test','a')
  return res
 }
 assert.equal(enter('секрет 🍿','b').status,403)
 assert.equal(enter('00000000').status,401)
 const result=enter('секрет 🍿')
 assert.equal(result.status,204)
 assert.match(result.value,/Secure; HttpOnly; SameSite=Strict/)
 const req={headers:{cookie:result.value.split(';')[0]}}
 assert.ok(gate.valid(req,'test'))
 assert.ok(!gate.valid(req,'other'))
 assert.ok(!admit().valid(req,'test'))
 for(let i=0;i<7;i++)assert.equal(enter('00000000').status,401)
 assert.equal(enter('секрет 🍿').status,429)
})

test('Funnel and Radmin use guest cookies, scoped to a single browser tab',()=>{
 for(const mode of ['fx','funnel','radmin']){
  const gate=admit(mode)
  const res={setHeader(k,v){this.value=v},writeHead(s){this.status=s;return this},end(){}}
  assert.equal(gate.protected,false)
  gate.enter({headers:{'x-room':'room'}},res,'viewer','room')
  assert.equal(res.status,204)
  assert.equal(res.value.includes('Secure'),mode!=='radmin')
  const req={headers:{cookie:res.value.split(';')[0]}}
  assert.ok(gate.valid(req,'viewer'))
  assert.ok(!gate.valid(req,'other'))
  gate.renew('viewer')
  gate.release('viewer')
  assert.ok(gate.valid(req,'viewer'))
  assert.ok(!admit(mode).valid(req,'viewer'))
 }
})

test('Only accept expected HTTPS address, release loopback listener on exit',async()=>{
 const child=new EventEmitter()
 let closed=false
 child.stop=()=>{}
 const launch=args=>{
  assert.equal(args[0],'http')
  assert.ok(args.includes('--no-inspect'))
  assert.ok(!args.includes('--insecure'))
  const name=args[args.indexOf('--domain')+1]
  queueMicrotask(()=>{
   child.emit('message','https://other.invalid\n')
   child.emit('message','HTTPS: https://'+name)
   child.emit('message','.fxtun.ru\n')
  })
  return child
 }
 const {guest,address}=await startFx((req,res)=>res.end(),()=>{closed=true},launch)
 assert.equal(guest.address().address,'127.0.0.1')
 assert.match(address,/^https:\/\/noctra-[a-f0-9]{20}\.fxtun\.ru$/)
 child.emit('exit',0)
 assert.ok(closed)
 assert.ok(!guest.listening)
})

import {fxFailure,loginFx,deviceInfo} from '../tunnel.mjs'
test('Only show device code with official browser URLs',()=>{
 const info=url=>deviceInfo('Open this URL in your browser: '+url+'\nand enter the code: \x1b[1mABCD-2345\x1b[0m\n')
 assert.equal(info('https://fxtun.ru/device').code,'ABCD-2345')
 for(const url of ['https://fxtun.dev.example.org/device','http://fxtun.ru/device','https://fxtun.ru@example.org/'])assert.equal(info(url),undefined)
 assert.match(fxFailure('not logged in'),/просит/)
 assert.match(fxFailure('dial tcp timeout fxtunnel login'),/недоступен/)
 assert.match(fxFailure('tunnel limit exceeded'),/лимит/)
 assert.doesNotMatch(fxFailure('unknown private output'),/private/)
})
test('Browser authorization accepts fragmented output, stops on cancellation and timeout',async()=>{
 for(const mode of ['success','abort','timeout']){
  const c=new AbortController(),child=new EventEmitter()
  let stopped=0,count=0
  const shown=[]
  child.showCode=value=>shown.push(value)
  child.stop=()=>stopped++
  const task=loginFx(c.signal,()=>count++,args=>{assert.deepEqual(args,['login']);return child},50)
  child.emit('message','Open this URL in your browser: https://fxtun.dev/dev')
  child.emit('message','ice\nand enter the code: TEST-ONLY\n')
  child.emit('message','waiting')
  assert.equal(count,1)
  assert.deepEqual(shown,['TEST-ONLY'])
  if(mode==='success'){child.emit('exit',0);await task}
  else {if(mode==='abort')c.abort();await assert.rejects(task)}
  assert.equal(stopped,1)
 }
})
