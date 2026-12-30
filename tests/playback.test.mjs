// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {adaptiveRates} from '../delivery.mjs'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {streamMeter,clockShift,chooseStep,bufferMonitor,bufferPolicy,playbackPlan,recoveryLead,networkSample,uploadGap,upgradeCooldown} from '../playback.mjs'

test('A measured 2.4 Mbps stream skips the unsustainable 3 Mbps step',()=>{
 const slow=streamMeter(),fast=streamMeter()
 slow.receive(700,0)
 for(let i=0;i<17;i++){
  const t=2500+i*100
  slow.receive(30000,t)
  fast.receive(110000,t)
 }
 assert.equal(slow.speed(4100),2.4)
 assert.equal(chooseStep(adaptiveRates,6,slow.speed(4100)),1.5)
 assert.equal(fast.speed(4100),8.8)
 assert.equal(slow.speed(4901),0)
 assert.equal(chooseStep(adaptiveRates,6,slow.speed(4901)),3)
 assert.equal(chooseStep(adaptiveRates,.75,.1),0)
 assert.equal(chooseStep(adaptiveRates,15,.3),.75)
})

test('Throughput ignores startup, adapts to a changing link and expires during pause',()=>{
 const meter=streamMeter()
 meter.receive(1024,0)
 for(let i=0;i<11;i++)meter.receive(120000,5000+i*100)
 assert.equal(meter.speed(6000),0)
 for(let i=1;i<=35;i++)meter.receive(90000,6000+i*100)
 assert.equal(meter.speed(9500),7.2)
 meter.receive(40000,15000)
 assert.equal(meter.speed(15000),0)
})

test('Clock synchronization tolerates a 15 second clock difference and asymmetric ping spikes',()=>{
 const steady=[{rtt:44,shift:-15005},{rtt:40,shift:-15000},{rtt:42,shift:-14998}]
 assert.equal(clockShift(steady,0),-15000)
 const burst=Array.from({length:10},()=>({rtt:780,shift:-14600}))
 assert.equal(clockShift([...steady,...burst],-15000),-15000)
 assert.ok(Math.abs(clockShift(burst,-15000)+15000)<=18)
})

test('Consistent high RTT adds read-ahead without imposing a multi-second start delay',()=>{
 const samples=(...values)=>values.map(rtt=>({rtt}))
 const low=bufferPolicy(samples(22,21,24,23),false,false,false)
 const slow=bufferPolicy(samples(320,335,327,334),false,false,false)
 const spike=bufferPolicy(samples(22,21,24,23,1800),false,false,false)
 const jitter=bufferPolicy(samples(220,670,900,520,490,300),false,true,true)
 assert.ok(slow.ahead>low.ahead&&slow.paused>low.paused)
 assert.ok(slow.target<1&&slow.target>low.target)
 assert.ok(spike.target<.7)
 assert.ok(jitter.target>slow.target&&jitter.target<=1.7)
 assert.ok(jitter.ahead<=20)
 assert.ok(bufferPolicy(samples(400,500,2200),true,true,true).target<=2.6)
})

test('Cold-seek catch-up preserves buffered frames and normal viewing does not jump early',()=>{
 const start={delta:.72,ahead:.92,remaining:100,goal:.58,playing:true,cold:true,rate:1}
 const partial=playbackPlan(start)
 assert.ok(partial.catchUp>0&&partial.catchUp<start.delta)
 assert.ok(start.ahead-partial.catchUp>=.42)
 assert.equal(partial.canLand,false)
 const warm=playbackPlan({...start,ahead:1.55})
 assert.equal(warm.canLand,true)
 assert.equal(warm.jump,true)
 assert.equal(warm.catchUp,start.delta)
 assert.equal(playbackPlan({...start,cold:false,ahead:1.55}).jump,false)
 assert.equal(playbackPlan({...start,ahead:.3}).catchUp,0)
 assert.equal(playbackPlan({...start,delta:-.65}).catchUp,0)
})

test('A small drift is corrected smoothly only where supported and with data to spare',()=>{
 const playback={delta:.28,ahead:1.4,remaining:10,goal:.7,playing:true,rate:1}
 assert.equal(playbackPlan(playback).speed,1.02)
 assert.equal(playbackPlan({...playback,delta:-.25}).speed,.98)
 for(const change of [{firefox:true},{radio:true},{host:true},{ahead:.5},{playing:false}]){
  assert.equal(playbackPlan({...playback,...change}).speed,1)
 }
 assert.equal(playbackPlan({...playback,delta:2,ahead:2.1}).canLand,false)
 assert.equal(playbackPlan({...playback,delta:2,ahead:2.1,remaining:.1}).canLand,true)
})

