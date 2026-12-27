// SPDX-License-Identifier: GPL-3.0-only
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
const run=promisify(execFile)
const profiles={
 nvenc:['h264_nvenc','-preset','p5','-tune','hq','-rc','vbr','-cq','19'],
 amf:['h264_amf','-quality','quality','-rc','vbr_peak'],
 qsv:['h264_qsv','-preset','medium']
}
const available=new Set(),disabled=new Set()
let probe
export function argsFor(key,rate){
 const [codec,...params]=profiles[key]
 return ['-c:v',codec,...params,'-bf','0','-pix_fmt','nv12','-b:v',Math.round(rate*1000)+'k']
}
export function identify(exe){
 return probe??=(async()=>{
  for(const name of Object.keys(profiles)){
   try{
    const {stdout}=await run(exe,['-nostdin','-v','error','-f','lavfi','-i','color=c=black:s=1920x1080:r=30','-frames:v','5',...argsFor(name,6),'-maxrate','6000k','-bufsize','9000k','-f','h264','pipe:1'],{timeout:8000,windowsHide:true,encoding:'buffer'})
    if(stdout.length>100)available.add(name)
   }catch{}
  }
  return [...available]
 })()
}
export const working=()=>[...available].filter(k=>!disabled.has(k))
export const selectEncoder=choice=>choice==='auto'?working()[0]:working().find(k=>k===choice)

// Do not expose a hardware-specific MP4 header until the first fragment exists.
export function encodeStream(exe,args,name,rate,onFallback,launch=spawn){
 let current,stopped=false
 const stop=()=>{stopped=true;if(current?.exitCode===null&&!current.killed)current.kill()}
 async function* read(){
  for(const device of name?[name,null]:[null]){
   if(stopped)return
   const cmd=args.slice()
   if(device){
    const first=cmd.indexOf('-c:v')
    cmd.splice(first,cmd.indexOf('-vf')-first,...argsFor(device,rate))
    const tune=cmd.indexOf('-tune',cmd.indexOf('-vf'))
    if(tune>=0)cmd.splice(tune,2)
   }
   const child=current=launch(exe,cmd,{windowsHide:true,stdio:['ignore','pipe','pipe']})
   child.stderr.resume()
   const exit=new Promise(ok=>{child.once('error',()=>ok(-1));child.once('exit',ok)})
   const timer=device?setTimeout(()=>child.kill(),10000):null
   let committed=false,initial=Buffer.alloc(0)
   try{
    for await(const buf of child.stdout){
     if(stopped)return
     if(!committed&&device){
      initial=Buffer.concat([initial,buf])
      if(initial.length<65536&&!initial.includes('mdat'))continue
      clearTimeout(timer);committed=true;yield initial;initial=null
     }else{committed=true;yield buf}
    }
    const code=await exit
    if(stopped||code===0&&committed)return
    throw Error('Кодировщик остановился.')
   }catch(e){
    if(stopped)return
    if(!device)throw e
    disabled.add(device);onFallback(device)
    if(committed)throw e
   }finally{
    clearTimeout(timer)
    if(child.exitCode===null&&!child.killed)child.kill()
   }
  }
 }
 return {stream:read(),stop}
}
