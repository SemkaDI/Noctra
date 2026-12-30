// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
// Windows integration test. The temporary server uses two loopback ports.
// No real VPN adapter, system watcher, tunnel or browser profile is used.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),net=require('node:net')
const {once}=require('node:events'),{randomUUID}=require('node:crypto')
const {spawn,execFileSync}=require('node:child_process')
const runtime=path.resolve('runtime')
const {chromium,firefox}=require('node:module').createRequire(path.join(runtime,'node.exe'))('playwright-core')
const browserName=process.argv[2]||'chrome',lang=process.argv[3]==='en'?'en':'ru'
const throttle=process.argv.includes('--slow')
const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'noctra-radmin-'))
const clip=path.join(temp,'Local movie.mp4'),key=randomUUID()
const prefs=path.join(temp,'network.json'),initial={saver:false,uploadMbps:37}
const local='127.0.0.1'

function prepare(){
 // Copy only the app modules and UI. Fail before launch if the adapter or
 // watcher implementation changes, so this test never activates a real VPN.
 for(const name of fs.readdirSync('.')){
  if(name.endsWith('.mjs')||['package.json','english.json','index.html','tv.html'].includes(name))
   fs.copyFileSync(name,path.join(temp,name))
 }
 fs.mkdirSync(path.join(temp,'Source'))
 fs.copyFileSync('Source/Noctra.ico',path.join(temp,'Source','Noctra.ico'))
 const script=path.join(temp,'server.mjs')
 let source=fs.readFileSync(script,'utf8')
 function patch(pattern,change){
  assert.match(source,pattern)
  source=source.replace(pattern,change)
 }
 patch(/function networks\(\)\{[\s\S]*?\n\}/,"function networks(){return {radmin:'127.0.0.1',fx:false,funnel:false}}")
 patch(/candidate\.listen\(port,addr,resolve\)/,"candidate.listen(0,'127.0.0.1',resolve)")
 patch(/await watchExit\('radmin'\)/,"fs.writeFileSync(new URL('./guest.port',import.meta.url),String(candidate.address().port))")
 fs.writeFileSync(script,source)
 fs.writeFileSync(prefs,JSON.stringify(initial))
 execFileSync(path.join(runtime,'ffmpeg.exe'),['-nostdin','-v','error','-f','lavfi','-i',throttle?'testsrc2=s=960x540:r=24:d=36':'color=c=0x192331:s=640x360:r=10:d=40','-threads','1','-c:v','libx264','-preset','ultrafast',...(throttle?['-b:v','6M']:[]),'-pix_fmt','yuv420p',clip],{windowsHide:true})
 return script
}
async function preferences(page){
 await page.click('#appearance')
 await page.click('[aria-controls=prefMedia]')
 await page.waitForSelector('#prefMedia')
}
async function ceiling(page,value){
 await page.waitForFunction(v=>document.querySelector('#quality option:last-child')?.value===String(v),value)
 await page.waitForFunction(()=>document.querySelector('#v').readyState>=2)
}
async function test(){
 const script=prepare()
 const probe=net.createServer().listen(0,local)
 await once(probe,'listening')
 const port=probe.address().port,base='http://'+local+':'+port
 await new Promise(resolve=>probe.close(resolve))
 const env={...process.env,TMP:temp,TEMP:temp}
 const srv=spawn(process.execPath,[script],{windowsHide:true,env:{...env,LOCALAPPDATA:temp,NOCTRA_DATA:temp,PORT:String(port),OPEN_ZAL:'0',HOST_KEY:key,ZAL_GUI:'1',BIND:local}})
 srv.stderr.pipe(process.stderr)
 const errors=[]
 let browser
 try{
  assert.ok(await Promise.race([once(srv.stdout,'data'),once(srv,'exit').then(()=>null)]),'Local server failed to start')
  browser=browserName==='firefox'?await firefox.launch({headless:true,env,executablePath:process.env.NOCTRA_TEST_FIREFOX||undefined}):await chromium.launch({channel:browserName,headless:true,env})
  async function tab(){
   const p=await browser.newPage({viewport:{width:1280,height:800}})
   p.setDefaultTimeout(14000)
   p.on('pageerror',e=>errors.push(e.message))
   return p
  }
  const host=await tab()
  await host.goto(base+'/#host='+key+'&lang='+lang)
  await host.fill('#nick','Host')
  await host.check('[value=radmin]')
  await host.click('#join .primary')
  await host.waitForSelector('#people .peerLine')
  const invite=async()=>await (await fetch(base+'/invite',{headers:{authorization:key}})).json()
  const room=await invite()
  assert.equal(room.mode,'radmin')
  const guestPort=Number(fs.readFileSync(path.join(temp,'guest.port'),'utf8'))
  assert.ok(guestPort>0&&guestPort!==port)
  let restrict
  async function viewer(label,mbps){
   const page=await tab()
   if(throttle&&label==='Slow'){
    assert.equal(browserName,'chrome')
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('Network.enable')
    restrict=speed=>cdp.send('Network.emulateNetworkConditions',{offline:false,
     latency:140,downloadThroughput:125000*speed,uploadThroughput:1000000,connectionType:'wifi'})
    await restrict(mbps)
   }
   // Keep the 512 KiB transfer, active-session checks and one-use token.
   // The default test fixes the value. --slow measures the throttled route.
   let viewerId
   await page.route('**/time?*',route=>{
    const url=new URL(route.request().url())
    if(url.searchParams.has('sample')){
     viewerId=url.searchParams.get('id')
     if(!throttle)url.searchParams.set('mbps',String(mbps))
    }
    return route.continue({url:url.href})
   })
   await page.goto('http://'+local+':'+guestPort+'/#room='+room.room)
   await page.click(lang==='en'?'#chooseEN':'#chooseRU')
   await page.fill('#nick',label)
   await page.click('#join .primary')
   await page.waitForSelector('#people .peerLine')
   await preferences(page)
   assert.equal(await page.isVisible('#radminOptimize'),false)
   await page.click('.prefFoot button')
   await page.waitForFunction(()=>document.querySelector('#speedResult').textContent.includes('≈'))
   assert.ok(viewerId)
   const status=await page.evaluate(async id=>{
    const response=await fetch('/optimize-radmin?id='+encodeURIComponent(id),{
     method:'POST',headers:{'X-Zal':'1'},body:JSON.stringify({enabled:true})
    })
    return response.status
   },viewerId)
   assert.equal(status,403)
   return page
  }
  const slow=await viewer('Slow',2.9),fast=await viewer('Fast',30)
  await host.selectOption('#quality','6')
  host.once('dialog',q=>q.accept(clip))
  await host.click('#pathBtn')
  await Promise.all([ceiling(slow,6),ceiling(fast,6)])
  console.log('PASS Radmin loopback, two viewers, initial ceiling 6 Mbps')
  const source=await fast.locator('#v').evaluate(v=>v.currentSrc)
  assert.ok(source)
  await preferences(host)
  const button=host.locator('#radminOptimize')
  await button.waitFor({state:'visible'})
  async function toggle(enabled){
   await button.click()
   await host.waitForFunction(flag=>document.querySelector('#radminOptimize').getAttribute('aria-pressed')===String(flag),enabled)
   await Promise.all([ceiling(slow,enabled?1.5:6),ceiling(fast,6)])
   assert.equal(await fast.locator('#v').evaluate(v=>v.currentSrc),source,'The fast viewer should not reload')
   assert.equal(await host.isChecked('#saveTraffic'),initial.saver)
   assert.equal(Number(await host.inputValue('#uplink')),initial.uploadMbps)
   const {settings}=await invite()
   assert.equal(settings.saver,initial.saver)
   assert.equal(settings.uploadMbps,initial.uploadMbps)
  }
  await toggle(true)
  await host.waitForSelector('#radminStatus')
  await host.waitForFunction(()=>document.querySelector('#radminStatus').textContent.includes('Slow'))
  assert.match(await host.textContent('#radminStatus'),/Slow — 1\.5/)
  assert.doesNotMatch(await host.textContent('#radminStatus'),/Fast/)
  console.log('PASS slow viewer 1.5 Mbps, fast viewer 6 Mbps')
  if(throttle){
   console.log('Measured',await slow.textContent('#speedResult'))
   await host.click('.prefFoot button')
   await host.click('#play')
   const tabs=[host,slow,fast]
   await Promise.all(tabs.map(tab=>tab.waitForFunction(()=>!document.querySelector('#v').paused)))
   const points=[]
   for(let second=1;second<=15;second++){
    await new Promise(resolve=>setTimeout(resolve,1000))
    if(second===5)await restrict(.2)
    if(second===8)await restrict(2.9)
    const sample=await Promise.all(tabs.map(tab=>tab.locator('#v').evaluate(v=>{
     const b=v.buffered
     return {time:v.currentTime,ahead:b.length?b.end(b.length-1)-v.currentTime:0,paused:v.paused}
    })))
    assert.ok(sample.every(player=>!player.paused))
    points.push(sample)
   }
   const last=points.at(-1),delta=Math.abs(last[0].time-last[1].time)
   console.log('PASS three clocks',last.map(p=>p.time.toFixed(2)),
    'slow viewer minimum buffer (s)',Math.min(...points.map(p=>p[1].ahead)).toFixed(2))
   assert.ok(delta<.9)
   assert.ok(last.every((player,i)=>player.time-points[0][i].time>12))
   await host.click('#play')
   await preferences(host)
  }
  await toggle(false)
  assert.deepEqual(errors,[])
  console.log('PASS both ceilings restored, data saver unchanged')
 }finally{
  if(browser)await browser.close().catch(()=>{})
  if(srv.exitCode===null){srv.stdin.end('stop\n');await once(srv,'exit')}
 }
}
test().catch(error=>{console.error(error.stack.replaceAll(key,'[test]'));process.exitCode=1})
 .finally(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:3}))