// Run only these small client functions, with in-memory streams, no browser or network.
const page=readFileSync(new URL('../index.html',import.meta.url),'utf8')
function clientFunction(name,end,context){
 const first=page.indexOf('function '+name+'(')
 const last=page.indexOf(end,first)
 assert.ok(first>0&&last>first)
 return runInNewContext(page.slice(first,last)+'\n'+name,context)
}

test('A repeated sync reuses a seek already in flight but cannot cross audio, bitrate or revision changes',()=>{
 const job={controller:new AbortController(),audio:2,rate:3,rev:4,received:Date.now()}
 const ctx={fileStream:job,elapsed:()=>50,bufferedAt:()=>0,v:{currentTime:0},
  s:{rev:4},localRate:3,audioIndex:2,closeFileStream(){throw Error('restart')}}
 const seek=clientFunction('seekStream','function control(',ctx)
 seek(50.42)
 // A user seek just beyond a mature buffer still needs a new request.
 ctx.bufferedAt=()=>10
 assert.throws(()=>seek(60.42),/restart/)
 ctx.bufferedAt=()=>0
 assert.throws(()=>seek(49),/restart/)
 assert.throws(()=>seek(53),/restart/)
 for(const change of [{audio:3},{rate:6},{rev:6},{received:Date.now()-3500}]){
  ctx.fileStream={...job,...change}
  assert.throws(()=>seek(50.42),/restart/)
 }
})

test('Tunnel prefetch overlaps only one part, preserves order and stops at EOF',async()=>{
 const requested=[],parts=[]
 const fxParts=clientFunction('fxParts','async function transport(',{
  fetch:async path=>{
   const seq=Number(new URL(path,'https://room.invalid').searchParams.get('seq'))
   requested.push(seq)
   if(seq===2)return new Response(null,{status:204})
   const stream=new ReadableStream({start(c){parts[seq]=c}})
   return new Response(stream,{headers:{'Content-Type':'application/octet-stream'}})
  },
  crypto:globalThis.crypto,Response,ReadableStream,api:path=>'/'+path+'?id=guest'
 })
 const response=fxParts('/video?id=guest',new AbortController().signal)
 const done=response.arrayBuffer()
 await new Promise(resolve=>setImmediate(resolve))
 assert.deepEqual(requested,[0,1])
 parts[1].enqueue(Uint8Array.of(3,4));parts[1].close()
 await new Promise(resolve=>setImmediate(resolve))
 assert.deepEqual(requested,[0,1])
 parts[0].enqueue(Uint8Array.of(1,2));parts[0].close()
 assert.deepEqual([...new Uint8Array(await done)],[1,2,3,4])
 assert.deepEqual(requested,[0,1,2])
})

test('Recovery reserves a measured round trip and transfer time without waiting a fixed 3.2 s',()=>{
 const measured=recoveryLead(359,2.4,1.5,.9,true)
 assert.ok(measured>1.5&&measured<1.65)
 assert.ok(recoveryLead(40,2.4,1.5,.9,true)<measured)
 assert.ok(recoveryLead(359,1.5,1.5,.9,true)>measured)
 assert.ok(recoveryLead(40,undefined,6,.6,false)>.8)
 assert.equal(recoveryLead(5000,1.2,3,1.7,true),3.2)
})

test('High, stable RTT does not renew congestion or repeat warnings, spikes and losses do',()=>{
 let high=false,last=0,alerts=0,blockedUntil=0
 for(let now=0;now<=150000;now+=2500){
  const ping=now%5000?355:345
  const p=networkSample(ping,340,last,0,true,high)
  if(p.notifyHigh)alerts++
  if(p.unstable)blockedUntil=now+16000
  high=p.high;last=ping
 }
 assert.equal(alerts,1)
 assert.equal(blockedUntil,0)
 assert.equal(networkSample(212,200,last,0,true,high).high,true)
 assert.equal(networkSample(170,170,last,0,true,high).high,false)
 assert.equal(networkSample(470,345,last,0,true,high).unstable,true)
 assert.equal(networkSample(355,345,last,1,true,high).unstable,true)
 assert.equal(networkSample(195,40,180,0,true,false).loaded,true)
})
test('Upload spacing protects live video and low buffers but frees capacity with a healthy reserve',()=>{
 const stable={playing:true,live:false,ahead:8,underLoad:false,high:false}
 assert.equal(uploadGap(stable),320)
 assert.equal(uploadGap({...stable,high:true}),480)
 for(const change of [{ahead:1},{underLoad:true},{live:true,high:true}]){
  assert.equal(uploadGap({...stable,...change}),1600)
 }
 assert.equal(uploadGap({...stable,live:true,playing:false}),700)
 assert.equal(uploadGap({...stable,playing:false}),80)
})
test('Failed quality probes back off, then return to the default cooldown after sustained recovery',()=>{
 let cooldown=upgradeCooldown(120000,0,500000)
 assert.equal(cooldown,120000)
 for(const expected of [240000,480000,900000,900000]){
  cooldown=upgradeCooldown(cooldown,500000,510000)
  assert.equal(cooldown,expected)
 }
 assert.equal(upgradeCooldown(cooldown,500000,560000),120000)
})

