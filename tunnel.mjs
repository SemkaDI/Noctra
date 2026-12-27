// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import {fileURLToPath} from 'node:url'
import {spawn,fork} from 'node:child_process'
import {randomBytes,randomInt,createHash} from 'node:crypto'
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
export function admit(mode='fx'){
 const pin=mode==='fx'?String(randomInt(10000000,100000000)):undefined
 const secure=mode!=='radmin'
 const prefix=secure?'__Host-noctra-':'noctra-'
 const sessions=new Map()
 let attempts=[]
 function enter(req,res,id,room,fits=()=>true){
  const now=Date.now()
  attempts=attempts.filter(t=>now-t<60000)
  if(req.headers['x-room']!==room)return res.writeHead(403).end()
  if(attempts.length>=8)return res.writeHead(429).end()
  if(pin&&req.headers['x-pin']!==pin){attempts.push(now);return res.writeHead(403).end()}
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
 return {pin,enter,session,valid:(req,id)=>!!session(req,id),release,renew}
}
// Keep ownership of the foreground CLI even if the host process crashes.
const file=fileURLToPath(import.meta.url)
if(process.argv[1]===file&&process.argv[2]==='worker'&&process.send){
 const cli=spawn(fxPath,process.argv.slice(3),{windowsHide:true,cwd:path.dirname(fxPath),stdio:['ignore','pipe','pipe']})
 const stop=()=>{if(cli.exitCode===null&&!cli.killed)cli.kill()}
 process.once('disconnect',stop)
 process.once('exit',stop)
 cli.on('error',()=>process.exit(1))
 cli.on('exit',()=>process.exit(0))
 for(const pipe of [cli.stdout,cli.stderr])pipe.on('data',chunk=>{
  if(process.connected)process.send(chunk.toString(),err=>{if(err)stop()})
 })
}
function launchFx(args){
 const worker=fork(file,['worker',...args],{silent:true,windowsHide:true,execArgv:[]})
 worker.stop=()=>{if(worker.connected)worker.disconnect()}
 return worker
}
export async function startFx(handler,offline,launch=launchFx){
 const guest=guestServer(handler)
 await new Promise((ok,fail)=>{guest.once('error',fail);guest.listen(0,'127.0.0.1',ok)})
 const domain='noctra-'+randomBytes(10).toString('hex')
 const address='https://'+domain+'.fxtun.ru'
 let child
 return new Promise((resolve,reject)=>{
  let ready=false,ended=false,log=''
  const timer=setTimeout(()=>end('Нет ответа fxTunnel. Проверь подключение и вход через fxtunnel login.'),30000)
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
   child.once('exit',()=>end('fxTunnel остановлен. Проверь версию CLI и выполни fxtunnel login.'))
   child.on('message',output)
  }catch{end('Не удалось запустить fxTunnel CLI.')}
 })
}
