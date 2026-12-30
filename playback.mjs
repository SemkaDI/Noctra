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

// Observe growth of the *playable* interval, independently of HTTP response
// times or encoded bitrate. Wi-Fi can stall video even with a steady ping.
// Time spent seeking, idle or deliberately holding a full queue is ignored.
export function bufferMonitor(){
 let previous,filledAt,extra=0,trend=0
 return {
  get extra(){return Math.ceil(extra)},
  get growing(){return trend>.15},
  get draining(){return trend<-.3},
  idle(){previous=null;trend=0},
  sample(now,pos,ahead,holding=false){
   const end=pos+ahead
   const dt=previous?(now-previous.at)/1000:0
   if(!previous||dt<=0||dt>1.5||pos+.08<previous.pos||
      pos-previous.pos>dt+.35||end<previous.end-.12){
    filledAt=now;trend=0
   }else if(holding){
    filledAt=now;trend=0
    extra=Math.max(0,extra-dt*.1)
   }else{
    const weight=Math.min(1,dt/1.5)
    trend=trend*(1-weight)+Math.max(-1,Math.min(1,(ahead-previous.ahead)/dt))*weight
    const gap=(now-filledAt)/1000
    if(end>previous.end+.02){
     filledAt=now
     extra=Math.max(0,extra-dt*.1)
    }else if(gap>=.9){
     // Build the reserve gradually on the next healthy stretch. A single
     // long outage cannot retain more than ten extra seconds of video.
     extra=Math.max(extra,Math.min(10,gap*1.6))
    }
   }
   previous={at:now,pos,end,ahead}
  }
 }
}

// Separate the start threshold from the amount of media retained ahead.
// A long but consistent round trip warrants prefetch, not a long startup.
// Use recent percentiles so one delayed request doesn't dominate for 35 s.
export function bufferPolicy(probes,live,missed,loaded,extra=0,rate=0,optimize=false){
 const samples=probes.slice(-8).map(p=>p.rtt).sort((a,b)=>a-b)
 const at=q=>samples[Math.floor((samples.length-1)*q)]||0
 const latency=Math.min(900,at(.5))/1000
 const variation=Math.min(.75,(at(.85)-at(.15))/1000)
 const unstable=Boolean(missed||loaded)
 const cushion=variation*1.35+(unstable ? .35 : 0)
 const target=live?Math.min(2.6,.76+latency*1.35+cushion+extra*.04)
                  :Math.min(1.7,.58+latency*.9+cushion+extra*.045)
 // Prefetch only when useful. Preserve room for at least 4 seconds of
 // history and an eviction interval in a ~72 MB compressed media window.
 const capacity=rate>0?Math.max(16,Math.floor(576/(rate+.2))):60
 // Grow the file reserve without adding to the start threshold or live delay.
 const bonus=optimize&&!live?(unstable||variation>.09?7:4):0
 const ahead=Math.min(24,capacity-10,Math.min(20,11+Math.ceil(latency*9+variation*8)+(unstable?2:0))+extra+bonus)
 const history=Math.min(18,capacity-ahead-6)
 return {target,ahead,paused:Math.max(5,ahead-3),history}
}

// Positive delta means the viewer is behind. A jump is useful only when
// the landing point has enough playable data to avoid an immediate stall.
export function playbackPlan({delta,ahead,remaining,goal,playing,force,host,radio,firefox,rate,cold,pitch,draining}){
 const drift=Math.abs(delta)
 const smooth=!host&&!radio&&(!firefox||pitch)
 const reserve=Math.min(1.7,goal,Math.max(0,remaining-.08))
 const canLand=delta<0||ahead>=delta+reserve
 // On a cold seek the decoder can arrive a few hundred ms after the
 // shared start. Align before the first sound, preserving at least one
 // full fragment. Do not lose several seconds to a gradual correction.
 const catchUp=cold&&delta>.25&&ahead>=goal
  ?Math.min(delta,ahead-Math.max(.42,goal*.75)):0
 // Never adjust the host or music. A Firefox viewer must have active
 // pitch preservation; keep its single correction step small to avoid
 // repeatedly resetting audio processing during a correction.
 const hard=force||!playing||cold&&delta>.45&&canLand||drift>(host?1.35:!smooth ? .5:firefox ? .68:1.1)
 const jump=hard&&drift>(force&&!playing ? .12 : .38)
 let speed=1
 const enough=delta<0||!draining&&ahead>Math.max(.85,goal+.12)
 const correcting=(rate-1)*delta>0
 if(smooth&&playing&&!jump&&enough&&remaining>.5&&drift>(correcting ? .055:.105)){
  const amount=firefox ? .015:drift>.7 ? .045:drift>.4 ? .03:drift>.18 ? .02:.01
  speed=1+Math.sign(delta)*amount
 }
 return {jump,canLand,speed,catchUp:catchUp>.12?catchUp:0}
}

// A restart seeks a little ahead of the room clock to cover encoder startup,
// a single round trip and the time it takes to fetch the next playable span.
// The player still checks actual buffered media before it starts.
export function recoveryLead(ping,mbps,rate,goal,reduce){
 const rtt=Math.min(1,Math.max(0,ping||0)/1000)
 const ratio=rate>0&&mbps>0?Math.min(1.35,(rate+.16)/mbps):1
 const seconds=reduce?Math.max(1.45,goal):goal
 return Math.min(3.2,.22+rtt+Math.max(.35,seconds*ratio))
}

// Separate consistently long routes from a rising queue or a lost probe.
// Hysteresis prevents a stream hovering around 220 ms from spamming notices.
export function networkSample(ping,baseline,lastDelay,failures,active,wasHigh){
 const jump=lastDelay?Math.abs(lastDelay-ping):0
 const loaded=active&&ping>baseline*2.2+65
 const high=ping>=(wasHigh?180:220)
 const unstable=loaded||failures>0||jump>110
 return {loaded,high,unstable,jump,notifyHigh:high&&!wasHigh}
}

// One MiB at a time. Throttle more aggressively if the outgoing transfer
// is competing with playback, but let a well-buffered player make progress.
export function uploadGap({playing,live,ahead,underLoad,high,optimize}){
 if(optimize&&(playing||live)){
  if(underLoad||!live&&ahead<3)return 2200
  return high||live||ahead<8?1250:650
 }
 if(live)return high||underLoad?1600:700
 if(!playing)return 80
 if(underLoad||ahead<2)return 1600
 if(ahead<6)return high?1000:700
 return high?480:320
}

// After an unsuccessful quality increase, back off before another probe.
// The encoder is intentionally paced, so a low measured rate alone cannot
// distinguish a healthy connection from a quiet, low-bitrate scene.
export function upgradeCooldown(previous,lastAttempt,now){
 return lastAttempt&&now-lastAttempt<45000?Math.min(900000,previous*2):120000
}
