// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
// Opt-in UI regression. Keep the host on loopback and skip the real network picker.
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs'),{once}=require('node:events'),{randomUUID}=require('node:crypto')
const {spawn,execFileSync}=require('node:child_process')
const runtime=path.resolve('runtime')
const {chromium,firefox}=require('node:module').createRequire(path.join(runtime,'node.exe'))('playwright-core')
const net=require('node:net')
const secret=randomUUID(),profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'noctra-screen-'))
const clip=path.join(profile,'Night sky.mp4')
const wait=n=>new Promise(r=>setTimeout(r,n))
const browserName=process.argv[2]||'chrome'
const lang=process.argv[3]==='en'?'en':'ru'
async function test(){
 const socket=net.createServer().listen(0,'127.0.0.1')
 await once(socket,'listening')
 const port=socket.address().port
 await new Promise(r=>socket.close(r))
 const base='http://127.0.0.1:'+port
 execFileSync(path.join(runtime,'ffmpeg.exe'),['-nostdin','-v','error','-f','lavfi','-i','color=c=0x192331:s=640x360:r=10:d=60','-threads','1','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',clip],{windowsHide:true})
 const srv=spawn(process.execPath,['server.mjs'],{windowsHide:true,env:{...process.env,PORT:String(port),OPEN_ZAL:'0',HOST_KEY:secret,ZAL_GUI:'1',BIND:'127.0.0.1',LOCALAPPDATA:profile,NOCTRA_DATA:profile,TEMP:profile,TMP:profile}})
 srv.stderr.pipe(process.stderr)
 let b
 try{
  const ready=await Promise.race([once(srv.stdout,'data'),once(srv,'exit').then(()=>null)])
  assert.ok(ready,'Local server failed to start')
  const browserEnv={...process.env,TMP:profile,TEMP:profile}
  b=browserName==='firefox'?await firefox.launch({headless:true,env:browserEnv,executablePath:process.env.NOCTRA_TEST_FIREFOX||undefined}):await chromium.launch({channel:browserName,headless:true,env:browserEnv})
  const p=await b.newPage({hasTouch:browserName==='chrome',viewport:{width:1280,height:720}})
  p.setDefaultTimeout(11000)
  const errs=[]
  p.on('pageerror',e=>{errs.push(e.message);console.log('Page error',e.message)})
  await p.route('**/network?*',r=>r.fulfill({status:200,body:'127.0.0.1'}))
  await p.goto(base+'/#host='+secret+'&lang='+lang)
  await p.fill('#nick','Host')
  await p.click('#join .primary')
  await p.waitForSelector('#people .peerLine')
  p.once('dialog',q=>q.accept(clip))
  await p.click('#pathBtn')
  await p.waitForFunction(()=>document.querySelector('video').readyState>=2)
  const assertBar=async()=>{
   await p.waitForFunction(()=>getComputedStyle(document.getElementById('controls')).opacity==='1')
   const obscured=await p.evaluate(()=>{
    const broken=[]
    for(const id of ['play','seek','vol','mute','float','pip','full','languages','quality','back','ahead']){
     const el=document.getElementById(id)
     const {x,y,width,height}=el.getBoundingClientRect()
     if(innerWidth<=750&&['back','ahead'].includes(id))continue
     if(!width||!height||x<0||y<0||x+width>innerWidth+1||y+height>innerHeight+1||!el.contains(document.elementFromPoint(x+width/2,y+height/2)))broken.push([id,x,y,width,height])
    }
    return broken
   })
   assert.deepEqual(obscured,[])
  }
  await p.waitForSelector('#status .bars')
  assert.equal(await p.locator('#status .bars').evaluate(e=>e.offsetWidth),17)
  await p.waitForFunction(()=>document.querySelector('#people .rtt')?.textContent?.match(/\d+/))
  await p.click('#full')
  await p.waitForFunction(()=>document.fullscreenElement?.tagName==='MAIN')
  await p.mouse.move(140,90)
  await assertBar()
  await wait(3400)
  await assertBar()
  console.log('PASS paused toolbar')
  await p.click('#float')
  await p.waitForSelector('#side')
  assert.ok(await p.locator('#side').evaluate(side=>side.getBoundingClientRect().bottom<=document.getElementById('seek').getBoundingClientRect().top))
  await assertBar()
  await p.click('#hideFloat')
  await p.click('#languages')
  await p.click('#langDone')
  await p.click('#mute')
  assert.equal(await p.locator('video').evaluate(e=>e.volume),0)
  await p.click('#mute')
  await p.click('#ahead')
  await p.waitForFunction(()=>document.querySelector('video').currentTime>9)
  await p.click('#back')
  await p.waitForFunction(()=>document.querySelector('video').currentTime<1)
  await p.hover('#seek')
  await p.waitForSelector('#seekFrame')
  assert.ok(await p.locator('#seekFrame').evaluate(el=>el.width>0&&el.height>0))
  await p.click('#seek',{position:{x:120,y:10}})
  await p.waitForFunction(()=>document.querySelector('video').currentTime>2)
  await p.click('#play')
  await p.waitForSelector('#startBadge')
  assert.match(await p.textContent('#startBadge'),/^[123]$/)
  assert.ok(await p.locator('video').evaluate(v=>v.paused&&v.readyState>=2))
  await p.mouse.move(156,180)
  await p.waitForSelector('#startBadge',{state:'hidden'})
  await p.waitForFunction(()=>!document.querySelector('video').paused)
  await p.waitForFunction(()=>getComputedStyle(document.getElementById('controls')).opacity==='0')
  await p.mouse.move(477,266)
  await assertBar()
  console.log('PASS chat, audio, subtitles, seek, playback, idle, movement')
  await p.click('#play')
  await p.waitForFunction(()=>document.querySelector('video').paused)
  await p.click('#full')
  await p.waitForFunction(()=>!document.fullscreenElement)
  await p.click('#toggle')
  await p.keyboard.press('f')
  await p.waitForFunction(()=>document.fullscreenElement)
  await assertBar()
  await p.keyboard.press('c')
  await p.waitForSelector('#side')
  await assertBar()
  await p.keyboard.press('c')
  await p.keyboard.press('f')
  await p.waitForFunction(()=>!document.fullscreenElement)
  await p.dblclick('video')
  await p.waitForFunction(()=>document.fullscreenElement)
  await assertBar()
  console.log('PASS closed chat, F, C, double click')
  if(browserName!=='firefox'){
   for(const [width,height] of [[1024,640],[900,480],[760,400],[681,375],[640,340],[560,355],[411,864],[360,720],[320,640],[1280,720]]){
    await p.setViewportSize({width,height})
    await wait(100)
    await assertBar()
   }
   console.log('PASS 10 viewport sizes')
  }
  await p.click('#play')
  await p.mouse.move(100,190)
  await p.waitForFunction(()=>getComputedStyle(document.getElementById('controls')).opacity==='0')
  if(browserName==='chrome'){
   await p.touchscreen.tap(155,113)
   await assertBar()
   console.log('PASS touchscreen wake')
  }
  await p.keyboard.press('Space')
  await p.waitForFunction(()=>document.querySelector('video').paused)
  await assertBar()
  await p.click('#full')
  await p.waitForFunction(()=>!document.fullscreenElement)
  assert.deepEqual(errs,[])
 }finally{
  if(b)await b.close().catch(()=>{})
  if(srv.exitCode===null){srv.stdin.end('stop\n');await once(srv,'exit')}
 }
}
test().catch(e=>{console.error(e.stack.replaceAll(secret,'[test]'));process.exitCode=1})
 .finally(()=>fs.rmSync(profile,{recursive:true,force:true,maxRetries:3}))
