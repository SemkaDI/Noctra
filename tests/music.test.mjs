// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {addTracks,audioLink,mixOrder,parkedState,restoreOrder} from '../music.mjs'

const ids=items=>items.map(t=>t.uid)
const tracks=n=>Array.from({length:n},(_,i)=>({uid:String(i),title:'Repeat'}))

test('Shuffle pins the current item, preserves duplicates and restores after edits',()=>{
 const list=tracks(500)
 const original=mixOrder(list,'345',lo=>lo)
 assert.equal(list[0].uid,'345')
 assert.equal(new Set(ids(list)).size,500)
 list.splice(list.findIndex(t=>t.uid==='67'),1)
 addTracks(list,[{uid:'new'}],original,'345',lo=>lo)
 assert.equal(list[1].uid,'new')
 restoreOrder(list,original)
 assert.deepEqual(ids(list),[...ids(tracks(500)).filter(id=>id!=='67'),'new'])
})

test('Shuffle avoids a no-op when possible, and retains the current track even in a pair',()=>{
 for(const size of [2,3,7]){
  const list=tracks(size)
  const original=mixOrder(list,null,(_,end)=>end-1)
  assert.notDeepEqual(ids(list),original)
  restoreOrder(list,original)
  mixOrder(list,'0',(_,end)=>end-1)
  assert.equal(list[0].uid,'0')
  if(size>2)assert.notDeepEqual(ids(list),original)
 }
 const list=tracks(1)
 addTracks(list,[{uid:'1'}],null)
 assert.deepEqual(ids(list),['0','1'])
})

test('Mode switch parks timed sources on pause, clamps time and never revives a capture',()=>{
 const film={mode:'file',duration:90,t:72.5,playing:true,at:4000,rate:8,rev:1}
 assert.deepEqual(parkedState(film,6000),{...film,t:74.5,playing:false})
 assert.equal(parkedState(film,3400).t,72.5)
 assert.equal(parkedState(film,29000).t,90)
 assert.equal(parkedState({...film,playing:false},29000).t,72.5)
 assert.equal(parkedState({...film,mode:'url',duration:undefined},29000).t,97.5)
 assert.equal(parkedState({...film,mode:'live'}),null)
 assert.equal(parkedState({mode:'empty'}),null)
 assert.equal(film.playing,true)
})

test('Music links accept supported sources and reject pages with fake suffixes',()=>{
 const youtube={mode:'youtube',src:'abcdefghijk'}
 assert.equal(audioLink(youtube),youtube)
 for(const ext of ['MP3','flac','m4a','opus','aac','ogg','wav']){
  const link={mode:'url',src:'https://example.invalid/a.'+ext+'?key=x#t=1'}
  assert.equal(audioLink(link),link)
 }
 for(const src of ['https://example.invalid/?format=.mp3','https://example.invalid/a.mp3.html','https://user@example.invalid/a.mp3','http://example.invalid/a.mp3','file:///C:/test.mp3']){
  assert.throws(()=>audioLink({mode:'url',src}))
 }
})

test('Parking a film during a countdown keeps its position and allows a new start',()=>{
 const film={mode:'file',duration:90,t:12,playing:true,countdown:true,started:true,at:4000}
 assert.deepEqual(parkedState(film,3400),{...film,playing:false,started:false,countdown:false})
 assert.deepEqual(parkedState(film,4500),{...film,t:12.5,playing:false,countdown:false})
})
