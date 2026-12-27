// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {adaptiveRates} from '../delivery.mjs'
import {streamMeter,clockShift,chooseStep} from '../playback.mjs'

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
