// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import {backgroundStore} from './background.mjs'
import {submissions} from './contributions.mjs'
import {mixOrder,restoreOrder,addTracks,parkedState,audioLink} from './music.mjs'
import {participants,fits,expire} from './presence.mjs'
import {updater} from './update.mjs'
const updates=updater(process.cwd(),process.env.LOCALAPPDATA||os.homedir())
import {identify,working,selectEncoder,encodeStream} from './hardware.mjs'
import {PassThrough} from 'node:stream'
import {streamMeter,chooseStep,clockShift,bufferMonitor,bufferPolicy,playbackPlan,recoveryLead,networkSample,uploadGap,upgradeCooldown} from './playback.mjs'
import {deliver,sendPart,watchPartIdle,menuRates,adaptiveRates,viewerRate,frameSize,suggestedRate,splitUpload,pacingBlock} from './delivery.mjs'
import {installed,loginFx,startFx,admit,guestServer} from './tunnel.mjs'
import {connect,watchExit,settings,saveSettings} from './connection.mjs'
import {launch,site} from './cinema.mjs'
import {spawn} from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash,randomBytes} from 'node:crypto'
import {pipeline} from 'node:stream/promises'
import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
const run=promisify(execFile)
const active=new Set()
const bundled=name=>path.join(process.cwd(),'runtime',name+'.exe')
const mediaTool=name=>fs.existsSync(bundled(name))?bundled(name):name+'.exe'
const ffmpeg=mediaTool('ffmpeg'),ffprobe=mediaTool('ffprobe')
const inputOptions=['-protocol_whitelist','file','-format_whitelist','mov,matroska,webm,avi,mpegts,asf,mp3,wav,flac,ogg,aac,aiff']
const movieExt=/[.](mov|mp4|m4v|webm|mkv|avi|ts|m2ts|wmv)$/i
function localMedia(name,audio=false){
 const valid=p=>typeof p==='string'&&/^[a-z]:[\\/]/i.test(p)&&!/[\x00-\x1f:]/.test(p.slice(2))&&
  (audio?Object.hasOwn(audioTypes,path.extname(p).toLowerCase()):movieExt.test(p))
 if(!valid(name))throw Error('Проверь путь к файлу.')
 const real=fs.realpathSync(name)
 if(!valid(real)||!fs.statSync(real).isFile())throw Error('Проверь файл.')
 return real
}
const picker=Buffer.from(`
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Filter = 'Video|*.mov;*.mp4;*.m4v;*.webm;*.mkv;*.avi;*.ts;*.m2ts;*.wmv'
$d.Title = if ($env:NOCTRA_LANG -eq 'en') { 'NOCTRA — Open movie' } else { 'NOCTRA — Открыть фильм' }
$w = New-Object System.Windows.Forms.Form
$w.TopMost = $true
if ($d.ShowDialog($w) -eq 'OK') { [Console]::Write($d.FileName) }
$w.Dispose()
$d.Dispose()`,'utf16le').toString('base64')
async function choose(signal){
 const exe=path.join(process.cwd(),'runtime','Picker.exe')
 if(fs.existsSync(exe))return (await run(exe,[String(process.pid)],{windowsHide:false,signal})).stdout.trim()
 const {stdout}=await run('powershell.exe',['-NoProfile','-STA','-EncodedCommand',picker],{windowsHide:true,signal})
 return stdout.trim()
}
const captions=new Map()
// Preview frames never consume a viewer's playback slots or read caller-supplied paths.
const thumbnailCache=new Map()
let thumbnailJob,thumbnailReadyAt=0
function resetThumbnails(){
 thumbnailCache.clear()
 thumbnailJob?.task.child.kill()
 thumbnailJob=null;thumbnailReadyAt=0
}
async function sendThumbnail(q,current,res,done){
 if(!current)return done(403)
 const movie=q.get('movie'),t=q.get('t')
 if(!file||state.mode!=='file'||state.radio||!movie||movie!==state.movieKey)return done(404)
 if(!/^(0|[1-9]\d{0,6})$/.test(t)||!(Number(t)<state.duration))return done(400)
 const peer=current[1],now=Date.now()
 if(now<peer.nextThumbnail||peer.readingThumbnail)return done(429)
 peer.nextThumbnail=now+150
 let frame=thumbnailCache.get(t)
 if(!frame){
  // A single one-thread decode for the room. Coalesce equal requests and
  // drop competing ones rather than queuing work as the pointer moves.
  if(!thumbnailJob&&now>=thumbnailReadyAt){
   thumbnailReadyAt=now+250
   const task=run(ffmpeg,['-nostdin','-v','error','-threads','1','-filter_threads','1',
    ...inputOptions,'-ss',t,'-i',file,'-map','0:V:0','-an','-sn','-dn','-frames:v','1',
    '-vf','scale=224:126:force_original_aspect_ratio=decrease,pad=224:126:(ow-iw)/2:(oh-ih)/2,setsar=1',
    '-c:v','mjpeg','-q:v','5','-threads','1','-f','image2pipe','pipe:1'],
    {encoding:'buffer',windowsHide:true,maxBuffer:65536,timeout:3000})
   const job=thumbnailJob={t,task}
   job.result=task.then(({stdout})=>{
    if(job!==thumbnailJob||!stdout.length)return
    // At most 96 JPEGs of 64 KiB, only for this movie.
    if(thumbnailCache.size>=96)thumbnailCache.delete(thumbnailCache.keys().next().value)
    thumbnailCache.set(t,stdout)
    return stdout
   }).catch(()=>null).finally(()=>{if(job===thumbnailJob)thumbnailJob=null})
  }
  if(thumbnailJob?.t!==t)return done(429)
  peer.readingThumbnail=true
  try{frame=await thumbnailJob.result}finally{peer.readingThumbnail=false}
  if(res.destroyed)return
  if(clients.get(current[0])!==peer||movie!==state.movieKey)return done(409)
  if(!frame)return done(422)
 }
 res.setHeader('Content-Type','image/jpeg')
 res.setHeader('Content-Length',frame.length)
 return done(200,frame)
}
function trackList(streams,type){
 const languages={rus:'Русский',ru:'Русский',eng:'Английский',en:'Английский',ukr:'Украинский',fra:'Французский',fre:'Французский',jpn:'Японский',deu:'Немецкий',ger:'Немецкий',spa:'Испанский',ita:'Итальянский',kor:'Корейский',chi:'Китайский',zho:'Китайский'}
 return streams.filter(t=>t.codec_type===type).map((t,index)=>{
  const lang=t.tags?.language?.toLowerCase()
  const name=languages[lang]||(lang&&lang!=='und'?lang.toUpperCase():'Дорожка '+(index+1))
  const extra=(t.tags?.title||'').slice(0,65)
  return {index,label:[name,extra,t.channels?t.channels+' кан.':''].filter(Boolean).join(' · '),codec:t.codec_name,preferred:!!t.disposition?.default}
 })
}
let outputRate=null
function selectedRate(duration,bitrate,convert){
 if(!(duration>0))return 0
 if(outputRate!==null)return outputRate
 return ((['funnel','fx'].includes(mode)&&(bitrate>6||convert))||(mode==='radmin'&&(bitrate>8||convert)))?6:0
}
async function openMovie(input,compat,autoplay=false,sharedTitle=''){
 const signal=busy.signal
 const real=localMedia(input.trim().replace(/^"|"$/g,''))
 const ext=path.extname(real).toLowerCase()
 let audios=[],subs=[];let convert=compat||!['.mov','.mp4','.m4v','.webm'].includes(ext),duration=0
 try{
  const {stdout}=await run(ffprobe,['-v','error',...inputOptions,'-show_entries','stream=codec_name,codec_type,pix_fmt,channels:stream_tags=language,title:stream_disposition=default:format=duration','-of','json',real],{timeout:18000,windowsHide:true,signal})
  const meta=JSON.parse(stdout),video=meta.streams.find(x=>x.codec_type==='video'),audio=meta.streams.find(x=>x.codec_type==='audio')
  if(!video)throw Error()
  audios=trackList(meta.streams,'audio')
  subs=trackList(meta.streams,'subtitle').filter(t=>['ass','ssa','subrip','webvtt','mov_text','text','srt'].includes(t.codec))
  duration=Number(meta.format.duration)
  if(ext!=='.webm'&&(video.codec_name!=='h264'||video.pix_fmt!=='yuv420p'||(audio&&audio.codec_name!=='aac')))convert=true
 }catch(e){if(convert||e.code!=='ENOENT')throw e}
 signal.throwIfAborted()
 if(convert&&!(duration>0&&Number.isFinite(duration)))throw Error()
 const bitrate=duration>0?fs.statSync(real).size*8/duration/1e6:0
 const rate=selectedRate(duration,bitrate,convert)
 const stat=fs.statSync(real)
 const identity=movieId(real.toLowerCase()+'|'+stat.size+'|'+stat.mtimeMs)
 change('file',sharedTitle||path.basename(real),'',ext==='.webm'&&!convert?'video/webm':'video/mp4',{convert,duration,rate,bitrate,audios,subs,movieKey:key(),defaultAudio:Math.max(0,audios.findIndex(t=>t.preferred))},autoplay,identity)
 file=real
}
// Pull the same MP4 in finite HTTP responses for proxies that buffer a long response.
function openParts(client,key,from,rate,audio){
 client.parts?.pipe.destroy()
 const partSize=(rate>8?1536:rate>6?1024:768)*1024
 const pipe=new PassThrough({highWaterMark:partSize})
 const job=client.parts={key,pipe,rev:state.rev,next:0,partSize}
 active.add(pipe)
 watchPartIdle(job,()=>!state.playing&&state.rev===job.rev&&client.parts===job&&[...clients.values()].includes(client))
 pipe.once('close',()=>active.delete(pipe))
 pipe.on('error',()=>{})
 encode({method:'GET'},pipe,from,rate,audio)
 return job
}
function encode(req,res,from,rate,audio){
 if(!Number.isFinite(from)||from<0||from>=state.duration)return res.writeHead(416).end()
 if(state.radio)return req.method==='HEAD'?res.writeHead(200,{'Content-Type':'audio/mpeg'}).end():encodeSound(res,from)
 const [width,height]=frameSize(rate)
 const filter=rate?'scale=w=min(iw\\,'+width+'):h=min(ih\\,'+height+'):force_original_aspect_ratio=decrease:force_divisible_by=2':'pad=ceil(iw/2)*2:ceil(ih/2)*2'
 const budget=rate?['-maxrate',rate*1000+'k','-bufsize',rate*1500+'k','-fpsmax','30','-tune','zerolatency']:[]
 const encoderArgs=['-nostdin','-v','error',...inputOptions,...(rate?['-readrate','1.25','-readrate_initial_burst','3.2']:[]),'-ss',String(from),'-i',file,
 '-map','0:v:0','-map','0:a:'+audio+'?','-c:v','libx264','-preset','veryfast','-threads','3','-crf','20','-pix_fmt','yuv420p','-vf',filter,...budget,'-g','48',
 '-c:a','aac','-ac','2','-b:a',rate?'128k':'192k','-movflags','+empty_moov+default_base_moof+frag_keyframe','-frag_duration','300000','-f','mp4','pipe:1']
 if(res.writeHead){
  res.writeHead(200,{'Content-Type':'video/mp4','Accept-Ranges':'none','X-Accel-Buffering':'no'})
  if(req.method==='HEAD')return res.end()
  res.flushHeaders()
 }
 if(rate){
  const device=selectEncoder(settings().encoder)
  const key=[state.rev,from,rate,audio,device].join('/')
  return deliver(key,res,()=>{
   const job=encodeStream(ffmpeg,encoderArgs,device,rate,name=>{
    broadcast('warning','Кодировщик '+name.toUpperCase()+' недоступен. Переключаюсь на CPU.')
   })
   return {stream:paced(job.stream,(rate*1.28+.28)*125000),stop:job.stop}
  })
 }
 const proc=spawn(ffmpeg,encoderArgs,{windowsHide:true,stdio:['ignore','pipe','inherit']})
 proc.on('error',()=>res.destroy())
 res.once('close',()=>proc.kill())
 proc.stdout.pipe(res)
}

