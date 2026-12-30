// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only

// Mbit/s. Zero keeps the source file or requests native tab dimensions.
export const menuRates=[3,6,8,15,0]
export const adaptiveRates=[.75,1.5,...menuRates.filter(Boolean)]
export function viewerRate(selected,limit){
 return adaptiveRates.includes(limit)?Math.min(selected||Infinity,limit):selected
}
export function frameSize(rate){
 if(rate>=6)return [1920,1080]
 if(rate===3)return [1280,720]
 if(rate===1.5)return [854,480]
 return [640,360]
}


// The probe includes transfer time and part of the handshake. Leave room
// for audio, competing traffic and bitrate peaks on the same connection.
export function suggestedRate(mbps){
 if(!Number.isFinite(mbps)||mbps<=0)return null
 return adaptiveRates.filter(rate=>rate+.16<=mbps*.74).at(-1)||adaptiveRates[0]
}

// Max-min sharing. A viewer with a slow route leaves more bandwidth for
// everyone else. A low manual selection also frees its unused share without
// locking the selector at that value. Each open playback tab consumes traffic.
export function splitUpload(peers,media,options,optimize=false){
 const live=media.mode==='live',ceiling=(live?media.liveRate:media.rate)||0
 const base=peers.map(()=>ceiling)
 if(!(options.saver||optimize)||!peers.length||media.radio||!live&&!(media.mode==='file'&&media.duration>0))return base
 const original=!live&&!ceiling&&!media.convert&&media.bitrate>0
 // Per-route estimates do not measure total upload capacity. Only divide
 // a shared budget when the host has explicitly set one in Data saver.
 if(!options.saver)return peers.map(peer=>{
  const rated=suggestedRate(peer.mbps)
  if(!rated)return ceiling
  if(ceiling)return Math.min(ceiling,rated)
  // Leave native playback alone if the original already fits, including
  // high quality originals above the largest selectable encoding preset.
  if(original&&media.bitrate<=Math.max(rated,peer.mbps*.74-.16))return 0
  return rated
 })
 const targets=peers.map(p=>Math.min(
  ceiling||Infinity,original?media.bitrate:Infinity,suggestedRate(p.mbps)||Infinity
 ))
 // Reserve ~15% for network overhead and a separate audio allowance.
 const available=Math.max(.75*peers.length,options.uploadMbps*.85-.16*peers.length)
 const demand=targets.map((max,i)=>Math.min(max,peers[i].choice||Infinity))
 return targets.map((target,i)=>{
  let left=available,count=peers.length
  const others=demand.filter((_,k)=>k!==i).sort((a,b)=>a-b)
  for(const other of others){
   if(other>=left/count)break
   left-=other
   count--
  }
  const cap=Math.min(left/count,target)
  // Never start an encoder just to make a small compatible original larger.
  if(original&&media.bitrate<=cap)return 0
  return adaptiveRates.filter(rate=>rate<=cap).at(-1)||adaptiveRates[0]
 })
}

// A shorter burst on a low-capacity route leaves gaps for chat and timing
// packets. Keep the same bytes/second and don't split fast streams too far.
export function pacingBlock(bytesPerSecond,optimize){
 const seconds=optimize ? .016 : .035
 return Math.max(optimize?2048:4096,Math.min(32768,Math.floor(bytesPerSecond*seconds)))
}

// Only identical, simultaneous requests share an encoder. Every HTTP response
// still has its own TCP flow control. Keep the initial MP4 header for late joins.
const joining=new Map()
const joinMs=650
const prefixLimit=384*1024
const backlogLimit=3*1024*1024

function waitForCapacity(job){
 if(!job.outputs.size||[...job.outputs].some(r=>!r.writableNeedDrain))return
 return new Promise(resolve=>{job.wake=resolve})
}

async function distribute(job,stream){
 try{
  for await(const chunk of stream){
   if(!job.outputs.size)break
   if(job.prefix){
    job.bytes+=chunk.length
    if(job.bytes<=prefixLimit)job.prefix.push(chunk)
    else job.seal()
   }
   for(const out of job.outputs){
    if(out.writableLength>backlogLimit&&job.outputs.size>1){
     job.detach(out)
     out.destroy()
    }else out.write(chunk)
   }
   const blocked=waitForCapacity(job)
   if(blocked)await blocked
  }
  for(const out of job.outputs)out.end()
 }catch{
  for(const out of job.outputs)out.destroy()
 }finally{
  job.seal()
  job.outputs.clear()
  job.stop()
 }
}

export function deliver(key,res,create){
 let job=joining.get(key)
 if(!job){
  const {stream,stop}=create()
  const timer=setTimeout(()=>job.seal(),joinMs)
  timer.unref()
  let stopped=false
  job={
   outputs:new Set(),bytes:0,prefix:[],wake:null,
   seal(){
    clearTimeout(timer)
    this.prefix=null
    if(joining.get(key)===this)joining.delete(key)
   },
   stop(){if(!stopped){stopped=true;stop()}},
   detach(out){
    if(!this.outputs.delete(out))return
    if(!this.outputs.size){this.seal();this.stop()}
    this.wake?.();this.wake=null
   }
  }
  joining.set(key,job)
  job.outputs.add(res)
  void distribute(job,stream)
 }else{
  for(const part of job.prefix)res.write(part)
  job.outputs.add(res)
  job.wake?.();job.wake=null
 }
 const drain=()=>{job.wake?.();job.wake=null}
 res.on('drain',drain)
 res.once('close',()=>{res.off('drain',drain);job.detach(res)})
}

// A paused player intentionally stops requesting parts once it has enough
// buffered. Keep its bounded pipe until playback resumes, but never hold a
// silent encoder indefinitely. A real request starts a new idle period.
export function watchPartIdle(job,paused){
 const {pipe}=job
 let timer,deadline
 function schedule(){
  timer=setTimeout(()=>{
   if(pipe.destroyed)return
   if(Date.now()<deadline&&paused())schedule()
   else pipe.destroy()
  },30000)
  timer.unref()
 }
 job.touch=()=>{
  if(pipe.destroyed)return
  clearTimeout(timer)
  deadline=Date.now()+15*60*1000
  schedule()
 }
 pipe.once('close',()=>clearTimeout(timer))
 job.touch()
}

export async function sendPart(job,res,done){
 if(job.busy)return done(409)
 job.busy=true
 const pipe=job.pipe
 job.touch()
 try{
  const until=Date.now()+8500
  while(!pipe.readableLength&&!pipe.destroyed&&!pipe.readableEnded&&Date.now()<until&&!res.destroyed)
   {pipe.read(0);await new Promise(ok=>setTimeout(ok,25))}
  if(res.destroyed)return
  if(!pipe.readableLength){
   if(pipe.readableEnded)return done(204)
   pipe.destroy();return done(504)
  }
  if(job.next&&pipe.readableLength<384*1024)await new Promise(ok=>setTimeout(ok,240))
  if(res.destroyed||pipe.destroyed)return done(502)
  const bytes=pipe.read(Math.min(job.partSize||768*1024,pipe.readableLength))
  if(!bytes||res.destroyed)return done(502)
  job.next++
  res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length})
  res.end(bytes)
 }finally{job.busy=false}
}
