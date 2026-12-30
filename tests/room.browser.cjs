// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
// Optional Windows integration check. Both the host and the test CLI stay on loopback.
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs'),{once}=require('node:events'),{randomUUID}=require('node:crypto')
const {spawn,execFileSync}=require('node:child_process')
const runtime=path.resolve('runtime')
const {chromium,firefox}=require('node:module').createRequire(path.join(runtime,'node.exe'))('playwright-core')
const net=require('node:net')
const secret=randomUUID(),profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'noctra-room-'))
const clip=path.join(profile,'Night sky.mp4')
const wait=n=>new Promise(r=>setTimeout(r,n))
const browserName=process.argv[2]||'chrome'
const slow=process.argv.includes('--slow')
const lang=process.argv[3]==='en'?'en':'ru'
function observeAudio(){
 window._audios=[]
 window.Audio=class extends Audio{
  constructor(...args){super(...args);window._audios.push(this)}
 }
}
async function test(){
 const socket=net.createServer().listen(0,'127.0.0.1')
 await once(socket,'listening')
 const port=socket.address().port
 await new Promise(r=>socket.close(r))
 const base='http://127.0.0.1:'+port
 execFileSync(path.join(runtime,'ffmpeg.exe'),['-nostdin','-v','error','-f','lavfi','-i',slow?'testsrc2=s=960x540:r=24:d=32':'color=c=0x192331:s=640x360:r=10:d=60','-threads','1','-c:v','libx264','-preset','ultrafast',...(slow?['-b:v','6M']:[]),'-pix_fmt','yuv420p',clip],{windowsHide:true})
 fs.mkdirSync(path.join(profile,'fxTunnel'))
 const compiler=path.join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe')
 const mock=path.join(profile,'fxTunnel','fxtunnel.exe')
 execFileSync(compiler,['/nologo','/target:exe','/out:'+mock,path.join(__dirname,'MockFx.cs')],{windowsHide:true})
 const srv=spawn(process.execPath,['server.mjs'],{windowsHide:true,env:{...process.env,PORT:String(port),OPEN_ZAL:'0',HOST_KEY:secret,ZAL_GUI:'1',BIND:'127.0.0.1',LOCALAPPDATA:profile,NOCTRA_DATA:profile,TEMP:profile,TMP:profile}})
 srv.stderr.pipe(process.stderr)
 let b
 try{
  assert.ok(await Promise.race([once(srv.stdout,'data'),once(srv,'exit').then(()=>null)]),'Local server failed to start')
  const browserEnv={...process.env,TMP:profile,TEMP:profile}
  b=browserName==='firefox'?await firefox.launch({headless:true,env:browserEnv,executablePath:process.env.NOCTRA_TEST_FIREFOX||undefined}):await chromium.launch({channel:browserName,headless:true,env:browserEnv})
  let p=await b.newPage({hasTouch:browserName==='chrome',viewport:{width:1280,height:720}})
  p.setDefaultTimeout(11000)
  const errs=[]
  p.on('pageerror',e=>{errs.push(e.message);console.log('Page error',e.message)})
  await p.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{}}}))
  await p.addInitScript(observeAudio)
  await p.goto(base+'/#host='+secret+'&lang='+lang)
  await p.fill('#nick','Host')
  await p.check('[value=fx]')
  await p.click('#join .primary')
  await p.waitForSelector('#people .peerLine')
  const host=p
  await host.click('#invite')
  await host.waitForFunction(()=>document.querySelector('#fxAddress').value.startsWith('https://'))
  const url=await host.inputValue('#fxAddress')
  await host.click('#shareFx button')
  const [gp]=fs.readFileSync(path.join(profile,'fxTunnel','fixture.txt'),'utf8').split(' ')
  p=await b.newPage({viewport:{width:1280,height:720},hasTouch:true})
  p.setDefaultTimeout(10800)
  p.on('pageerror',e=>{errs.push(e.message);console.log('Guest error',e.message)})
  await p.addInitScript(observeAudio)
  await p.goto('http://127.0.0.1:'+gp+'/'+new URL(url).hash)
  await p.click('#chooseRU');await p.fill('#nick','Друг');await p.click('#join .primary')
  await p.waitForSelector('#people .peerLine')
  if(slow){
   assert.equal(browserName,'chrome')
   await slowCheck({b,guest:p,host,gp,url,errs})
   return
  }
  host.once('dialog',q=>q.accept(clip))
  await host.click('#pathBtn')
  await p.waitForFunction(()=>document.querySelector('video').readyState>=2)
  const guest=p
  async function settings(tab,media=true){
   await tab.click('#appearance')
   await tab.click(media?'[aria-controls=prefMedia]':'.prefTabs button:first-child')
  }
  async function save(tab){await tab.click('.prefFoot button');await tab.waitForSelector('#preferences',{state:'hidden'})}
  await guest.waitForFunction(()=>document.querySelector('#speedResult').textContent.includes('≈'))
  console.log('PASS guest probe',await guest.textContent('#speedResult'))
  await host.selectOption('#quality','6')
  await guest.waitForFunction(()=>document.querySelector('#quality option:last-child').value==='6')
  await settings(host)
  await host.waitForFunction(()=>document.querySelector('#speedResult').textContent.includes('1/1'))
  console.log('PASS host report',await host.textContent('#speedResult'))
  assert.equal(await host.isVisible('#radminOptimize'),false)
  assert.equal(await host.isChecked('#saveTraffic'),false)
  assert.equal(await host.isChecked('#startCount'),true)
  await host.click('#saveTraffic')
  await host.fill('#uplink','3')
  await save(host)
  await guest.waitForFunction(()=>document.querySelector('#quality option:last-child').value==='1.5')
  console.log('PASS data saver',await guest.textContent('#quality'))
  await host.click('#play')
  for(const tab of [host,guest]){
   await tab.waitForSelector('#startBadge')
   assert(await tab.evaluate(()=>document.querySelector('#v').paused))
  }
  assert(!(await guest.isVisible('#netTip'))||!(await guest.textContent('#netTip')).includes('Рекомендуем'))
  await wait(1000)
  assert(await guest.evaluate(()=>document.querySelector('#v').paused))
  await guest.waitForFunction(()=>!document.querySelector('#v').paused&&document.querySelector('#startBadge').hidden)
  console.log('PASS start',await host.evaluate(()=>document.querySelector('#v').currentTime),await guest.evaluate(()=>document.querySelector('#v').currentTime))
  await host.click('#play')
  await guest.waitForFunction(()=>document.querySelector('#v').paused)
  await guest.hover('#seek')
  await guest.waitForSelector('#seekFrame')
  console.log('PASS preview')
  await settings(host)
  await host.click('#saveTraffic')
  await host.click('#startCount')
  await save(host)
  await host.click('#play')
  await wait(220)
  assert(!(await guest.isVisible('#startBadge')))
  await host.waitForFunction(()=>!document.querySelector('#v').paused)
  await host.click('#play')
  await settings(host,false)
  assert.equal(await host.isChecked('#musicFade'),false)
  await host.click('#musicFade')
  await save(host)
  await host.click('#radioMode')
  for(const title of ['One','Two']){
   const sample=path.join(profile,title+'.wav')
   execFileSync(path.join(runtime,'ffmpeg.exe'),['-nostdin','-v','error','-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-t','9','-c:a','pcm_s16le',sample],{windowsHide:true})
   await host.click('#radioAdd')
   await host.fill('#musicUrl',sample)
   await host.fill('#musicLabel',title)
   await host.click('#addLink button.primary')
   await host.waitForSelector('#addMusic',{state:'hidden'})
  }
  await host.locator('.songRow').first().click()
  await host.waitForFunction(()=>document.querySelector('#radioCard').classList.contains('playing'))
  console.log('PASS first track')
  await host.waitForFunction(()=>document.querySelector('#v').currentTime>6.3&&document.querySelector('#v').volume<.98)
  for(const tab of [host,guest]){
   const overlap=await tab.evaluate(()=>window._audios.filter(a=>a.src.includes('fade=')&&!a.paused&&a.volume>0).length)
   assert.equal(overlap,1)
  }
  await host.click('#musicMute')
  assert(await host.evaluate(()=>window._audios.filter(a=>!a.paused).every(a=>a.volume===0)&&document.querySelector('#v').volume===0))
  await host.click('#musicMute')
  console.log('PASS simultaneous fade and mute')
  await guest.waitForFunction(()=>document.querySelector('#trackName').textContent.includes('Two'))
  for(const tab of [host,guest]){
   const after=await tab.evaluate(()=>window._audios.filter(a=>a.src.includes('fade=')&&!a.paused).map(a=>[a.currentTime,a.volume]))
   console.log('PASS next track',after)
   assert(after[0][0]>2.5&&after[0][1]===1)
  }
  await host.click('#cinemaMode')
  for(const tab of [host,guest]){
   await tab.waitForFunction(()=>document.querySelector('#radioCard').hidden)
   assert(await tab.evaluate(()=>window._audios.every(a=>a.paused)))
  }
  assert.deepEqual(errs,[])
  console.log('PASS restored movie, music stopped')
 }finally{
  if(b)await b.close().catch(()=>{})
  if(srv.exitCode===null){srv.stdin.end('stop\n');await once(srv,'exit');await wait(1500)}

 }
}
test().catch(e=>{console.error(e.stack.replaceAll(secret,'[test]'));process.exitCode=1})
 .finally(()=>fs.rmSync(profile,{recursive:true,force:true,maxRetries:3}))