let ip=null,mode=null,connecting=false,remote=null
const cli=path.join(process.env.ProgramFiles||'C:\\Program Files','Tailscale','tailscale.exe')
let gate=null
let funnel=null,approval='',progress=''
function viewers(req,res){
 const pathname=req.url.split('?')[0]
 const allowed=req.method==='POST'?['/entry','/chat','/sync','/leave','/rtc','/suggest','/upload']:
  req.method==='GET'?['/','/favicon.ico','/events','/time','/bandwidth','/video','/background','/part','/watch','/subtitles','/thumbnail']:
  req.method==='HEAD'?['/video','/background']:[]
 if(!allowed.includes(pathname)||req.headers['sec-fetch-site']==='cross-site'&&pathname!=='/'){
  res.writeHead(403);res.end();return
 }
 delete req.headers.authorization
 return handler(req,res)
}
async function startFunnel(password){
 if(!fs.existsSync(cli))throw Error('Установи Tailscale на ПК ведущего и войди в аккаунт.')
 let status
 try{
  progress='Подключаю Tailscale…';status=await connect()
 }catch{progress='';throw Error('Не удалось запустить Tailscale. Проверь службу Tailscale в Windows и повтори вход.')}
 if(status.BackendState!=='Running'){progress='';throw Error(status.BackendState==='NeedsLogin'?'Войди в Tailscale через значок в трее и повтори вход в зал.':'Tailscale ещё не подключился. Проверь интернет и повтори вход.')}
 const dns=status.Self?.DNSName?.replace(/\.$/,'')
 if(!dns||!/^[a-z0-9.-]+\.ts\.net$/i.test(dns))throw Error('Не найден адрес Tailscale. Проверь MagicDNS.')
 const guest=guestServer(viewers)
 await new Promise((ok,fail)=>{guest.once('error',fail);guest.listen(0,'127.0.0.1',ok)})
 const target='http://127.0.0.1:'+guest.address().port
 const child=spawn(cli,['funnel','--https=8443',target],{windowsHide:true,stdio:['ignore','pipe','pipe']})
 funnel=child
 progress='Запускаю Funnel…'
 return new Promise((resolve,reject)=>{
  let log='',ready=false,finished=false
  const timer=setTimeout(()=>fail('Нет ответа от Funnel. Проверь разрешение в Tailscale и повтори вход.'),180000)
  function fail(message){
   if(finished)return
   finished=true;clearTimeout(timer)
   guest.close();guest.closeAllConnections()
   if(!child.killed)child.kill()
   if(funnel===child){if(ready)room=key();funnel=null;gate=null;approval='';progress='';ip=null;mode=null;remote=null}
   if(ready)broadcast('offline','Funnel отключился. Обнови страницу ведущего для повторного запуска.')
   else reject(Error(message))
  }
  function output(data){
   if(finished||ready)return
   log=(log+data.toString()).slice(-8000)
   const action=log.match(/https:\/\/login\.tailscale\.com\/[^\s]+/)
   if(action){approval=action[0];progress='Подтверди включение Funnel в Tailscale.'}
   const address='https://'+dns+':8443'
   if(log.includes(address)&&/available on the internet|funnel on/i.test(log)){
    clearTimeout(timer);approval='';progress='';ready=true
    gate=admit('funnel',password);ip=address;remote=guest;mode='funnel';resolve()
   }
  }
  child.stdout.on('data',output);child.stderr.on('data',output)
  child.once('error',()=>fail('Не удалось запустить Tailscale.'))
  child.once('exit',()=>fail('Funnel остановлен. Проверь разрешение Funnel и доступность порта 8443.'))
 })
}

function networks(){
 const result={fx:installed(),radmin:null,funnel:fs.existsSync(cli)}
 for(const [name,addrs] of Object.entries(os.networkInterfaces())){
  for(const a of addrs){
   if(a.internal||a.family!=='IPv4')continue
   if(/radmin/i.test(name)&&a.address.startsWith('26.'))result.radmin=a.address

  }
 }
 return result
}
async function connectNetwork(choice,password){
 if(mode===choice&&mode)return
 if(mode||connecting)throw Error('Сеть уже выбрана. Чтобы сменить её, перезапусти зал.')
 if(choice==='fx'){
  if(!installed())throw Error('Установи fxTunnel для Windows и нажми «Обновить список».')
  connecting=true
  try{
   const result=await startFx(viewers,child=>{
    if(child!==funnel)return
    room=key();gate=null;funnel=null;ip=null;mode=null;remote=null
    broadcast('offline','fxTunnel отключился. Открой зал заново.')
   })
   if(result.child.exitCode!==null)throw Error('fxTunnel отключился.')
   gate=admit('fx',password);funnel=result.child;remote=result.guest;ip=result.address;mode='fx';report()
   return
  }finally{connecting=false}
 }
 if(choice==='funnel'){
  connecting=true
  try{return await startFunnel(password)}finally{connecting=false}
 }
 const addr=choice==='radmin'&&networks().radmin
 if(!addr)throw Error('Запусти выбранную программу и обнови список сетей.')
 connecting=true
 try{
  const candidate=guestServer(viewers)
  await new Promise((resolve,reject)=>{
   candidate.once('error',reject)
   candidate.listen(port,addr,resolve)
  })
  try{await watchExit('radmin')}catch{candidate.close();throw Error()}
  gate=admit('radmin',password);remote=candidate;ip=addr;mode=choice
  console.log(mode+' · '+ip)
 }catch{throw Error('Не удалось открыть порт в этой сети. Проверь подключение и другие запущенные окна зала.')}
 finally{connecting=false}
}
const key=()=>randomBytes(20).toString('hex')
const host=process.env.HOST_KEY||key()
let room=key()
const appVersion=JSON.parse(fs.readFileSync(new URL('./package.json',import.meta.url),'utf8')).version
const english=JSON.parse(fs.readFileSync(new URL('./english.json',import.meta.url),'utf8'))
const html=fs.readFileSync(new URL('./index.html',import.meta.url),'utf8').replace('{{VERSION}}',appVersion)
 .replace('/* playback helpers */',()=>[streamMeter,chooseStep,clockShift,bufferMonitor,bufferPolicy,playbackPlan,recoveryLead,networkSample,uploadGap,upgradeCooldown].join('\n'))
 .replace('{{ENGLISH}}',()=>JSON.stringify(english).replaceAll('<','\\u003c'))
 .replace('{{VIDEO_RATES}}',JSON.stringify({menuRates,adaptiveRates}))
