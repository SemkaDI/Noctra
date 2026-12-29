// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import fs from 'node:fs'
import path from 'node:path'
import {randomBytes} from 'node:crypto'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'

const run=promisify(execFile)
const format='noctra-background-v1'
const maxSeconds=3600,maxBytes=73*1024*1024
const error=code=>Object.assign(Error(code),{code})
const validTitle=s=>typeof s==='string'&&s.length>0&&s.length<=255&&s!=='.'&&s!=='..'&&
 !/[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(s)
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
function identity(p){
 const info=stat(p)
 if(!info)return null
 if(!info.isFile()||info.nlink!==1)throw error('INVALID')
 return [info.dev,info.ino,info.birthtimeMs].join('/')
}
function version(p){
 const key=identity(p)
 if(!key)return null
 const info=stat(p)
 return [key,info.size,info.mtimeMs].join('/')
}
function removeOwned(p,key,check=version){
 try{if(key&&check(p)===key)fs.unlinkSync(p)}catch{}
}

// Inherit a newly created file descriptor. FFmpeg never opens an output path,
// so it cannot overwrite a pre-existing file, even when interrupted.
function encode(ffmpeg,args,fd,signal){
 return new Promise((resolve,reject)=>{
  const child=spawn(ffmpeg,args,{stdio:['ignore',fd,'ignore'],windowsHide:true,timeout:180000})
  const cancel=()=>child.kill()
  signal.addEventListener('abort',cancel,{once:true})
  let failed=false
  child.once('error',()=>{failed=true})
  child.once('close',code=>{
   signal.removeEventListener('abort',cancel)
   if(failed||code!==0)reject(error('FAILED'))
   else resolve()
  })
 })
}

export function backgroundStore({root,ffmpeg,ffprobe,inputOptions=['-protocol_whitelist','file']}){
 if(typeof root!=='string'||!path.isAbsolute(root))throw error('INVALID')
 root=path.resolve(root)
 const manifest=path.join(root,'noctra-background.json')
 const media=id=>path.join(root,'noctra-background-'+id+'.mp3')
 let current=null,owner=null,manifestKey=null,pending=null
 function checkRoot(){
  if(!stat(root)?.isDirectory())throw error('INVALID')
 }
 // Never trust a stored path. The file name is derived exclusively from an id.
 try{
  checkRoot()
  const key=version(manifest)
  if(key&&stat(manifest).size<=4096){
   const data=JSON.parse(fs.readFileSync(manifest,'utf8'))
   const {id,title,duration,size}=data
   if(data.format===format&&typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)&&validTitle(title)&&
      Number.isFinite(duration)&&duration>0&&duration<=maxSeconds+.1&&Number.isSafeInteger(size)&&size>0&&size<=maxBytes){
    const file=media(id)
    manifestKey=key
    if(version(file)===data.key&&stat(file)?.size===size){
     current=Object.freeze({id,title,duration,size,path:file})
     owner=data.key
    }
   }
  }
 }catch{} // An invalid or foreign manifest must never cause a deletion.
 async function probe(file,signal){
  const {stdout}=await run(ffprobe,['-v','error',...inputOptions,'-show_entries','stream=codec_name,codec_type:format=duration','-of','json',file],
   {timeout:15000,maxBuffer:65536,signal,windowsHide:true})
  const {format,streams}=JSON.parse(stdout)
  const duration=Number(format?.duration)
  if(!Number.isFinite(duration)||duration<=0||!streams?.some(s=>s.codec_type==='audio'))throw error('INVALID')
  return {duration,streams}
 }
 function checkManifest(){
  checkRoot()
  if(version(manifest)!==manifestKey)throw error('INVALID')
 }
 async function select(source,signal,displayName){
  if(pending)throw error('BUSY')
  signal?.throwIfAborted()
  if(typeof source!=='string'||!path.isAbsolute(source)||!validTitle(path.basename(source)))throw error('INVALID')
  const task=pending=new AbortController()
  const stop=()=>task.abort()
  signal?.addEventListener('abort',stop,{once:true})
  const id=randomBytes(16).toString('hex'),file=media(id),temp=file+'.json.tmp'
  let key,tempKey
  try{
   if(!stat(source)?.isFile())throw error('INVALID')
   const input=await probe(source,task.signal)
   if(input.duration>maxSeconds)throw error('LIMIT')
   task.signal.throwIfAborted()
   fs.mkdirSync(root,{recursive:true,mode:0o700})
   checkManifest()
   const fd=fs.openSync(file,'wx',0o600)
   try{
    key=identity(file)
    await encode(ffmpeg,['-nostdin','-v','error',...inputOptions,'-i',source,
     '-map','0:a:0','-vn','-sn','-dn','-map_metadata','-1','-map_chapters','-1',
     '-t',String(maxSeconds),'-ac','2','-ar','44100','-c:a','libmp3lame','-b:a','160k',
     '-id3v2_version','0','-write_id3v1','0','-write_xing','0','-f','mp3','pipe:1'],fd,task.signal)
   }finally{fs.closeSync(fd)}
   task.signal.throwIfAborted()
   const {duration,streams}=await probe(file,task.signal)
   task.signal.throwIfAborted()
   const size=stat(file)?.size
   if(identity(file)!==key||!size||size>maxBytes||duration>maxSeconds+.1||streams.length!==1||
      streams[0].codec_name!=='mp3'||duration<input.duration-1)throw error('INVALID')
   const cacheKey=version(file)
   const title=validTitle(displayName)?displayName:path.basename(source)
   const handle=fs.openSync(temp,'wx',0o600)
   try{
    tempKey=identity(temp)
    fs.writeFileSync(handle,JSON.stringify({format,id,title,duration,size,key:cacheKey}),'utf8')
    fs.fsyncSync(handle)
   }finally{fs.closeSync(handle)}
   checkManifest()
   const savedKey=version(temp)
   fs.renameSync(temp,manifest)
   manifestKey=savedKey
   const old=current,oldOwner=owner
   current=Object.freeze({id,title,duration,size,path:file})
   owner=cacheKey
   if(old)removeOwned(old.path,oldOwner)
   return current
  }catch(e){
   removeOwned(temp,tempKey,identity)
   removeOwned(file,key,identity)
   task.signal.throwIfAborted()
   throw error(['INVALID','LIMIT'].includes(e.code)?e.code:'FAILED')
  }finally{
   signal?.removeEventListener('abort',stop)
   pending=null
  }
 }
 function clear(){
  pending?.abort()
  if(!manifestKey)return
  checkManifest()
  fs.unlinkSync(manifest)
  if(current)removeOwned(current.path,owner)
  current=owner=manifestKey=null
 }
 return {get current(){return current},select,clear}
}