async function slowCheck({b,guest:p,host,gp,url,errs}){
  const weak=await b.newPage({viewport:{width:520,height:810},hasTouch:true})
  weak.setDefaultTimeout(15500)
  weak.on('pageerror',e=>{errs.push(e.message);console.log('Guest error',e.message)})
  const cdp=await weak.context().newCDPSession(weak)
  await cdp.send('Network.enable')
  const throttle=async(mbps)=>cdp.send('Network.emulateNetworkConditions',{offline:false,latency:140,downloadThroughput:125000*mbps,uploadThroughput:1000000,connectionType:'wifi'})
  await throttle(2.9)
  await weak.goto('http://127.0.0.1:'+gp+'/'+new URL(url).hash)
  await weak.click('#chooseRU');await weak.fill('#nick','Slow');await weak.click('#join .primary')
  await weak.waitForSelector('#people .peerLine')
  await weak.waitForFunction(()=>document.querySelector('#speedResult').textContent.includes('≈'))
  console.log('weak speed',await weak.textContent('#speedResult'))
  await host.click('#appearance')
  await host.click('[aria-controls=prefMedia]')
  console.log('host report',await host.textContent('#speedResult'))
  await host.click('#saveTraffic')
  await host.fill('#uplink','10')
  await host.click('.prefFoot button')
  await host.waitForSelector('#preferences',{state:'hidden'})
  await host.selectOption('#quality','6')
  host.once('dialog',q=>q.accept(clip))
  await host.click('#pathBtn')
  const tabs=[host,p,weak]
  await Promise.all(tabs.map(tab=>tab.waitForFunction(()=>document.querySelector('video').readyState>=2)))
  const readAll=()=>Promise.all(tabs.map(tab=>tab.evaluate(()=>{
   const v=document.querySelector('#v'),b=v.buffered
   return [v.paused,+v.currentTime.toFixed(2),b.length?Number((b.end(b.length-1)-v.currentTime).toFixed(2)):0,document.querySelector('#quality option:last-child').value,document.querySelector('#info').textContent]
  })))
  console.log('rates',await readAll())
  await host.click('#play')
  await weak.waitForSelector('#startBadge')
  await Promise.all(tabs.map(tab=>tab.waitForFunction(()=>!document.querySelector('video').paused)))
  const stats=[]
  for(let i=0;i<16;i++){
   await wait(1000)
   if(i===4)await throttle(.2)
   if(i===7)await throttle(2.9)
   const t=await readAll()
   if([0,5,8,14,15].includes(i))console.log('seconds',i+1,JSON.stringify(t))
   stats.push(t)
  }
  const last=stats.at(-1),first=stats[0]
  assert.ok(stats.every(row=>row.every(([paused])=>!paused)))
  assert.equal(last[2][3],'1.5')
  assert.equal(last[1][3],'6')
  for(let i=0;i<3;i++){
   assert.ok(!last[i][0])
   assert.ok(last[i][1]-first[i][1]>13)
   assert.ok(Math.abs(last[0][1]-last[i][1])<.9)
  }
  assert.deepEqual(errs,[])
  console.log('PASS three clients')
}