const localTabs=new Set()
const script=html.toString().match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/\r\n?/g,'\n')
const hash=createHash('sha256').update(script).digest('base64')
const policy="default-src 'none'; script-src 'sha256-"+hash+"'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; media-src 'self' blob: https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
const clients=new Map(), listeners=new Set(), chat=[]
let state={mode:'empty',rev:0}, file, busy=false, generation=0
const send=(r,type,data)=>{
 if(type==='state'&&clients.get(r)?.guest&&!data.radio&&['file','live'].includes(data.mode)){
  const field=data.mode==='file'?'rate':'liveRate'
  data={...data,[field]:ceilingFor(clients.get(r))}
 }
 if(r.destroyed||r.writableEnded)return
 if(r.writableLength>512*1024){r.destroy();return}
 r.write('event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n')
}
function tellGuests(type,data){
 for(const [r,c] of clients)if(c.guest)send(r,type,data)
}
function broadcast(type,data){for(const r of clients.keys())send(r,type,data)}

// A single private transfer to the current room, never a public speed test.
const sampleBlock=randomBytes(512*1024)
let sampling=null,lastCheck=0,allocationTimer
// This flag belongs to the running room only. Never edit adapter settings
// or the host's saved quality, upload limit or data saver preferences.
let optimizeRadmin=false
function roomCaps(peers){
 return splitUpload(peers,state,settings(),optimizeRadmin)
}
const viewersNow=()=>[...clients.values()].filter(c=>c.guest)
function connectionResults(){
 const guests=viewersNow()
 const tested=guests.filter(c=>c.mbps>0)
 const mbps=tested.length?Math.min(...tested.map(c=>c.mbps)):0
 const summary={guests:guests.length,tested:tested.length,rate:suggestedRate(mbps)}
 if(optimizeRadmin){
  const base=splitUpload(guests,state,settings())
  summary.limited=roomCaps(guests).flatMap((rate,i)=>rate===base[i]?[]:[{name:guests[i].name,rate}])
 }
 for(const [r,c] of clients)if(c.admin)send(r,'networkReport',summary)
}
function testRoute(c,req,res,done){
 if(!c?.guest||req.method!=='GET'||req.headers['x-zal']!=='1')return done(403)
 const now=Date.now()
 if(c.lastTest&&now-c.lastTest<20000)return done(429)
 if(sampling||now-lastCheck<220)return done(409)
 sampling=res
 c.lastTest=lastCheck=now
 const token=key()
 c.test={token,at:now}
 const release=()=>{if(sampling===res)sampling=null}
 res.once('close',release)
 res.once('finish',release)
 res.setTimeout(8000,()=>res.destroy())
 res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':sampleBlock.length,'X-Sample':token})
 res.end(sampleBlock)
}
function acceptSample(c,q){
 if(!c.test||c.test.token!==q.get('sample')||Date.now()-c.test.at>15000)return false
 c.test=null
 const mbps=Number(q.get('mbps'))
 if(!Number.isFinite(mbps)||mbps<=0||mbps>10000)return false
 c.mbps=mbps
 connectionResults()
 scheduleSharing()
 return true
}
function ceilingFor(c){
 const fallback=(state.mode==='live'?state.liveRate:state.rate)||0
 if(!c?.guest||state.radio||!['file','live'].includes(state.mode))return fallback
 if(c.allocatedRev!==state.rev){
  const peers=viewersNow()
  c.ceiling=roomCaps(peers)[peers.indexOf(c)]??fallback
  c.allocatedRev=state.rev
 }
 return c.ceiling
}
function scheduleSharing(delay=800){
 clearTimeout(allocationTimer)
 if(!delay)return updateSharing()
 allocationTimer=setTimeout(updateSharing,delay)
 allocationTimer.unref()
}
function updateSharing(){
 if(state.radio||!['file','live'].includes(state.mode))return
 const peers=viewersNow(),caps=roomCaps(peers)
 for(const [r,c] of clients){
  if(!c.guest)continue
  const rate=caps[peers.indexOf(c)]
  if(c.allocatedRev===state.rev&&c.ceiling===rate)continue
  c.allocatedRev=state.rev;c.ceiling=rate
  send(r,'allowance',{rev:state.rev,rate})
 }
}
function roster(){broadcast('people',participants(clients.values()))}
setInterval(()=>{if(clients.size)roster()},3000).unref()
setInterval(()=>expire(clients,Date.now()),10000).unref()
setInterval(()=>{for(const r of clients.keys())if(!r.writableNeedDrain)r.write(': ping\n\n')},12000).unref()
// Only opaque movie identifiers and playback times are written to disk.
const historyPath=path.join(process.env.NOCTRA_DATA||path.join(process.env.LOCALAPPDATA||os.homedir(),'Noctra'),'positions.json')
// The only public identifier of the default music is a random cache id.
// Keep its clock and responses independent of the film and music queues.
const backdrop=backgroundStore({root:path.resolve(path.dirname(historyPath)),ffmpeg,ffprobe,inputOptions})
const backgroundReaders=new Set()
let bgJob,backgroundSince=0
function roomIdle(){return state.mode==='empty'||(state.finished&&!state.playing)}
function backgroundInfo(){
 const track=backdrop.current
 if(!track)return null
 if(roomIdle()&&!backgroundSince)backgroundSince=Date.now()
 return {id:track.id,title:track.title,duration:track.duration,since:roomIdle()?backgroundSince:0}
}
function endBackground(){
 backgroundSince=0
 for(const response of backgroundReaders)response.destroy()
 backgroundReaders.clear()
}
function publishState(){
 planFade()
 if(!roomIdle())endBackground()
 broadcast('state',{...state,outputRate,background:backgroundInfo()})
 if(optimizeRadmin)connectionResults()
}
async function setBackground(d,res,done){
 if(bgJob)return done(409,'BUSY')
 const job=bgJob=new AbortController()
 const cancel=()=>job.abort()
 res.once('close',cancel)
 try{
  if(d.action==='clear'){
   backdrop.clear()
  }else{
   let name,displayName
   if(d.action==='pick'){
    if(busy||radioPicker)return done(409,'BUSY')
    ;[name]=await radioDialog('background',job.signal)
    if(!name)return done(204)
   }else if(d.action==='current'&&isRadio()&&state.mode==='file'&&state.trackId===d.uid){
    const entry=playlist.find(item=>item.uid===state.trackId&&item.mode==='file')
    name=entry?.path;displayName=entry?.title
   }
   if(!name)return done(400,'INVALID')
   await backdrop.select(localMedia(name,true),job.signal,displayName)
  }
  endBackground()
  broadcast('background',backgroundInfo())
  return done()
 }catch(e){
  if(!res.destroyed)return done(400,e.code==='LIMIT'?'LIMIT':'INVALID')
 }finally{
  res.off('close',cancel)
  bgJob=null
 }
}
const positions=new Map()
try{
 const entries=JSON.parse(fs.readFileSync(historyPath,'utf8'))
 for(const [k,t] of entries.slice(-500))if(/^[a-f0-9]{64}$/.test(k)&&Number.isFinite(t)&&t>0)positions.set(k,t)
}catch{}
const movieId=value=>createHash('sha256').update(value).digest('hex')
let currentMovie=''
function remember(complete=false){
 if(!currentMovie||state.resume)return
 const t=Math.floor(state.t+(state.playing?Math.max(0,Date.now()-state.at)/1000:0))
 const clear=complete||t<3||(state.duration&&t>=state.duration-2)
 if(clear&&!positions.has(currentMovie)||!clear&&positions.get(currentMovie)===t)return
 positions.delete(currentMovie)
 if(!clear)positions.set(currentMovie,t)
 while(positions.size>500)positions.delete(positions.keys().next().value)
 try{
  fs.mkdirSync(path.dirname(historyPath),{recursive:true})
  fs.writeFileSync(historyPath+'.tmp',JSON.stringify([...positions]))
  fs.renameSync(historyPath+'.tmp',historyPath)
 }catch{console.warn('Не удалось сохранить позицию воспроизведения.')}
}
setInterval(()=>remember(),4000).unref()
process.on('exit',()=>remember())

