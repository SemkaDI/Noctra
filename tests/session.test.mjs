// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {participants,expire,idleMs,fits} from '../presence.mjs'
import {admit} from '../tunnel.mjs'

test('Same profile counts once across tabs, same names on different devices stay distinct',()=>{
 const gate=admit('funnel')
 function login(id,proof){
  const res={setHeader(k,v){this.value=v},writeHead(s){this.status=s;return this},end(){}}
  gate.enter({headers:{'x-room':'local','x-noctra-profile':proof}},res,id,'local')
  if(res.status!==204)return res.status
  const req={headers:{cookie:res.value.split(';')[0]}}
  assert.ok(!gate.valid(req,'different'))
  return {...gate.session(req,id),guest:true,name:'Иван'}
 }
 const a=login('a','1'.repeat(64)),b=login('b','1'.repeat(64)),c=login('c','2'.repeat(64))
 assert.equal(login('a','2'.repeat(64)),409)
 assert.equal(participants([a,b]).length,1)
 assert.equal(participants([a,b,c]).length,2)
 assert.equal(fits([a],b.person,1),true)
 assert.equal(fits([a],c.person,1),false)
 assert.equal(participants([a,b,{admin:true},{admin:true}]).length,2)
})

test('Idle expiry only removes stale connections',()=>{
 const gone=[]
 const list=new Map([0,1,2].map(n=>[{destroy(){gone.push(n)}},{last:n*30000}]))
 expire(list,idleMs+100)
 assert.deepEqual(gone,[0])
})

test('Public signal rows show quality, stale measurements and no session identifiers',()=>{
 const now=Date.now()
 const row=participants([12,110,210,405,5].map((ms,i)=>({guest:true,name:'A',person:String(i),ms,sample:now-(i===4?14000:0)})))
 assert.deepEqual(row.map(x=>x.level),[4,3,2,1,0])
 assert.equal(row[4].ms,null)
 assert.ok(row.every(x=>!('person' in x)&&!('sample' in x)))
})

test('fxTunnel exits automatically by default and preserves explicit preference across restarts',async t=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const home=await mkdtemp(join(tmpdir(),'noctra-prefs-'))
 const previous=process.env.NOCTRA_DATA
 t.after(async()=>{
  if(previous===undefined)delete process.env.NOCTRA_DATA
  else process.env.NOCTRA_DATA=previous
  await rm(home,{recursive:true,force:true})
 })
 process.env.NOCTRA_DATA=home
 await writeFile(join(home,'network.json'),JSON.stringify({limit:4,encoder:'auto',radmin:true}))
 const config=await import('../connection.mjs?before')
 assert.equal(config.settings().fx,true)
 config.saveSettings(new URLSearchParams({limit:4,encoder:'auto',radmin:true,fx:false}))
 const saved=await import('../connection.mjs?after')
 assert.deepEqual(saved.settings(),{limit:4,encoder:'auto',radmin:true,fx:false,funnel:false,saver:false,uploadMbps:16,countdown:true})
 saved.saveSettings(new URLSearchParams({limit:6,fx:true}))
 assert.equal(saved.settings().fx,true)
 saved.saveSettings(new URLSearchParams({limit:6,saver:true,uploadMbps:24,countdown:false}))
 const changed=await import('../connection.mjs?bandwidth')
 assert.equal(changed.settings().saver,true)
 assert.equal(changed.settings().uploadMbps,24)
 assert.equal(changed.settings().countdown,false)
 for(const value of [-1,0,1.5,1001,'oops'])assert.throws(()=>changed.saveSettings(new URLSearchParams({limit:6,uploadMbps:value})))
 assert.equal(changed.settings().uploadMbps,24)
})
