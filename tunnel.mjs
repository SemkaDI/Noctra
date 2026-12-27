// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import {fileURLToPath} from 'node:url'
import {spawn,fork} from 'node:child_process'
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import http from 'node:http'

export const fxPath=process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA,'fxTunnel','fxtunnel.exe')
export const installed=()=>!!fxPath&&fs.existsSync(fxPath)
export function guestServer(handler){
 const server=http.createServer({headersTimeout:10000,requestTimeout:15000},handler)
 server.maxConnections=100
 return server
}
export function admit(mode='fx',password=''){
 const salt=randomBytes(16)
 const digest=value=>createHash('sha256').update(salt).update(value).digest()
 const pin=password?digest(password):null
 const secure=mode!=='radmin'
 const prefix=secure?'__Host-noctra-':'noctra-'
 const sessions=new Map()
 let attempts=[]
 function enter(req,res,id,room,fits=()=>true){
  const now=Date.now()
  attempts=attempts.filter(t=>now-t<60000)
  if(req.headers['x-room']!==room)return res.writeHead(403).end()
  if(attempts.length>=8)return res.writeHead(429).end()
  if(pin){
   let value=''
   try{value=decodeURIComponent(req.headers['x-pin']||'')}catch{}
   if(!timingSafeEqual(pin,digest(value))){attempts.push(now);return res.writeHead(401).end()}
  }
  for(const [k,s] of sessions){
   if(s.until<=now)sessions.delete(k)
   else if(s.id===id)return res.writeHead(409).end()
  }
  // No roster identifier can be used as a credential. The proof never enters URLs or events.
  const proof=req.headers['x-noctra-profile']
  const person=createHash('sha256').update(room).update(/^[a-f0-9]{64}$/.test(proof)?proof:randomBytes(32)).digest('hex')
  if(!fits(person))return res.writeHead(503).end()
  if(sessions.size>=64)return res.writeHead(429).end()
  let label
  try{label=decodeURIComponent(req.headers['x-noctra-name']||'').trim().slice(0,24)}catch{return res.writeHead(400).end()}
  const token=randomBytes(32).toString('hex')
  sessions.set(token,{id,person,label,until:now+120000,expires:now+12*3600000})
  res.setHeader('Set-Cookie',prefix+id+'='+token+'; Path=/; '+(secure?'Secure; ':'')+'HttpOnly; SameSite=Strict; Max-Age=43200')
  res.writeHead(204).end()
 }
 function session(req,id){
  const name=prefix+id+'='
  const cookie=req.headers.cookie?.split(/;\s*/).find(x=>x.startsWith(name))
  const s=cookie&&sessions.get(cookie.slice(name.length))
  return s&&s.id===id&&s.until>Date.now()?s:null
 }
 function release(id){
  // Leave some time for EventSource to reconnect after a temporary outage.
  for(const s of sessions.values())if(s.id===id)s.until=Math.min(s.until,Date.now()+120000)
 }
 function renew(id){
  for(const s of sessions.values())if(s.id===id)s.until=s.expires
 }
 return {protected:!!pin,enter,session,valid:(req,id)=>!!session(req,id),release,renew}
}
// Keep ownership of the foreground CLI even if the host process crashes.
const file=fileURLToPath(import.meta.url)
if(process.argv[1]===file&&process.argv[2]==='worker'&&process.send){
 const cli=spawn(fxPath,process.argv.slice(3),{windowsHide:true,cwd:path.dirname(fxPath),stdio:['pipe','pipe','pipe']})
 const stop=()=>{if(cli.exitCode===null&&!cli.killed)cli.kill()}
 process.once('disconnect',stop)
 process.once('exit',stop)
 cli.on('error',()=>process.exit(1))
 cli.stdin.on('error',()=>{})
 cli.stdin.end(process.argv[3]==='login'?'2\n':'')
 cli.on('close',code=>{process.exitCode=code===0?0:1;if(process.connected)process.disconnect()})
 for(const pipe of [cli.stdout,cli.stderr])pipe.on('data',chunk=>{
  if(process.connected)process.send(chunk.toString(),err=>{if(err)stop()})
 })
}
function launchFx(args){
 const worker=fork(file,['worker',...args],{silent:true,windowsHide:true,execArgv:[]})
 let popup
 worker.showCode=code=>{
  if(process.platform!=='win32'||args[0]!=='login'||popup)return
  // Only the short-lived user code goes to the window, never argv or the saved token.
  try{
   popup=spawn(path.join(path.dirname(file),'runtime','FxCode.exe'),[],{stdio:['pipe','ignore','ignore']})
   popup.on('error',()=>{})
   popup.stdin.on('error',()=>{})
   popup.stdin.write(code+'\n')
  }catch{} // The host dialog still shows the code.
 }
 worker.stop=()=>{
  popup?.stdin?.end()
  if(worker.connected)worker.disconnect()
 }
 return worker
}
export function fxFailure(log){
 if(/unknown (flag|command)|flag provided but not defined/i.test(log))return 'Обнови fxTunnel по ссылке установки и повтори вход.'
 if(/too many tunnels|quota|limit exceeded|tunnel limit|maximum number|rate limit/i.test(log))return 'Достигнут лимит fxTunnel. Закрой лишние туннели или повтори позже.'
 if(/no such host|timed? ?out|connection refused|network is unreachable|tls handshake|certificate|dial tcp/i.test(log))return 'Сервис fxTunnel недоступен. Проверь соединение и повтори попытку.'
 if(/unauthenticated|not logged in|unauthorized|authentication (?:failed|required)|invalid (?:api )?token|token (?:expired|required|is invalid)|\b401\b|fxtunnel login/i.test(log))return 'fxTunnel просит войти в аккаунт.'
 return 'fxTunnel не создал ссылку. Проверь подключение или войди заново.'
}
export function deviceInfo(log){
 const text=log.replace(/\x1b\[[0-9;]*m/g,'')
 const url=text.match(/(?:browser:|verification url:)\s*(https:\/\/[^\s]+)\s/i)?.[1]
 const code=text.match(/(?:enter (?:the |this )?code|user code):\s*([A-Z0-9-]{4,24})\s/i)?.[1]
 if(!url||!code||!/^https:\/\/fxtun\.(?:ru|dev)\/[^\s\\]*$/i.test(url))return
 return {url,code}
}
export function loginFx(signal,notify,launch=launchFx,timeout=300000){
 return new Promise((resolve,reject)=>{
  const child=launch(['login'])
  let log='',sent=false,ended=false
  const stop=()=>finish('Вход отменён.')
  const timer=setTimeout(()=>finish('Время входа истекло. Попробуй ещё раз.'),timeout)
  function finish(msg){
   if(ended)return
   ended=true
   clearTimeout(timer)
   signal.removeEventListener('abort',stop)
   child.stop()
   if(msg)reject(Error(msg))
   else resolve()
  }
  child.on('message',part=>{
   log=(log+part).slice(-4096)
   const info=deviceInfo(log)
   if(!ended&&!sent&&info){sent=true;child.showCode?.(info.code);notify(info)}
  })
  child.once('error',()=>finish('Не удалось открыть fxTunnel.'))
  child.once('exit',code=>finish(code===0?'':/denied|expired|cancel/i.test(log)?'Вход не подтверждён.':/no such host|dial tcp|timeout/i.test(log)?'Не удалось связаться с fxTunnel. Проверь интернет.':'Вход не завершён. Повтори попытку или обнови fxTunnel.'))
  signal.addEventListener('abort',stop,{once:true})
  if(signal.aborted)stop()
 })
}
export async function startFx(handler,offline,launch=launchFx){
 const guest=guestServer(handler)
 await new Promise((ok,fail)=>{guest.once('error',fail);guest.listen(0,'127.0.0.1',ok)})
 const domain='noctra-'+randomBytes(10).toString('hex')
 const address='https://'+domain+'.fxtun.ru'
 let child
 return new Promise((resolve,reject)=>{
  let ready=false,ended=false,log=''
  const timer=setTimeout(()=>end('Нет ответа fxTunnel. Проверь интернет и повтори попытку.'),30000)
  function end(msg){
   if(ended)return
   ended=true
   clearTimeout(timer)
   guest.close();guest.closeAllConnections()
   child?.stop()
   if(ready)offline(child)
   else reject(Error(msg))
  }
  function output(data){
   log=(log+data.toString()).replace(/\x1b\[[0-9;]*m/g,'').slice(-4096)
   if(ended||ready||!log.split(/\s+/).includes(address))return
   ready=true;clearTimeout(timer)
   resolve({child,guest,address})
  }
  try{
   child=launch(['http',String(guest.address().port),'--domain',domain,'--no-inspect','--max-lifetime','12h','--server','tunnel.fxtun.ru:443'])
   child.once('error',()=>end('Не удалось запустить fxTunnel CLI.'))
   child.once('exit',()=>end(fxFailure(log)))
   child.on('message',output)
  }catch{end('Не удалось запустить fxTunnel CLI.')}
 })
}