// Smooth the initial burst of range requests and stop reading on disconnect.
// Limit bursts even if FFmpeg or a range stream supplies a very large chunk.
// Carry fractional timing across writes, never try to catch up a blocked socket.
async function* paced(source,bytesPerSecond){
 let due=performance.now()
 for await(const data of source){
  const block=pacingBlock(bytesPerSecond,optimizeRadmin)
  for(let i=0;i<data.length;i+=block){
   const remaining=due-performance.now()
   if(remaining>1)await new Promise(resolve=>setTimeout(resolve,remaining))
   const chunk=data.subarray(i,i+block)
   due=Math.max(due,performance.now()-12)+chunk.length*1000/bytesPerSecond
   yield chunk
  }
 }
}
function notifyRecorder(event,value){
 for(const [r,c] of clients)if(c.admin&&c.id===state.src)send(r,event,value)
}
function watchLive(req,res,id,q){
 const viewer=[...clients.values()].find(c=>c.id===id)
 if(!viewer||state.src===id)return res.writeHead(403).end()
 for(const r of listeners)if(r.viewer===id)r.destroy()
 res.viewer=id;res.gen=++generation
 res.limit=viewerRate(ceilingFor(viewer),Number(q.get('limit')))
 res.writeHead(200,{'Content-Type':'application/octet-stream','X-Accel-Buffering':'no'})
 res.flushHeaders()
 listeners.add(res)
 res.on('close',()=>{listeners.delete(res);notifyRecorder('unrecord',res.gen)})
 notifyRecorder('record',{gen:res.gen,limit:res.limit})
}
function sendLive(q,body){
 const listener=[...listeners].find(r=>r.gen===Number(q.get('gen')))
 if(!listener)return
 if(listener.writableLength>3000000){listener.destroy();return}
 const head=Buffer.alloc(16)
 head.writeDoubleBE(Number(q.get('origin'))||Date.now(),8)
 head.writeUInt32BE(listener.gen,0);head.writeUInt32BE(body.length,4)
 listener.cork();listener.write(head);listener.write(body);listener.uncork()
}
// Probe only directly connected Radmin participants. Ignore ICMP-blocked machines.
setInterval(()=>{
 if(mode!=='radmin')return
 for(const [r,c] of clients){
  const addr=r.socket?.remoteAddress
  if(!/^26\.\d+\.\d+\.\d+$/.test(addr)||c.probing)continue
  c.probing=true
  run('ping.exe',['-4','-n','1','-w','1300',addr],{windowsHide:true,timeout:2400}).then(({stdout})=>/TTL=/i.test(stdout),()=>false).then(ok=>{
   c.probing=false
   if(!clients.has(r)||(!ok&&!c.probes))return
   c.probes=[...(c.probes||[]),ok].slice(-10)
   const missed=c.probes.filter(v=>!v).length
   if(missed&&c.probes.length>=4){
    const value='Потери ICMP · '+missed+' из '+c.probes.length
    send(r,'warning',value)
    for(const [other,viewer] of clients)if(viewer.admin)send(other,'warning',c.name+' · '+value)
   }
  })
 }
},4000).unref()
const filmQueue=[],playlist=[]
let upcoming=filmQueue,radioPicker=null,unmixed=null
const pausedModes=new Map()
const isRadio=()=>upcoming===playlist
const audioTypes={'.mp3':'audio/mpeg','.wav':'audio/wav','.flac':'audio/flac','.m4a':'audio/mp4','.ogg':'audio/ogg','.opus':'audio/ogg','.aac':'audio/aac','.wma':'audio/x-ms-wma','.aif':'audio/aiff','.aiff':'audio/aiff'}
function audioItem(name,label){
 const real=localMedia(name,true)
 return {mode:'file',path:real,title:typeof label==='string'&&label.trim()?label.trim().slice(0,90):path.basename(real),uid:key()}
}
// Crossfade belongs to one pair of consecutive local tracks. Clients receive
// an opaque handle only near the end, never an arbitrary playlist file path.
let fadeEnabled=false,fadeRepeat=false,fadePair=null,fadeTimer
function fadeNext(){
 if(!fadeEnabled||!state.radio||state.mode!=='file'||state.finished||playlist.length<2)return
 const i=playlist.findIndex(t=>t.uid===state.trackId)
 if(i<0)return
 const next=playlist[i+1]||(fadeRepeat&&playlist[0])
 if(next?.mode==='file')return next
}
function fadePacket(){
 return {enabled:fadeEnabled,repeat:fadeRepeat,pair:fadePair?.info||null}
}
function endFade(carry=false){
 clearTimeout(fadeTimer)
 const pair=fadePair
 fadePair=null
 if(!pair)return
 pair.job.abort()
 for(const response of pair.readers){
  if(carry)active.add(response)
  else response.destroy()
 }
}
function planFade(){
 clearTimeout(fadeTimer)
 const item=fadeNext()
 const wait=state.duration-state.t-(state.playing?Math.max(0,Date.now()-state.at)/1000:0)
 if(fadePair&&(fadePair.item!==item||fadePair.rev!==state.rev||wait>11)){
  endFade()
  broadcast('crossfade',fadePacket())
 }
 if(!item||!state.playing||state.duration<6||fadePair||wait<1)return
 if(wait>10){
  fadeTimer=setTimeout(planFade,Math.min(3600000,Math.ceil((wait-10)*1000))).unref()
  return
 }
 const pair=fadePair={item,rev:state.rev,readers:new Set(),job:new AbortController()}
 inspectAudio(item,pair.job.signal).then(data=>{
  // Only a seekable native audio file can be promoted without a second load.
  if(pair!==fadePair||data.convert||data.duration<6)return
  const seconds=Math.min(3,state.duration/3,data.duration/3)
  pair.data=data
  pair.info={id:key(),rev:pair.rev,uid:item.uid,seconds}
  broadcast('crossfade',fadePacket())
 }).catch(()=>{}) // A bad or unsupported track keeps the ordinary next path.
}
function consumeFade(item,d){
 const pair=fadePair
 if(!d.ended||!state.playing||!pair?.info||d.fade!==pair.info.id||pair.rev!==state.rev||
    item!==pair.item||item!==fadeNext())return
 const endAt=state.at+(state.duration-state.t)*1000
 if(Math.abs(Date.now()-endAt)>1200)return
 return {id:pair.info.id,at:endAt-1000*pair.info.seconds,data:pair.data}
}
async function inspectAudio(item,signal){
 const real=localMedia(item.path,true),ext=path.extname(real).toLowerCase()
 const {stdout}=await run(ffprobe,['-v','error',...inputOptions,'-select_streams','a:0','-show_entries','stream=codec_name:format=duration','-of','json',real],{timeout:15000,windowsHide:true,signal})
 signal.throwIfAborted()
 const meta=JSON.parse(stdout),duration=Number(meta.format.duration),codec=meta.streams[0]?.codec_name
 if(!codec||!Number.isFinite(duration)||duration<=0)throw Error()
 const convert=!({'.mp3':['mp3'],'.wav':['pcm_s16le'],'.flac':['flac'],'.m4a':['aac'],'.ogg':['vorbis','opus'],'.opus':['opus']}[ext]||[]).includes(codec)
 return {real,mime:convert?'audio/mpeg':audioTypes[ext],duration,convert}
}
async function playAudio(item,signal,d){
 const carry=consumeFade(item,d)
 const {real,mime,duration,convert}=carry?.data||await inspectAudio(item,signal)
 if(carry&&localMedia(item.path,true)!==real)throw Error()
 change('file',item.title,'',mime,{trackId:item.uid,convert,duration,rate:0,audios:[],subs:[],defaultAudio:0,movieKey:key(),fadeId:carry?.id},true,'',carry)
 file=real
}
function encodeSound(res,from){
 const proc=spawn(ffmpeg,['-nostdin','-v','error',...inputOptions,'-ss',String(from),'-i',file,'-map','0:a:0','-vn','-ac','2','-c:a','libmp3lame','-b:a','256k','-f','mp3','pipe:1'],{windowsHide:true,stdio:['ignore','pipe','inherit']})
 proc.on('error',()=>res.destroy())
 res.once('close',()=>proc.kill())
 res.writeHead(200,{'Content-Type':'audio/mpeg','Accept-Ranges':'none'})
 proc.stdout.pipe(res)
}
async function radioDialog(action,signal){
 const exe=path.join(process.cwd(),'runtime','Picker.exe')
 const {stdout}=await run(exe,[String(process.pid),action],{windowsHide:false,signal})
 signal.throwIfAborted()
 return stdout.split(/\r?\n/).filter(Boolean)
}
function exportList(){
 return {format:'noctra-radio',version:1,tracks:playlist.filter(t=>!t.temporary).map(t=>t.mode==='file'?{file:t.path,title:t.title}:t.mode==='url'?{url:t.src,title:t.title}:{youtube:'https://youtu.be/'+t.src,title:t.title.slice('YouTube · '.length)})}
}
function importList(config){
 if(config?.format!=='noctra-radio'||config.version!==1||!Array.isArray(config.tracks)||!config.tracks.length||config.tracks.length>500)throw Error()
 return config.tracks.map(t=>{
  if(t.file)return audioItem(t.file,t.title)
  if(t.url)return {...audioLink(parseLink({src:t.url,label:t.title})),uid:key()}
  const item=parseLink({src:t.youtube,label:t.title})
  if(item.mode!=='youtube')throw Error()
  return {...item,uid:key()}
 })
}
function nextIndex(d){
 if(d.uid)return upcoming.findIndex(item=>item.uid===d.uid)
 return isRadio()?upcoming.findIndex(item=>item.uid===state.trackId)+1:0
}

