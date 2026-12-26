// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import fs from 'node:fs'
import {spawn} from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import {createRequire} from 'node:module'
const load=createRequire(import.meta.url)
let browser,context,player,main,activeBrowser
export async function launch(url,choice='auto'){
 if(choice!==activeBrowser){await browser?.close().catch(()=>{});browser=context=player=main=null;activeBrowser=choice}
 if(choice==='nativefirefox'||choice==='firefox'){
  const exe=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean).map(dir=>path.join(dir,'Mozilla Firefox','firefox.exe')).find(name=>fs.existsSync(name))
  if(!exe)throw Error('Firefox не установлен')
  const target=new URL(url)
  target.searchParams.set('browser','nativefirefox')
  const instance=spawn(exe,['-new-window',target.href],{stdio:'ignore',detached:true})
  await new Promise((ok,fail)=>{instance.once('spawn',ok);instance.once('error',fail)})
  instance.unref();return
 }
 if(main&&!main.isClosed()&&main.url()===url){await main.bringToFront();return}
 const {chromium}=load(load.resolve('playwright-core',{paths:[path.join(process.cwd(),'runtime'),process.cwd()]}))
 if(!browser?.isConnected()){
  const profile=path.join(process.env.LOCALAPPDATA||os.homedir(),'Noctra','Profiles')
  const open=channel=>chromium.launchPersistentContext(path.join(profile,channel),{
   channel,headless:false,chromiumSandbox:true,viewport:null,acceptDownloads:false,args:['--start-maximized']
  })
  if(choice==='auto'){
   try{context=await open('chrome')}catch{
    try{context=await open('msedge')}catch{return launch(url,'nativefirefox')}
   }
  }else context=await open(choice)
  browser=context.browser()
 }
 main=context.pages().find(p=>p.url()==='about:blank')||await context.newPage()
 // Under automation Chrome can put the document in fullscreen without changing the OS window.
 const session=await context.newCDPSession(main)
 const {windowId}=await session.send('Browser.getWindowForTarget')
 let previous=null,queue=Promise.resolve()
 const bounds=async()=> (await session.send('Browser.getWindowBounds',{windowId})).bounds
 const resize=windowState=>session.send('Browser.setWindowBounds',{windowId,bounds:{windowState}})
 async function syncWindow(){
  if(main.isClosed())return
  const full=main.url()===url&&await main.evaluate(()=>document.fullscreenElement===document.querySelector('main')&&!!document.fullscreenElement)
  if(full){
   if(previous)return
   const before=await bounds()
   if(before.windowState==='fullscreen')return
   if(!['maximized','normal'].includes(before.windowState))return
   previous=before.windowState
   await resize('fullscreen')
  }else if(previous){
   const restore=previous
   previous=null
   if((await bounds()).windowState==='fullscreen'){
    await resize('normal')
    if(restore==='maximized')await resize('maximized')
   }
  }
 }
 await main.exposeBinding('zalSyncWindow',({frame})=>{
  if(frame!==main.mainFrame()||frame.url()!==url)return
  queue=queue.then(syncWindow).catch(()=>console.warn('Не удалось изменить размер окна Chrome.'))
  return queue
 })
 await main.goto(url,{waitUntil:'domcontentloaded'})
}
function identify({action,value,focus}){
 const visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'
 const sources=[...document.querySelectorAll('video,iframe')].filter(visible)
 const media=sources.sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight).find(el=>el.tagName==='VIDEO'||(el.clientWidth>=300&&el.clientHeight>=160&&/video|player|embed|stream|movie|film/i.test(el.src+' '+el.className+' '+el.id+' '+el.parentElement.className)))
 const res={video:!!media,seasons:[],episodes:[]}
 if(media&&focus)media.scrollIntoView({block:'center',behavior:'smooth'})
 for(const type of ['season','episode']){
  const plural=type+'s'
  const selector='[data-'+type+'],[data-'+type+'-id],.b-simple_'+type+'__item,.'+type+'-item,.'+type+',.'+plural+' button,.'+plural+' a,select[name*="'+type+'"] option,select[id*="'+type+'"] option,select[class*="'+type+'"] option'
  for(const el of document.querySelectorAll(selector)){
   const select=el.closest('select')
   if(!visible(select||el)||el.closest('form[action]')&&!select)continue
   const label=(el.textContent||el.title||'').trim().replace(/\s+/g,' ')
   if(label.length>70||/https?:|реклам|скачать|купить/i.test(label))continue
   const n=label.match(/\d{1,4}/)?.[0]||el.getAttribute('data-'+type)
   if(!n||!/^\d{1,4}$/.test(n)||res[plural].includes(n))continue
   res[plural].push(n)
   if(action===type&&value===n){
    if(select){select.value=el.value;select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}))}
    else if(!el.closest('a')||new URL(el.closest('a').href,location.href).origin===location.origin)el.click()
    res.clicked=true;return res
   }
   if(res[plural].length>=500)break
  }
 }
 return res
}
// Read the actual player controls, not episode counts from recommendation cards.
function rezkaControls({action,value,root}){
 const visible=e=>e&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'
 const text=e=>(e.innerText||e.textContent||'').trim().replace(/\s+/g,' ')
 const labels={season:'сезон',episode:'сери(?:я|и|ю|й)'}
 const number=(s,k)=>{
  const word=labels[k]
  return s.match(new RegExp('^(?:'+word+'\\s*№?\\s*(\\d{1,4})|(\\d{1,4})\\s*'+word+')$','i'))?.slice(1).find(Boolean)||(/^\d{1,4}$/.test(s)?s:'')
 }
 const result={seasons:[],episodes:[],video:false}
 const media=[...document.querySelectorAll('video,iframe')].filter(e=>visible(e)&&e.clientWidth>=250&&e.clientHeight>=135)
 const rank=e=>(e.closest(".fplayer")?20:0)+(e.tagName==='VIDEO'?10:0)+(/player|embed|serial|movie|film|cdnvideo/i.test([e.id,e.className,e.src,e.parentElement.className].join(' '))?5:0)+(e.clientHeight>=300?3:0)+Math.min(2,e.clientWidth*e.clientHeight/500000)
 const best=media.sort((a,b)=>rank(b)-rank(a))[0]
 result.video=!!best&&rank(best)>=3
 if(root&&action==='open'){
  const anchor=[...document.querySelectorAll('h2,h3,h4')].find(e=>/^смотреть онлайн/i.test(text(e)))
  if(anchor)anchor.scrollIntoView({block:'start'})
 }
 const types=['season','episode']
 const selects=[...document.querySelectorAll('select')].filter(e=>!e.closest('form[action]'))
 const candidates=root&&!document.querySelector('video')?[]:[...document.querySelectorAll('button,div,span,li,[role=combobox],[role=button]')].filter(e=>e.childElementCount<=4&&!e.closest('a,form,select')&&e.textContent.length<36&&visible(e))
 for(const k of types){
  const list=result[k+'s']
  const add=n=>{if(n&&!list.includes(n)&&list.length<500)list.push(n)}
  const active=e=>e.matches('.active,.current,.selected,[aria-selected=true],[aria-current=true],[data-active="1"]')
  // The embedded player at rezka.fm renders its menu entries before opening.
  const head=[...document.querySelectorAll('#player [class*="headText_"]')].find(e=>[...e.parentElement.parentElement.querySelectorAll('[class*="item_"]')].some(item=>number(text(item),k)&&/\D/.test(text(item))))
  if(head){
   result[k]=number(text(head),k)
   const menu=head.parentElement.parentElement
   const choices=[...menu.querySelectorAll('[class*="item_"]')].filter(e=>number(text(e),k)&&/\D/.test(text(e)))
   for(const option of choices)add(number(text(option),k))
   if(choices.length){
    if(action===k){
     const target=choices.find(e=>number(text(e),k)===value)
     if(target){
      if(result[k]!==value)target.click()
      return {...result,clicked:true}
     }
    }
    continue
   }
  }

  const select=selects.find(el=>[el.id,el.name,el.className,el.getAttribute('aria-label')].some(s=>s&&new RegExp(k+'|'+labels[k],'i').test(s))||[...el.options].some(o=>number(text(o),k)&&/\D/.test(text(o))))
  if(select){
   for(const opt of select.options){
    const n=number(text(opt),k)
    if(!n||opt.disabled)continue
    add(n)
    if(opt.selected)result[k]=n
    if(action===k&&n===value){
     select.selectedIndex=opt.index
     for(const name of ['input','change'])select.dispatchEvent(new Event(name,{bubbles:true}))
     return {...result,clicked:true}
    }
   }
   if(list.length)continue
  }
  const exact=candidates.filter(e=>number(text(e),k)&&/\D/.test(text(e)))
  const explicit=[...document.querySelectorAll('.b-simple_'+k+'__item,[data-'+k+'_id],[data-'+k+'-id],[data-'+k+']')].filter(e=>visible(e)&&!e.closest('a,form')&&(k!=='season'||!e.matches('[data-episode_id],[data-episode],[data-episode-id]'))&&e.textContent.length<40)
  const buttons=explicit.length?explicit:exact
  const get=e=>number(e.getAttribute('data-'+k+'_id')||e.getAttribute('data-'+k+'-id')||e.getAttribute('data-'+k)||e.getAttribute('data-tab_id')||text(e),k)
  for(const el of buttons){
   const n=get(el);add(n)
   if(n&&active(el))result[k]=n
  }
  // Custom dropdowns can keep their choices hidden until the header is clicked.
  if(!explicit.length&&list.length===1&&exact.length){
   const trigger=exact.at(-1)
   result[k]=list[0]
   let box=trigger
   for(let j=0;j<4&&box.parentElement&&box.parentElement!==document.body;j++){
    box=box.parentElement
    const children=[...box.querySelectorAll('li,button,div,span,[role=option]')].filter(e=>e.childElementCount<=2&&e.textContent.length<32&&!e.closest('a,form')&&number(text(e),k)&&/\D/.test(text(e)))
    if(new Set(children.map(e=>number(text(e),k))).size>1){
     for(const child of children){add(number(text(child),k));buttons.push(child)}
     break
    }
   }
   if(action===k&&value!==result[k]&&!buttons.some(e=>get(e)===value&&visible(e))){
    trigger.click()
    return {...result,opened:true}
   }
  }
  if(action===k&&list.includes(value)){
   const target=buttons.find(e=>visible(e)&&get(e)===value)
   if(target){target.click();return {...result,clicked:true}}
  }
 }
 if(action==='focus'&&best&&result.video){
  let target=best
  if(best.tagName==='VIDEO'){
   const container=best.closest('#cdnplayer,#player,.player,.video-js,.plyr,[class*="player-wrapper"]')
   if(container)target=container
   else if(best.parentElement!==document.body)target=best.parentElement
  }
  target.setAttribute('data-noctra-stage','')
  const style=document.createElement('style');style.id='noctra-stage-css'
  style.textContent='html,body{overflow:hidden!important;background:#000!important}body *:has([data-noctra-stage]){transform:none!important;filter:none!important;contain:none!important;overflow:visible!important;clip-path:none!important;z-index:auto!important}[data-noctra-stage]{position:fixed!important;inset:0!important;z-index:2147483647!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;background:black!important}[data-noctra-stage] video{width:100%!important;height:100%!important;object-fit:contain!important}'
  document.head.append(style)
  result.focused=true
 }
 return result
}
async function inspectRezka(page,d){
 const clear=()=>page.evaluate(()=>{
  document.querySelectorAll('#noctra-stage-css').forEach(e=>e.remove())
  document.querySelectorAll('[data-noctra-stage]').forEach(e=>e.removeAttribute('data-noctra-stage'))
 })
 if(['restore','focus'].includes(d.action))await clear()
 const read=async(action)=>{
  const res={rezka:true,title:(await page.title()).slice(0,100),seasons:[],episodes:[],video:false}
  res.focused=await page.locator('[data-noctra-stage]').count()>0
  for(const frame of page.frames().slice(0,24)){
   const root=frame===page.mainFrame()
   if(!root){
    const frameBox=await frame.frameElement().then(el=>el.boundingBox()).catch(()=>null)
    if(!frameBox||frameBox.width<240||frameBox.height<130)continue
   }
   const found=await frame.evaluate(rezkaControls,{action:!root&&action==='focus'?'scan':action,value:String(d.value),root}).catch(()=>null)
   if(!found)continue
   res.video||=found.video;res.focused||=!!found.focused
   for(const k of ['season','episode']){
    if(found[k+'s'].length>res[k+'s'].length){
     res[k+'s']=found[k+'s'];res[k]=found[k]
    }
   }
   if(found.clicked||found.opened)return {...res,clicked:found.clicked,opened:found.opened}
  }
  return res
 }
 let data=await read(d.action)
 if(d.action==='open'&&!data.episodes.length){
  for(let i=0;i<14;i++){
   await page.waitForTimeout(450);data=await read('scan')
   if(data.episodes.length)break
  }
 }
 if(['season','episode'].includes(d.action)){
  if(data.opened){await page.waitForTimeout(220);data=await read(d.action)}
  if(!data.clicked)throw Error('Выбери серию в плеере через «К сайту», затем нажми «Найти снова».')
  for(let i=0;i<9;i++){
   await page.waitForTimeout(i===0?550:330)
   data=await read('scan')
   if(data.episodes.length&&(!data[d.action]||data[d.action]===d.value))break
  }
 }
 return data
}

