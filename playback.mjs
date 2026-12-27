// SPDX-License-Identifier: GPL-3.0-only
// These helpers are also embedded in the hash-protected browser module.
export function streamMeter(){
 const samples=[]
 let bytes=0
 return {
  receive(n,now){
   bytes+=n
   // Exclude HTTP headers, encoder startup and the small MP4 init segment.
   if(bytes<16384)return
   if(!samples.length||now-samples.at(-1).time>=90)samples.push({time:now,bytes})
   while(samples.length>1&&now-samples[0].time>3000)samples.shift()
  },
  speed(now){
   const first=samples[0],last=samples.at(-1)
   if(!first||now-last.time>800||last.time-first.time<1200)return 0
   return (last.bytes-first.bytes)*.008/(last.time-first.time)
  }
 }
}

// Keep headroom for audio, chat and variable video complexity. A slow sample
// alone is not congestion (a quiet scene can use much less than its ceiling).
export function chooseStep(steps,rate,mbps){
 const lower=steps.filter(x=>x<rate)
 if(!lower.length)return 0
 if(!(mbps>0))return lower.at(-1)
 return lower.filter(x=>x+.16<=mbps*.84).at(-1)||lower[0]
}

export function clockShift(probes,previous){
 // A new sample under load may include a large asymmetric queue. Pick the
 // median of the best three observations and bound corrections during spikes.
 const best=probes.slice().sort((x,y)=>x.rtt-y.rtt).slice(0,3)
 if(!best.length)return previous
 if(best.length<3)return best[0].shift
 const candidate=best.map(p=>p.shift).sort((a,b)=>a-b)[1]
 if(Math.abs(candidate-previous)>1500)return candidate
 const delta=best[0].rtt<80?45:18
 return previous+Math.min(delta,Math.max(-delta,candidate-previous))
}