function publicQueue(){return upcoming.map(({uid,title,mode,by,temporary})=>({uid,title,mode,by,temporary}))}
function addContribution(music,item){
 const target=music?playlist:filmQueue
 if(target.length>=(music?500:100))throw Object.assign(Error(),{code:'FULL'})
 if(item.mode!=='file'&&target.some(t=>t.mode===item.mode&&t.src===item.src))throw Object.assign(Error(),{code:'DUPLICATE'})
 const entry={...item,uid:key()}
 if(music)addTracks(playlist,[entry],unmixed,music===isRadio()?state.trackId:pausedModes.get(true)?.snapshot.trackId)
 else target.push(entry)
 if(music===isRadio())publishQueue()
}
const requests=submissions({
 root:os.tmpdir(),parseLink,append:addContribution,
 changed(list){for(const [res,c] of clients)if(c.admin)send(res,'requests',list)}
})
process.once('exit',()=>requests.close())
let collecting=false
function collectMedia(){
 if(collecting)return
 collecting=true
 setImmediate(()=>{
  collecting=false
  requests.collect([file,...[...pausedModes.values()].map(item=>item.file),...filmQueue.map(t=>t.path),...playlist.map(t=>t.path)])
 })
}
function offerError(done,error){
 const code=['INVALID','SPACE','BUSY','FORMAT','LIMIT','DISABLED','OFFSET','STALE','FULL','DUPLICATE'].includes(error.code)?error.code:'INVALID'
 return done(code==='DISABLED'?403:code==='BUSY'?429:409,code)
}
function publishQueue(){
 planFade()
 collectMedia()
 if(playlist.length<2)unmixed=null
 broadcast('mix',isRadio()&&!!unmixed)
 broadcast('queue',publicQueue())
}
function parseLink(d){
 if(typeof d.src!=='string'||d.src.length>8192)throw Error()
 const url=new URL(d.src)
 if(url.protocol!=='https:'||url.username||url.password)throw Error()
 if(['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtu.be','www.youtu.be','www.youtube-nocookie.com','youtube-nocookie.com'].includes(url.hostname)){
  const [,type,part]=url.pathname.split('/')
  const src=url.hostname.endsWith('youtu.be')?type:type==='watch'?url.searchParams.get('v'):['shorts','embed','live'].includes(type)?part:''
  if(!/^[a-zA-Z0-9_-]{11}$/.test(src||''))throw Error()
  return {mode:'youtube',src,title:'YouTube · '+(String(d.label||'').trim().slice(0,90)||src)}
 }
 return {mode:'url',src:url.href,title:String(d.label||'').trim().slice(0,90)||url.pathname.split('/').pop().slice(0,90)||url.hostname}
}
async function advance(d){
 if(d.rev!==state.rev||busy)return
 const index=nextIndex(d)
 if(index<0)return
 const item=upcoming[index]
 if(!item){
  if(d.ended){
   remember(true);Object.assign(state,{finished:true,playing:false,t:0,at:Date.now()})
   publishState()
   tellGuests('showEnd',isRadio()?'radio':'movie')
  }
  return
 }
 const job=busy=new AbortController()
 try{
  if(d.ended){remember(true);currentMovie=''}
  if(isRadio()&&item.mode==='url')change('url',item.title,item.src,'',{trackId:item.uid},true)
  else if(isRadio())await playAudio(item,job.signal,d)
  else if(item.mode==='file')await openMovie(item.path,false,true,item.temporary?item.title:'')
  else change(item.mode,item.title,item.src,'',{},true)
  if(!isRadio()&&!job.signal.aborted){upcoming.splice(index,1);publishQueue()}
 }finally{if(busy===job)busy=false}
}

