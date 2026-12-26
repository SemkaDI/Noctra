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
let guard
export async function connect(){
 if(!guard){
  guard=spawn(process.execPath,[file,'watch',String(process.pid)],{detached:true,windowsHide:true,stdio:'ignore'})
  await new Promise((ok,fail)=>{guard.once('spawn',ok);guard.once('error',fail)})
  guard.unref()
 }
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
 await run(cli,['down'],options).catch(()=>{})
 await shell('if($app){$app | Stop-Process -ErrorAction SilentlyContinue}').catch(()=>{})
}