test('Fullscreen controls fade only while the video can play and the toolbar is free',()=>{
 const ctx={
  v:{paused:false,ended:false,seeking:false,readyState:4},
  s:{mode:'file',playing:true},toolbar:{contains:()=>true},document:{activeElement:{}},
  locked:false,drag:false,keyboardPanel:false,pointerOverPanel:false,
  canDetectDropdown:false,quality:{matches:()=>true}
 }
 const canFade=clientFunction('canFadeControls','function wake(',ctx)
 assert.equal(canFade(),true)
 for(const [object,key,value] of [
  [ctx.v,'paused',true],[ctx.v,'seeking',true],[ctx.v,'ended',true],[ctx.v,'readyState',2],
  [ctx.s,'playing',false],[ctx,'locked',true],[ctx,'drag',true],[ctx,'pointerOverPanel',true],
  [ctx,'keyboardPanel',true],[ctx,'canDetectDropdown',true]
 ]){
  const was=object[key]
  object[key]=value
  assert.equal(canFade(),false,key)
  object[key]=was
 }
 ctx.s={mode:'live',playing:false}
 assert.equal(canFade(),true)
 ctx.v.paused=true
 assert.equal(canFade(),false)
})

test('Pausing before the fullscreen timeout wins over the pending hide callback',()=>{
 const idle=new Set(),ctx={
  isFull:()=>true,canFadeControls:()=>true,main:{classList:{add:key=>idle.add(key),remove:key=>idle.delete(key)}},
  timerUI:null,clearTimeout(){},setTimeout:cb=>cb
 }
 const wake=clientFunction('wake','function updateToolbarSpace(',ctx)
 wake()
 ctx.canFadeControls=()=>false
 ctx.timerUI()
 assert.ok(!idle.has('idle'))
 ctx.canFadeControls=()=>true
 wake()
 ctx.timerUI()
 assert.ok(idle.has('idle'))
 wake()
 assert.ok(!idle.has('idle'))
})

test('Signal icons use four compact segments and give missing samples a neutral label',()=>{
 const document={createElement(tag){
  return {tag,dataset:{},children:[],append(el){this.children.push(el)},setAttribute(k,v){this[k]=v}}
 }}
 const icon=clientFunction('signalBars','const probes=',{document,ui:x=>x})
 for(const level of [0,1,2,3,4,undefined]){
  const el=icon(level)
  assert.equal(el.children.length,4)
  assert.ok(el.children.every(node=>node.tag==='span'))
  assert.equal(el.children.filter(node=>node.className!=='off').length,level||0)
  assert.equal(el.role,'img')
  assert.equal(el['aria-label'],el.title)
  if(!level)assert.equal(el.title,'Нет данных')
 }
})

test('Playback gaps grow the reserve even with low RTT, while intentional backpressure cannot',()=>{
 const tracker=bufferMonitor()
 const policy=rate=>bufferPolicy([{rtt:24}],false,false,false,tracker.extra,rate)
 const initial=policy(6)
 for(let i=0;i<50;i++)tracker.sample(300*i,.3*i,12)
 assert.equal(tracker.extra,0)
 for(let i=50;i<62;i++)tracker.sample(300*i,.3*i,12-(i-49)*.3)
 const larger=policy(6)
 assert.ok(larger.ahead>=initial.ahead+5&&larger.paused>=initial.paused+5)
 assert.ok(larger.target<1)
 assert.equal(tracker.draining,true)
 for(let i=62;i<72;i++)tracker.sample(300*i,.3*i,9+(i-62)*.3)
 assert.equal(tracker.growing,true)
 tracker.idle()
 assert.equal(tracker.growing,false)
 assert.ok(tracker.extra>0)
 for(let i=100;i<350;i++)tracker.sample(300*i,.3*i,17,true)
 assert.equal(tracker.extra,0)
 for(let i=350;i<400;i++)tracker.sample(300*i,.3*i,22-(i-350)*.3)
 assert.equal(tracker.extra,10)
 const high=policy(15)
 assert.ok(high.history>=4&&high.ahead<=24)
 assert.ok((high.history+high.ahead+6)*15.2/8<=72)
 assert.ok(bufferPolicy([{rtt:450}],true,true,true,tracker.extra).target<=2.6)
})