// Short lead for a warm start. Give a new encoder a head start on cold seeks.
// Reports can only select a bounded delay, never hold the whole room open.
// Schedule a single start on the room clock. Replay after a normal pause
// and seeks during playback retain the short synchronization lead.
function startWindow(playing,t,seek){
 const now=Date.now()
 const pending=state.countdown&&state.playing&&state.at>now
 if(!playing)return {at:now,countdown:false,started:!!state.started&&!pending}
 if(pending)return {at:state.at,countdown:true,started:true}
 const countdown=!state.radio&&settings().countdown&&(!state.started||state.finished)
 const lead=countdown?3000:(!state.playing||seek)?startLead(t,seek):0
 return {at:now+lead,countdown,started:true}
}
function startLead(t,seek){
 if(state.mode!=='file'||state.radio)return 0
 const guests=[...clients.values()].filter(c=>c.guest)
 if(!guests.length&&!state.convert)return 0
 const delays=guests.filter(c=>c.sample&&Date.now()-c.sample<8000).map(c=>c.ms)
 const lead=Math.min(300,Math.max(140,...delays.map(ms=>ms/2+85)))
 if(!seek)return lead
 const warm=guests.length&&guests.every(({window:w})=>
  w?.rev===state.rev&&Date.now()-w.at<5000&&w.lo<=t+.04&&w.hi>t+.65)
 return warm?lead:Math.min(950,lead+560)
}
function releaseMedia(){
 resetThumbnails()
 collectMedia()
 for(const item of captions.values())item.kill?.();captions.clear()
 for(const r of listeners)r.end()
 listeners.clear()
 for(const r of active)r.destroy()
 active.clear()
 file=null
}
function switchLibrary(music){
 if(music===isRadio())return
 const snapshot=parkedState(state)
 remember()
 if(snapshot)pausedModes.set(isRadio(),{snapshot,file,currentMovie})
 else pausedModes.delete(isRadio())
 releaseMedia()
 upcoming=music?playlist:filmQueue
 const saved=pausedModes.get(music)
 pausedModes.delete(music)
 file=saved?.file||null
 currentMovie=saved?.currentMovie||''
 if(!music&&saved?.snapshot.mode==='file'){
  const snap=saved.snapshot
  snap.rate=selectedRate(snap.duration,snap.bitrate,snap.convert)
 }
 state={...(saved?.snapshot||{mode:'empty',t:0}),playing:false,reset:true,radio:music,rev:state.rev+1,at:Date.now()}
 publishState()
 publishQueue()
}
function change(mode,title='',src='',mime='',extra={},autoplay=false,identity='',carry){
 remember()
 currentMovie=identity||(mode==='url'&&!isRadio()?movieId(src):'')
 const resume=positions.get(currentMovie)||0
 releaseMedia()
 if(carry)endFade(true)
 state={...extra,resume,radio:isRadio(),mode,title,src,mime,rev:state.rev+1,t:0,at:carry?.at??Date.now()+(autoplay?700:0),playing:autoplay&&!resume}
 if(state.playing&&!state.radio&&['file','url'].includes(mode)){
  state.started=true
  if(settings().countdown){state.countdown=true;state.at=Date.now()+3000}
 }
 publishState()
}
// Use the same byte-range checks for cached audio and original media.
async function sendMedia(req,res,done,filename,mime,cap=0){
 const size=fs.statSync(filename).size,range=req.headers.range
 let a=0,b=size-1
 if(range){
  const m=/^bytes=(\d*)-(\d*)$/.exec(range)
  if(!m||(!m[1]&&!m[2]))return done(416)
  a=m[1]?+m[1]:Math.max(0,size-Number(m[2]))
  if(m[1]&&m[2])b=Math.min(b,+m[2])
  if(a>b||!Number.isSafeInteger(a))return done(416)
  res.setHeader('Content-Range','bytes '+a+'-'+b+'/'+size)
 }
 res.writeHead(range?206:200,{'Content-Type':mime,'Content-Length':b-a+1,'Accept-Ranges':'bytes'})
 if(req.method==='HEAD')return res.end()
 const input=fs.createReadStream(filename,{start:a,end:b,highWaterMark:32768})
 if(cap)return pipeline(input,source=>paced(source,cap),res)
 return pipeline(input,res)
}
async function handler(req,res){
 if(stopping)return res.writeHead(503).end()
 let url
 try{url=new URL(req.url,'http://local')}catch{return res.writeHead(400).end()}
 const q=url.searchParams,p=url.pathname
 const done=(code=200,s='')=>{res.writeHead(code);res.end(s)}
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('X-Frame-Options','DENY')
 res.setHeader('Cross-Origin-Resource-Policy','same-origin')
 if(req.socket.server===server){
  const local='127.0.0.1:'+port
  if(req.headers.host!==local&&req.headers.host!=='localhost:'+port)return done(403)
  if(req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)return done(403)
  if(p!=='/'&&req.headers['sec-fetch-site']==='cross-site')return done(403)
 }
 try{
 if(p==='/tv'&&req.socket.server===server&&req.socket.localAddress==='127.0.0.1'){
  res.setHeader('Content-Type','text/html; charset=utf-8')
  res.setHeader('Referrer-Policy','origin')
  return res.end(fs.readFileSync(new URL('./tv.html',import.meta.url)))
 }
 if(p==='/favicon.ico'){res.setHeader('Content-Type','image/x-icon');return res.end(fs.readFileSync(new URL('./Source/Noctra.ico',import.meta.url)))}
 if(p==='/'){res.setHeader('Content-Security-Policy',policy);res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html)}
 const admin=req.socket.server===server&&req.socket.localAddress==='127.0.0.1'&&req.headers.authorization===host
 if(p==='/progress'&&admin)return done(200,JSON.stringify({approval,progress}))
 if(p==='/invite'&&admin){
  const tab=req.headers['x-noctra-tab']
  if(tab&&/^[a-zA-Z0-9-]{16,80}$/.test(tab)){
   localTabs.add(tab)
   if(localTabs.size>64)localTabs.delete(localTabs.values().next().value)
  }
  return done(200,JSON.stringify({room,ip,mode,protected:gate?.protected,settings:{...settings(),guestAdds:requests.enabled},networks:networks()}))
 }
 const id=q.get('id')
 const guest=req.socket.server!==server
 if(guest){
  if(req.socket.server!==remote||!id||!/^[a-zA-Z0-9-]{1,80}$/.test(id))return done(403)
  if(!gate)return done(403)
  if(p==='/entry'){
   return gate.enter(req,res,id,room,person=>fits(clients.values(),person,settings().limit))
  }
  const session=gate.session(req,id)
  if(!session)return done(403)
  if(p==='/events'){req.viewerName=session.label;req.person=session.person}
  const viewers=[...clients.values()].filter(c=>c.guest)
  const member=viewers.find(c=>c.id===id)
  if(p==='/events'){
   if(member&&member.person!==session.person)return done(403)
   if(!member&&!fits(viewers,session.person,settings().limit))return done(429)
   if([...clients.values()].some(c=>!c.guest&&c.id===id))return done(403)
   gate.renew(id)
  }else{
   if(!member||member.person!==session.person)return done(403)
   if(req.method==='POST'){
    if(!['/chat','/sync','/leave','/rtc','/suggest','/upload'].includes(p))return done(403)
    const now=Date.now()
    const group=p==='/upload'?'writes':'posts'
    member[group]=(member[group]||[]).filter(t=>now-t<2000)
    if(member[group].length>=(group==='writes'?32:10))return done(429,'BUSY')
    member[group].push(now)
   }
   if(['/watch','/video','/background','/subtitles'].includes(p)){
    member.starts=(member.starts||[]).filter(t=>Date.now()-t<10000)
    if(member.starts.length>=16||member.streams.size>=3)return done(429)
    member.starts.push(Date.now())
    member.streams.add(res)
    res.once('close',()=>member.streams.delete(res))
   }
  }
 }else if(!localTabs.has(id)||req.method==='POST'&&!admin)return done(403)
 const current=[...clients].find(([,peer])=>peer.guest===guest&&peer.id===id)
 if(current)current[1].last=Date.now()
 if(p==='/leave'&&req.method==='POST'&&req.headers['x-zal']==='1'){
  current?.[0].destroy();return done()
 }
 if(p==='/updates'&&admin&&req.method==='POST'&&req.headers['x-zal']==='1'){
  try{
   let input=''
   for await(const part of req){input+=part;if(input.length>512)return done(413)}
   const request=JSON.parse(input)
   const result=request.action==='check'?await updates.check():await updates.install(request)
   return done(200,JSON.stringify(result))
  }catch{return done(400,'Не удалось проверить обновление или его подпись. Текущая версия сохранена.')}
 }
 if(p==='/hardware'&&admin&&req.method==='POST'&&req.headers['x-zal']==='1'){
  await identify(ffmpeg);return done(200,JSON.stringify(working()))
 }
 if(p==='/bandwidth')return testRoute(current?.[1],req,res,done)
 if(p==='/retest'&&admin&&req.method==='POST'&&req.headers['x-zal']==='1'){
  if(!viewersNow().length)return done(409)
  let ready=false
  for(const [r,c] of clients)if(c.guest&&(!c.lastTest||Date.now()-c.lastTest>=20000)){
   send(r,'testConnection',true);ready=true
  }
  if(!ready)return done(429)
  return done()
 }
 if(p==='/settings'&&admin&&req.method==='POST'&&req.headers['x-zal']==='1'){
  if(q.get('encoder')&&q.get('encoder')!=='cpu')await identify(ffmpeg)
  if(q.has('uploadMbps')&&(!/^\d{1,4}$/.test(q.get('uploadMbps'))||Number(q.get('uploadMbps'))<2||Number(q.get('uploadMbps'))>1000))return done(400)
  saveSettings(q)
  scheduleSharing(0)
  if(optimizeRadmin)connectionResults()
  if(q.has('guestAdds')){
   requests.setEnabled(q.get('guestAdds')==='true')
   broadcast('guestAdds',requests.enabled)
  }
  report()
  return done()
 }
 if(p==='/fx-login'&&admin&&req.method==='POST'&&req.headers['x-zal']==='1'){
  if(!installed()||mode||connecting||req.headers['x-confirm']!=='login')return done(409)
  connecting=true
  const cancel=new AbortController()
  res.once('close',()=>cancel.abort())
  res.writeHead(200,{'Content-Type':'application/x-ndjson'})
  const emit=data=>{if(!res.destroyed)res.write(JSON.stringify(data)+'\n')}
  emit({waiting:true})
  try{
   await loginFx(cancel.signal,emit)
   emit({success:true})
  }catch(e){emit({error:e.message.startsWith('Вход')||e.message.startsWith('Время')||e.message.startsWith('Не удалось')?e.message:'Ошибка входа в fxTunnel.'})}
  finally{connecting=false;res.end()}
  return
 }
 if(p==='/network'&&admin&&req.method==='POST'&&req.headers['x-zal']==='1'){
  let password=''
  try{password=decodeURIComponent(req.headers['x-pin']||'')}catch{return done(400,'Проверь пароль.')}
  if(password.length>64||password&&!password.trim())return done(400,'Проверь пароль.')
  try{await connectNetwork(q.get('mode'),password);return done(200,ip)}catch(e){
   if(q.get('mode')==='fx'&&installed()){
    if(e.message.startsWith('fxTunnel просит'))res.setHeader('X-Fx-Login','ask')
    else if(e.message.startsWith('fxTunnel не создал'))res.setHeader('X-Fx-Login','offer')
   }
   return done(409,e.message)
  }
 }
 if(p==='/events'){
  if(current){
   clients.delete(current[0])
   current[0].destroy()
  }
  req.socket.setNoDelay(true);res.setHeader('Content-Encoding','identity')
  res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no'})
  const c={guest,person:req.person,last:Date.now(),streams:new Set(),id,name:((guest?req.viewerName:q.get('name'))||'Гость').slice(0,24),admin:false}
  clients.set(res,c)
  if(guest){scheduleSharing();connectionResults()}
  const owner=gate
  res.on('close',()=>{
   c.parts?.pipe.destroy()
   const removed=clients.delete(res)
   if(removed&&guest){owner.release(id);scheduleSharing(3500);connectionResults()}
   if(guest&&c.offer){
    for(const [r,user] of clients)if(user.admin)send(r,'rtc',{type:'bye',peer:id,tag:c.offer.tag})
   }
   for(const stream of c.streams)stream.destroy()
   roster()
   if(c.admin&&state.mode==='live'&&state.src===id){
    const rev=state.rev
    setTimeout(()=>{if(state.rev===rev&&![...clients.values()].some(x=>x.admin&&x.id===id))change('empty')},8000)
   }
  })
  send(res,'guestAdds',requests.enabled)
  if(mode==='radmin')send(res,'radminMode',{enabled:optimizeRadmin,joined:true})
  send(res,'state',{...state,outputRate,background:backgroundInfo(),serverNow:Date.now()});send(res,'mix',isRadio()&&!!unmixed);send(res,'queue',publicQueue());send(res,'history',chat);send(res,'crossfade',fadePacket());roster();return
 }
 if(p==='/time'){
  if(current&&guest){
   const peer=current[1]
   if(q.has('sample')){
    if(!acceptSample(peer,q))return done(400)
    return done(200,String(suggestedRate(peer.mbps)))
   }
   const choice=q.has('quality')?Number(q.get('quality'))||0:peer.choice||0
   if((!choice||adaptiveRates.includes(choice))&&choice!==(peer.choice||0)){
    peer.choice=choice
    if(settings().saver)scheduleSharing()
   }
  }
  if(current&&q.has('rtt')){
   const c=current[1],ms=Number(q.get('rtt'))
   if(Number.isInteger(ms)&&ms>=0&&ms<=30000&&(!c.sample||Date.now()-c.sample>900)){
    c.jitter=Math.abs((c.ms??ms)-ms);c.ms=ms;c.sample=Date.now()
    c.missed=q.get('missed')==='1'
   }
  }
  if(guest&&state.mode==='file'&&Number(q.get('rev'))===state.rev){
   const c=[...clients.values()].find(c=>c.guest&&c.id===id)
   if(c)c.window={rev:state.rev,at:Date.now(),lo:Number(q.get('lo')),hi:Number(q.get('hi'))}
  }
  return done(200,String(Date.now()))
 }
 if(p==='/thumbnail')return req.method==='GET'?await sendThumbnail(q,current,res,done):done(405)
 if(p==='/subtitles'&&file&&q.get('movie')===state.movieKey){
  const n=Number(q.get('track'))
  if(!state.subs.some(t=>t.index===n))return done(404)
  if(!captions.has(n)){
   if(captions.size>=4){
    const cached=[...captions].find(([,item])=>!item.kill)
    if(!cached)return done(429,'Субтитры загружаются. Повтори через несколько секунд.')
    captions.delete(cached[0])
   }
   const job=run(ffmpeg,['-nostdin','-v','error',...inputOptions,'-i',file,'-map','0:s:'+n,'-f','webvtt','pipe:1'],{windowsHide:true,maxBuffer:16000000,timeout:180000})
   const item={job,kill:()=>job.child.kill()}
   captions.set(n,item)
   job.then(()=>{item.kill=null},()=>{if(captions.get(n)===item)captions.delete(n)})
  }
  try{
   const {stdout}=await captions.get(n).job
   if(q.get('movie')!==state.movieKey)return done(409)
   res.setHeader('Content-Type','text/vtt; charset=utf-8');return done(200,stdout)
  }catch{return done(422)}
 }
 const relay=q.get('relay')
 if(relay){
  if(!admin||!['/watch','/video'].includes(p))return done(403)
  const peer=[...clients.values()].find(c=>c.id===relay&&c.guest)
  if(!peer?.offer||peer.offer.tag!==q.get('tag')||peer.offer.rev!==state.rev||
    peer.offer.sender!==id||peer.streams.size>=3)return done(403)
  peer.streams.add(res)
  res.once('close',()=>peer.streams.delete(res))
 }
 if(p==='/part'){
  const job=current?.[1].parts
  if(!guest||mode!=='fx'||!job||job.rev!==state.rev||job.key!==q.get('part')||String(job.next)!==q.get('seq'))return done(409)
  return await sendPart(job,res,done)
 }
 if(p==='/background'&&(req.method==='GET'||req.method==='HEAD')){
  const track=backdrop.current
  if(!current||!roomIdle()||!track||track.id!==q.get('track'))return done(404)
  backgroundReaders.add(res)
  res.once('close',()=>backgroundReaders.delete(res))
  return await sendMedia(req,res,done,track.path,'audio/mpeg',guest?80000:0)
 }
 if(p==='/video'&&q.has('fade')){
  if(!current||!state.radio||state.mode!=='file')return done(404)
  const id=q.get('fade'),rev=Number(q.get('rev'))
  const pending=fadePair?.info&&id===fadePair.info.id&&rev===state.rev&&fadePair.rev===rev
  const promoted=!!id&&id===state.fadeId&&rev+1===state.rev
  if(!pending&&!promoted)return done(404)
  const readers=pending?fadePair.readers:active
  readers.add(res)
  res.once('close',()=>{readers.delete(res);active.delete(res)})
  const src=pending?fadePair.data:{real:file,mime:state.mime}
  if(localMedia(src.real,true)!==src.real)return done(404)
  return await sendMedia(req,res,done,src.real,src.mime)
 }
 if(p==='/video'&&file&&Number(q.get('rev'))===state.rev){
  active.add(res);res.once('close',()=>active.delete(res))
  const remoteClient=guest||!!relay
  const limit=Number(q.get('limit'))
  const recipient=relay?[...clients.values()].find(c=>c.id===relay&&c.guest):current?.[1]
  const rate=remoteClient&&!state.radio&&state.duration>0?viewerRate(ceilingFor(recipient),limit):0
  const track=Number(q.get('audio')??state.defaultAudio)
  if(!Number.isInteger(track)||track<0||track>=Math.max(1,state.audios.length))return done(400)
  if(guest&&mode==='fx'&&rate&&q.has('part')&&!state.radio&&req.method==='GET'){
   const from=Number(q.get('from')),key=q.get('part')
   if(!/^[a-f0-9]{24}$/.test(key)||!Number.isFinite(from)||from<0||from>=state.duration)return done(400)
   const job=openParts(current[1],key,from,rate,track)
   return await sendPart(job,res,done)
  }
  if(state.convert||rate||track!==state.defaultAudio)return encode(req,res,Number(q.get('from')||0),rate,track)
  const cap=remoteClient&&!state.radio&&state.bitrate>0?Math.max(1.2,state.bitrate*1.24)*125000:0
  return await sendMedia(req,res,done,file,state.mime,cap)
 }
 if(p==='/watch'&&state.mode==='live')return watchLive(req,res,relay||id,q)
 if(req.method!=='POST'||req.headers['x-zal']!=='1')return done(403)
 if(p==='/upload'){
  const c=current?.[1]
  if(!guest||!c||!requests.enabled||req.headers['content-type']!=='application/octet-stream')return done(403)
  const size=Number(req.headers['content-length'])
  if((req.headers['content-length']!==undefined&&(!Number.isSafeInteger(size)||size<=0||size>1048576))||!/^\d+$/.test(q.get('offset')||''))return done(413,'INVALID')
  try{return done(200,JSON.stringify(await requests.write(c,q.get('offer'),Number(q.get('offset')),req)))}
  catch(e){if(!req.complete)req.resume();return offerError(done,e)}
 }
 const maxBody=guest?(p==='/rtc'?24576:8192):p==='/chunk'?16000000:p==='/playlist'?2100000:65536
 if(Number(req.headers['content-length'])>maxBody)return done(413)
 let chunks=[],length=0
 for await(const buf of req){length+=buf.length;if(length>maxBody)return done(413);chunks.push(buf)}
 const body=chunks.length===1?chunks[0]:Buffer.concat(chunks,length)
 if(p==='/chunk'&&admin){
  if(state.mode==='live'&&state.src===id)sendLive(q,body)
  return done()
 }
 const d=JSON.parse(body.toString()), c=[...clients.values()].find(x=>x.id===id&&x.guest===guest)
 if(!d||typeof d!=='object'||Array.isArray(d))return done(400)
 if(!c)return done(409,'Нет соединения')
 if(p==='/suggest'&&guest){
  if(current?.[1]!==c)return done(403)
  try{return done(200,JSON.stringify(requests.submit(c,d)))}
  catch(e){return offerError(done,e)}
 }
 if(p==='/review'&&admin){
  try{await requests.review(d);return done()}
  catch(e){return offerError(done,e)}
 }
 if(p==='/rtc'){
  if(!['live','file'].includes(state.mode)||state.radio||state.rev!==d.rev||
   !/^[a-f0-9]{32}$/.test(d.tag)||typeof d.sdp!=='string'||d.sdp.length>20000)return done(400)
  if(guest&&d.type==='offer'){
   const sender=[...clients].find(([,x])=>x.admin&&(state.mode!=='live'||state.src===x.id))
   if(!sender||state.mode==='file'&&!state.rate)return done(409)
   c.offer={tag:d.tag,sender:sender[1].id,rev:d.rev}
   send(sender[0],'rtc',{type:'offer',tag:d.tag,peer:id,rev:d.rev,sdp:d.sdp,
    audio:Number(d.audio)||0,from:Number(d.from)||0,limit:Number(d.limit)||0})
  }else if(admin&&['answer','decline'].includes(d.type)){
   const viewer=[...clients].find(([,x])=>x.guest&&x.id===d.peer&&x.offer?.sender===id&&x.offer.tag===d.tag)
   if(!viewer)return done(409)
   send(viewer[0],'rtc',{type:d.type,tag:d.tag,rev:d.rev,sdp:d.sdp})
  }else return done(403)
  return done()
 }
 if(p==='/chat'){
  const msg={mid:typeof d.mid==='string'?d.mid.slice(0,120):null,name:c.name,text:String(d.text).trim().slice(0,500)}
  if(msg.text){chat.push(msg);if(chat.length>80)chat.shift();broadcast('chat',msg)}
 }else if(p==='/sync'&&['file','url'].includes(state.mode)&&d.rev===state.rev&&Number.isFinite(d.t)){
  const t=Math.min(state.duration||864000,Math.max(0,d.t))
  const window=startWindow(!!d.playing,t,d.seek)
  // Resume just before the next idle check must also get a complete grace period.
  if(mode==='fx'&&d.playing&&!state.playing)for(const peer of clients.values())peer.parts?.touch()
  Object.assign(state,{resume:0,finished:false,playing:!!d.playing,t,...window})
  publishState();remember()
 }else if(!admin)return done(403)
 else if(p==='/optimize-radmin'){
  if(mode!=='radmin'||!c.admin)return done(403)
  if(typeof d.enabled!=='boolean')return done(400)
  if(d.enabled!==optimizeRadmin){
   optimizeRadmin=d.enabled
   broadcast('radminMode',{enabled:optimizeRadmin})
   scheduleSharing(0)
   connectionResults()
  }
  return done()
 }
 else if(p==='/crossfade'){
  if(typeof d.enabled!=='boolean'||typeof d.repeat!=='boolean')return done(400)
  fadeEnabled=d.enabled;fadeRepeat=d.repeat
  planFade()
  broadcast('crossfade',fadePacket())
 }
 else if(p==='/background')return await setBackground(d,res,done)
 else if(p==='/radio'){
  if(busy||radioPicker)return done(409,'Сначала закрой окно выбора.')
  if(typeof d.enabled!=='boolean')return done(400)
  switchLibrary(d.enabled)
  await site({action:'close'})
 }
 else if(p==='/shuffle'&&isRadio()){
  if(busy||radioPicker||playlist.length<2||d.rev!==state.rev)return done(409,'Обнови плейлист и повтори.')
  if(unmixed){restoreOrder(playlist,unmixed);unmixed=null}
  else unmixed=mixOrder(playlist,state.trackId)
  publishQueue()
 }
 else if(p==='/playlist'&&isRadio()){
  if(busy||radioPicker)return done(409,'Уже открыто окно выбора.')
  const job=radioPicker=new AbortController()
  try{
   if(d.action==='save'&&playlist.length){
    if(playlist.every(t=>t.temporary))return done(400,'Временные файлы гостей не сохраняются в JSON.')
    const [dest]=await radioDialog('save',job.signal)
    if(!dest)return done()
    if(!/\.json$/i.test(dest))return done(400,'Выбери файл .json')
    fs.writeFileSync(dest,JSON.stringify(exportList(),null,2),'utf8')
    return done(200,'Плейлист сохранён.')
   }
   if(d.action==='import'){
    const tracks=importList(d.config)
    requests.reset(true)
    unmixed=null;playlist.splice(0,playlist.length,...tracks)
    change('empty','','','',{reset:true});publishQueue()
    return done(200,'Загружено треков · '+tracks.length)
   }
   if(d.action==='path'){
    if(playlist.length>=500)return done(400,'Максимум 500 треков.')
    let track
    try{track=audioItem(d.config.path,d.config.label)}catch{return done(400,'Укажи путь к аудиофайлу на этом ПК.')}
    addTracks(playlist,[track],unmixed,state.trackId);publishQueue()
    return done(200,'Трек добавлен.')
   }
   if(d.action==='add'){
    const names=await radioDialog('audio',job.signal)
    if(playlist.length+names.length>500)return done(400,'Максимум 500 треков.')
    if(!names.length)return done(204)
    addTracks(playlist,names.map(name=>audioItem(name)),unmixed,state.trackId);publishQueue()
    return done(200,'Добавлено треков · '+names.length)
   }
   return done(400,'Сначала добавь треки.')
  }catch{return done(400,'Проверь формат плейлиста и доступность файлов на ПК.')}
  finally{if(radioPicker===job)radioPicker=null}
 }

 else if(p==='/reset'){
  radioPicker?.abort();radioPicker=null; if(busy)busy.abort()
  busy=false
  if(isRadio())unmixed=null
  requests.reset(isRadio())
  upcoming.length=0
  publishQueue()
  change('empty','','','',{reset:true})
  await site({action:'close'})
 }
 else if(p==='/rate'&&!isRadio()&&['file','empty'].includes(state.mode)&&(d.rev===undefined||d.rev===state.rev)&&(d.rate===null||menuRates.includes(d.rate))){
  outputRate=d.rate
  if(state.mode==='file'){
   const nextRate=selectedRate(state.duration,state.bitrate,state.convert)
   if(nextRate!==state.rate){
    for(const r of active)r.destroy()
    delete state.reset;state.rate=nextRate;state.rev++
   }
  }
  publishState()
 }
 else if(p==='/site'){
  try{return done(200,JSON.stringify(await site(d)))}catch(e){return done(400,e.message.slice(0,200))}
 }
 else if(p==='/open'&&!isRadio()){
  if(busy)return done(409,'Окно выбора уже открыто')
  const job=busy=new AbortController()
  try{
   const name=d.compat?file:d.path||await choose(job.signal)
   if(name&&!job.signal.aborted)await openMovie(name,!!d.compat,false,d.compat?state.title:'')
  }catch{return done(400,'Не удалось открыть видео. Проверь путь, доступ к файлу и установку FFmpeg.')}
  finally{if(busy===job)busy=false}
 }
 else if(p==='/hello'){c.admin=true;connectionResults();send(current[0],'requests',requests.list());roster();if(state.mode==='live'&&state.src===id)for(const r of listeners)notifyRecorder('record',{gen:r.gen,limit:r.limit})}
 else if(busy)return done(409,'Дождись открытия файла.')
 else if(p==='/clear'){
  const ended=state.mode!=='empty'
  change('empty')
  if(ended)tellGuests('showEnd',isRadio()?'radio':'stop')
 }
 else if(p==='/enqueue'){
  if(upcoming.length>=(isRadio()?500:100))return done(400,'Очередь заполнена.')
  if(isRadio()&&d.file)return done(400)
  if(busy)return done(409,'Дождись открытия файла.')
  const job=busy=new AbortController()
  try{
   let item
   if(d.file){
    const name=await choose(job.signal)
    if(!name||job.signal.aborted)return done()
    item={mode:'file',path:name,title:path.basename(name)}
   }else item=parseLink(d)
   if(isRadio()){
    try{audioLink(item)}catch{return done(400,'Вставь ссылку на YouTube или прямую HTTPS-ссылку на аудиофайл.')}
    addTracks(playlist,[{...item,uid:key()}],unmixed,state.trackId)
   }else upcoming.push({...item,uid:key()})
   publishQueue()
  }catch{return done(400,'Проверь ссылку на ролик или выбранный файл.')}
  finally{if(busy===job)busy=false}
 }
 else if(p==='/editQueue'){
  if(busy)return done(409,'Дождись открытия файла.')
  const i=upcoming.findIndex(x=>x.uid===d.uid)
  if(i<0)return done(409)
  if(isRadio()&&unmixed&&d.action!=='remove')return done(409,'Выключи перемешивание для ручной сортировки.')
  if(isRadio()&&unmixed&&d.action==='remove')unmixed=unmixed.filter(uid=>uid!==d.uid)
  if(d.action==='remove'){if(isRadio()&&upcoming[i].uid===state.trackId)change('empty');upcoming.splice(i,1)}
  else if(d.action==='up'&&i>0)upcoming.splice(i-1,0,...upcoming.splice(i,1))
  else if(d.action==='down'&&i+1<upcoming.length)upcoming.splice(i+1,0,...upcoming.splice(i,1))
  publishQueue()
 }
 else if(p==='/next'){
  if(busy)return done(409,'Дождись открытия файла.')
  if(d.rev!==state.rev)return done(409,'Видео уже сменилось.')
  const item=upcoming[nextIndex(d)]
  if(item?.mode==='youtube')return done(200,JSON.stringify(item))
  try{await advance(d)}catch{return done(400,'Не удалось открыть файл из очереди. Удали его или выбери другой.')}
 }
 else if(p==='/url'&&!isRadio()){
  try{const item=parseLink(d);if(item.mode==='youtube')return done(200,JSON.stringify(item));change(item.mode,item.title,item.src)}
  catch{return done(400,'Вставь HTTPS-ссылку на конкретное видео.')}
 }

 else if(p==='/liveRate'&&state.mode==='live'&&state.src===id&&state.rev===d.rev&&menuRates.includes(d.liveRate)){
  outputRate=d.auto&&d.liveRate===8?null:d.liveRate
  if(state.liveRate!==d.liveRate){
   state.liveRate=d.liveRate;state.rev++
   for(const r of listeners)r.end()
   listeners.clear()
  }
  publishState()
 }
 else if(p==='/live'||p==='/tvSwitch'){
  const switching=p==='/tvSwitch'
  if(switching&&(state.mode!=='live'||state.src!==id||d.rev!==state.rev||!state.tv))return done(409,'Эфир завершён.')
  const index=d.uid?upcoming.findIndex(item=>item.uid===d.uid&&item.mode==='youtube'&&item.src===d.video):-1
  if(d.uid&&index<0)return done(409,'Ролик уже удалён из очереди.')
  if(isRadio()&&index<0)return done(409,'Выбери ролик из плейлиста.')
  const trackId=upcoming[index]?.uid
  const title=d.video?(upcoming[index]?.title||'YouTube · Эфир'):'Показ вкладки'
  if(switching){state.trackId=trackId;state.title=title;publishState()}
  else{change('live',title,id,d.mime,{tv:!!d.video,trackId,liveRate:menuRates.includes(d.liveRate)?d.liveRate:8})}
  if(!isRadio()&&index>=0){upcoming.splice(index,1);publishQueue()}
 }
 else return done(400)
 done()
 }catch(e){if(!res.headersSent)done(400);else res.destroy()}
}
function closeTunnel(){if(funnel?.stop)funnel.stop();else funnel?.kill()}
process.on('exit',closeTunnel)
const server=http.createServer(handler)
server.requestTimeout=30000
const port=Number(process.env.PORT||8787)

