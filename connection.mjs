// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
const run=promisify(execFile)
const file=fileURLToPath(import.meta.url)
const dir=path.join(process.env.ProgramFiles||'C:\\Program Files','Tailscale')
const cli=path.join(dir,'tailscale.exe')
const tray=path.join(dir,'tailscale-ipn.exe')
const options={windowsHide:true,timeout:12000}
const ps=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
const trayCommand='$session=(Get-Process -Id $PID).SessionId; $app=Get-Process -Name tailscale-ipn -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session -and $_.Path -eq (Join-Path $env:ProgramFiles "Tailscale\\tailscale-ipn.exe") }; '
const shell=command=>run(ps,['-NoProfile','-NonInteractive','-Command',trayCommand+command],options)
import fs from 'node:fs'
import os from 'node:os'
const prefs=path.join(process.env.NOCTRA_DATA||path.join(process.env.LOCALAPPDATA||os.homedir(),'Noctra'),'network.json')
const defaults={saver:false,uploadMbps:16,countdown:true}
const validUpload=n=>Number.isInteger(n)&&n>=2&&n<=1000
function read(){
 try{
  const {limit,funnel,radmin,encoder,fx,saver,uploadMbps,countdown}=JSON.parse(fs.readFileSync(prefs,'utf8'))
  return {saver:saver===true,uploadMbps:validUpload(uploadMbps)?uploadMbps:defaults.uploadMbps,countdown:countdown!==false,
   fx:fx!==false,encoder:['auto','nvenc','amf','qsv'].includes(encoder)?encoder:'cpu',limit:Number.isInteger(limit)&&limit>=1&&limit<=12?limit:6,funnel:funnel===true,radmin:radmin===true}
 }catch{return {...defaults,limit:6,fx:true,funnel:false,radmin:false,encoder:'cpu'}}
}
let current=read()
export const settings=()=>current
export function saveSettings(q){
 const limit=Number(q.get('limit'))
 if(!Number.isInteger(limit)||limit<1||limit>12)throw Error('limit')
 const uploadMbps=q.has('uploadMbps')?Number(q.get('uploadMbps')):current.uploadMbps
 if(!validUpload(uploadMbps))throw Error('uploadMbps')
 const saver=q.has('saver')?q.get('saver')==='true':current.saver
 const countdown=q.has('countdown')?q.get('countdown')==='true':current.countdown
 const value={limit,uploadMbps,saver,countdown,fx:q.has('fx')?q.get('fx')!=='false':current.fx,encoder:['auto','nvenc','amf','qsv'].includes(q.get('encoder'))?q.get('encoder'):'cpu',funnel:q.get('funnel')==='true',radmin:q.get('radmin')==='true'}
 fs.mkdirSync(path.dirname(prefs),{recursive:true})
 fs.writeFileSync(prefs+'.tmp',JSON.stringify(value))
 fs.renameSync(prefs+'.tmp',prefs)
 current=value
}
let guard
export async function watchExit(mode){
 if(!guard){
  guard=spawn(process.execPath,[file,'watch',String(process.pid),mode],{detached:true,windowsHide:true,stdio:'ignore'})
  await new Promise((ok,fail)=>{guard.once('spawn',ok);guard.once('error',fail)})
  guard.unref()
 }
}
export async function connect(){
 await watchExit('funnel')
 const running=await shell('if($app){Write-Output "yes"}; exit 0')
 if(!running.stdout.trim()){
  const gui=spawn(tray,[],{detached:true,windowsHide:true,stdio:'ignore'})
  gui.on('error',()=>{});gui.unref()
 }
 const status=async()=>JSON.parse((await run(cli,['status','--json'],options)).stdout)
 let info,requested=false
 for(let i=0;i<50;i++){
  try{info=await status()}catch(e){if(i===49)throw e}
  if(info?.BackendState==='Running'&&info.Self?.DNSName)return info
  if(info?.BackendState==='NeedsLogin'||info?.BackendState==='NeedsMachineAuth')return info
  if(info?.BackendState==='Stopped'&&!requested){
   requested=true
   await run(cli,['up'],{...options,timeout:25000})
  }
  await new Promise(r=>setTimeout(r,400))
 }
 return info
}
if(process.argv[1]===file&&process.argv[2]==='watch'){
 const pid=Number(process.argv[3])
 if(!Number.isSafeInteger(pid)||pid<=0)process.exit(1)
 for(;;){
  try{process.kill(pid,0)}catch(e){if(e.code==='ESRCH')break;process.exit(1)}
  await new Promise(r=>setTimeout(r,450))
 }
 const kind=process.argv[4]
 if(!read()[kind])process.exit(0)
 if(kind==='radmin'){
  const close=String.raw`$session=(Get-Process -Id $PID).SessionId
   $expected=Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Radmin VPN\RvRvpnGui.exe'
   Get-Process -Name RvRvpnGui -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session -and $_.Path -eq $expected } | Stop-Process -ErrorAction SilentlyContinue`
  await run(ps,['-NoProfile','-NonInteractive','-Command',close],options).catch(()=>{})
  process.exit(0)
 }
 if(kind!=='funnel')process.exit(0)
 await run(cli,['down'],options).catch(()=>{})
 await shell('if($app){$app | Stop-Process -ErrorAction SilentlyContinue}').catch(()=>{})
}