test('Pauses, discontinuous seeks and timer throttling do not invent delivery gaps',()=>{
 const tracker=bufferMonitor()
 tracker.sample(0,0,9)
 tracker.sample(400,4,5)
 tracker.sample(900,4.5,4.5)
 tracker.idle()
 tracker.sample(1300,4.5,4.5)
 tracker.sample(1900,4.5,4.5)
 tracker.sample(4900,4.5,4.5)
 tracker.sample(5400,1,8)
 tracker.sample(6000,1,8)
 assert.equal(tracker.extra,0)
 assert.equal(tracker.draining,false)
})

test('A second Wi-Fi outage can use the reserve learned during the first',()=>{
 function simulate(adaptive){
  const tracker=bufferMonitor()
  let ahead=12,pos=0,stalled=0
  for(let i=0;i<236;i++){
   const limit=bufferPolicy([{rtt:24}],false,false,false,adaptive?tracker.extra:0,6).ahead
   const offline=(i>=10&&i<24)||(i>=156&&i<202)
   const play=Math.min(.3,ahead)
   ahead-=play;pos+=play;stalled+=.3-play
   // The host encodes 1.25 seconds of content per second. During a
   // local hold, let the queue drain naturally before reading again.
   const holding=ahead>=limit
   if(!offline&&!holding)ahead+=.375
   tracker.sample(300*i,pos,ahead,holding)
  }
  return stalled
 }
 assert.ok(simulate(false)>1.5)
 assert.ok(simulate(true)<.1)
})

test('Firefox spectators keep pitch and never speed up toward starvation',()=>{
 const ctx={delta:.34,ahead:3,remaining:100,goal:.75,playing:true,rate:1,pitch:true,firefox:true}
 assert.equal(playbackPlan(ctx).speed,1.015)
 assert.equal(playbackPlan({...ctx,delta:-.3}).speed,.985)
 for(const change of [{host:true},{radio:true},{pitch:false},{draining:true},{ahead:.5},{remaining:.3}]){
  assert.equal(playbackPlan({...ctx,...change}).speed,1)
 }
 assert.equal(playbackPlan({...ctx,delta:1.9}).jump,true)
})

test('Small offsets converge without a seek on Chromium and Firefox',()=>{
 for(const firefox of [false,true]){
  let delta=.31,rate=1
  for(let i=0;i<24;i++){
   const step=playbackPlan({delta,ahead:5,remaining:500,goal:.7,playing:true,rate,pitch:true,firefox})
   assert.equal(step.jump,false)
   rate=step.speed
   delta-=rate-1
  }
  assert.ok(Math.abs(delta)<.06)
  assert.equal(rate,1)
 }
})

test('A scheduled countdown waits without retrying or abandoning its buffered video',()=>{
 const ctx={locked:false,s:{mode:'file',playing:true,at:4000},Date:{now:()=>2000},offset:45,
  v:{currentTime:7},progressAt:0,lastPosition:-1,reserveTracker:bufferMonitor(),loading:flag=>flag,
  starved(){throw Error('Playback not scheduled yet')}}
 const recover=clientFunction('recover',"$('retryStream').onclick=",ctx)
 assert.equal(recover(),false)
 assert.equal(ctx.progressAt,2000)
 assert.equal(ctx.lastPosition,7)
})

test('Radmin grows the reserve without increasing the startup or live target',()=>{
 const samples=[{rtt:65},{rtt:75},{rtt:70}]
 const regular=bufferPolicy(samples,false,false,false,0,6)
 const optimized=bufferPolicy(samples,false,false,false,0,6,true)
 assert.equal(optimized.ahead,regular.ahead+4)
 assert.equal(optimized.target,regular.target)
 assert.equal(optimized.paused,regular.paused+4)
 assert.deepEqual(bufferPolicy(samples,true,true,false,3,6,true),bufferPolicy(samples,true,true,false,3,6,false))
 const unstable=bufferPolicy(samples,false,true,true,9,15,true)
 assert.ok(unstable.ahead<=24&&unstable.history>=4)
})

test('Radmin slows competing uploads during playback and restores the idle pace',()=>{
 const during={playing:true,ahead:7,optimize:true}
 assert.ok(uploadGap(during)>uploadGap({...during,optimize:false}))
 assert.ok(uploadGap({...during,underLoad:true})>uploadGap(during))
 assert.equal(uploadGap({...during,playing:false}),80)
 assert.equal(uploadGap({...during,playing:false,live:true}),1250)
})