let opening=false
async function showWindow(choice='auto'){
 if(!['auto','chrome','msedge','firefox','nativefirefox'].includes(choice))return
 if(opening)return
 opening=true
 const lang=process.env.NOCTRA_LANG
 const link='http://127.0.0.1:'+port+'/#host='+host+(['ru','en'].includes(lang)?'&lang='+lang:'')
 try{await launch(link,choice);console.log('!opened')}catch{console.log('!browser')}
 finally{opening=false}
}
let lastReport='',stopping=false
function report(){
 if(process.env.ZAL_GUI!=='1'||stopping)return
 const policy=mode==='fx'&&!settings().fx?' ask':''
 const status='!state '+(mode||(connecting?'waiting':'ready'))+' '+participants(clients.values()).length+policy
 if(lastReport!==status){console.log(status);lastReport=status}
}
function stop(){
 if(stopping)return
 stopping=true
 resetThumbnails()
 endFade()
 bgJob?.abort();endBackground()
 const viewers=[...clients].filter(([,c])=>c.guest)
 // Deliver the final event before the tunnel goes down. A network failure alone is not a goodbye.
 tellGuests('sessionEnd',isRadio()?'radio':'cinema')
 for(const [r] of viewers)r.end()
 for(const item of captions.values())item.kill?.()
 for(const r of active)r.destroy()
 for(const r of listeners)r.end()
 const finish=()=>process.exit(0)
 if(viewers.length)setTimeout(finish,850)
 else finish()
}
server.listen(port,'127.0.0.1',()=>{
 if(settings().encoder&&settings().encoder!=='cpu')identify(ffmpeg)
 if(process.env.ZAL_GUI==='1'){
  process.stdin.setEncoding('utf8')
  let buf=''
  process.stdin.on('data',data=>{buf+=data;const lines=buf.split('\n');buf=lines.pop();for(const line of lines){if(line.trim()==='stop')stop();if(line.trim().startsWith('open '))showWindow(line.trim().split(' ')[1])}})
  process.stdin.on('end',stop)
  report();setInterval(report,700).unref()
 }else console.log('Ведущий  http://127.0.0.1:'+port+'/#host='+host)
 if(process.env.OPEN_ZAL==='1')showWindow()
})
server.on('error',e=>{console.log(e.code==='EADDRINUSE'?'!occupied':'!error');process.exitCode=1})
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,stop)
