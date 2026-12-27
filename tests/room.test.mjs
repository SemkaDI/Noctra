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
   const {room}=await (await fetch(base+'invite',{headers})).json()
   assert.ok(room)
   const query='?id='+tab
   assert.equal((await fetch(base+'time?id='+randomUUID())).status,403)
   const stream=await fetch(base+'events'+query)
   const reader=stream.body.getReader()
   await reader.read()
   const send=async(method,body)=>assert.equal((await fetch(base+method+query,{method:'POST',headers,body:JSON.stringify(body)})).status,200)
   const set='settings'+query+'&limit=3&funnel=false&radmin=false'
   assert.equal((await fetch(base+set,{method:'POST',headers:{'X-Zal':'1'}})).status,403)
   assert.equal((await fetch(base+set,{method:'POST',headers})).status,200)
   assert.equal((await fetch(base+'invite',{headers})).status,200)
   assert.equal((await fetch(base+'settings'+query+'&limit=0',{method:'POST',headers})).status,400)
   assert.equal((await (await fetch(base+'invite',{headers})).json()).settings.limit,3)
   await send('url',{src:address})
   const data=new TextDecoder().decode((await reader.read()).value)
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
