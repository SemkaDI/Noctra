// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {encodeStream} from '../hardware.mjs'
test('Failed GPU startup restarts with original CPU settings before sending any bytes',async()=>{
 const tries=[],errors=[]
 const args=['-c:v','libx264','-preset','veryfast','-crf','20','-vf','scale=1280:720','-maxrate','3000k','-tune','zerolatency']
 const job=encodeStream('test',args,'qsv',3,n=>errors.push(n),(_,params)=>{
  const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),exitCode:null})
  const hardware=tries.length===0
  tries.push(params)
  queueMicrotask(()=>{
   child.stdout.end(hardware?'not valid':'valid')
   child.exitCode=hardware?1:0
   child.emit('exit',child.exitCode)
  })
  return child
 })
 const result=Buffer.concat(await Array.fromAsync(job.stream))
 assert.equal(result.toString(),'valid')
 assert.deepEqual(errors,['qsv'])
 assert.deepEqual(tries[1],args)
 assert.ok(tries[0].includes('h264_qsv'))
})
