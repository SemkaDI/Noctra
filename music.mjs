// SPDX-License-Identifier: GPL-3.0-only
import {randomInt} from 'node:crypto'

// The host changes the actual order once. All listeners see the same next track.
export function mixOrder(tracks,current,random=randomInt){
 const original=tracks.map(t=>t.uid)
 const i=original.indexOf(current)
 if(i>=0)tracks.unshift(...tracks.splice(i,1))
 const start=i<0?0:1
 for(let j=tracks.length-1;j>start;j--){
  const k=random(start,j+1)
  ;[tracks[j],tracks[k]]=[tracks[k],tracks[j]]
 }
 if(tracks.length-start>1&&tracks.every((t,j)=>t.uid===original[j]))
  tracks.push(...tracks.splice(start,1))
 return original
}

export function restoreOrder(tracks,order){
 const ranks=new Map(order.map((uid,i)=>[uid,i]))
 tracks.sort((a,b)=>(ranks.get(a.uid)??Infinity)-(ranks.get(b.uid)??Infinity))
}

export function addTracks(tracks,rows,order,current,random=randomInt){
 if(!order){tracks.push(...rows);return}
 const first=tracks.findIndex(t=>t.uid===current)+1
 for(const item of rows){
  order.push(item.uid)
  tracks.splice(random(first,tracks.length+1),0,item)
 }
}

// Files and URLs can be resumed. Screen-capture handles must never be reused.
export function parkedState(state,now=Date.now()){
 if(!['url','file'].includes(state.mode))return null
 const elapsed=state.playing?Math.max(0,now-state.at)/1000:0
 const t=Math.min(state.duration||864000,state.t+elapsed)
 const parked={...state,t,playing:false}
 if(state.countdown){
  if(state.playing&&state.at>now)parked.started=false
  parked.countdown=false
 }
 return parked
}

export function audioLink(item){
 if(item.mode==='youtube')return item
 const url=new URL(item.src)
 if(item.mode!=='url'||url.protocol!=='https:'||url.username||url.password)throw Error('audio')
 const path=url.pathname
 if(!/\.(?:mp3|wav|flac|m4a|ogg|opus|aac|aif|aiff|wma|weba|mp4|webm)$/i.test(path))throw Error('audio')
 return item
}