let rezka=false,siteStatus=0,siteVersion=0
export async function site(d){
 if(d.action==='close'){
  siteVersion++
  const previous=player
  player=null
  await previous?.close().catch(()=>{})
  return {}
 }
 if(!context||main.isClosed())throw Error('Перезапусти Start.cmd или открой сайт обычной вкладкой.')
 if(d.action==='open'){
  const url=new URL(d.url)
  if(url.protocol!=='https:'||url.username||url.password)throw Error('Нужна HTTPS-ссылка на страницу.')
  const version=++siteVersion
  await player?.close().catch(()=>{})
  const tab=await context.newPage()
  if(version!==siteVersion){await tab.close();throw Error("Отменено")}
  player=tab
  const current=player
  rezka=/(^|\.)(?:hdrezka|rezka)\./i.test(url.hostname)
  siteStatus=0
  const response=await current.goto(url.href,{waitUntil:'commit',timeout:16000})
  siteStatus=response?.status()||0
  await current.waitForLoadState('domcontentloaded',{timeout:3500}).catch(()=>{})
  await current.waitForTimeout(600)
  await main.bringToFront()
 }
 if(!player||player.isClosed())throw Error('Вкладка закрыта. Вставь ссылку заново.')

 if(d.action==='show'){await player.bringToFront();return {}}
 if(rezka){
  if(siteStatus>=400&&d.action==='open')return {title:siteStatus+' · HDrezka',rezka:true,seasons:[],episodes:[],video:false}
  return inspectRezka(player,d)
 }
 const result={title:(await player.title()).slice(0,100),seasons:[],episodes:[],video:false}
 for(const frame of player.frames().slice(0,20)){
  const found=await frame.evaluate(identify,{action:d.action,value:d.value,focus:['open','scan'].includes(d.action)}).catch(()=>null)
  if(!found)continue
  result.video||=found.video
  for(const key of ['seasons','episodes'])if(found[key].length>result[key].length)result[key]=found[key]
  if(found.clicked)break
 }
 return result
}
