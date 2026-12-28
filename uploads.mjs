// Copyright (C) 2026 Semka
// SPDX-License-Identifier: GPL-3.0-only
import fs from 'node:fs'
import path from 'node:path'
import {randomBytes,createHash} from 'node:crypto'
import {promisify} from 'node:util'

const MiB=1024**2,GiB=1024**3,chunkSize=MiB
const audio=new Set(['.mp3','.wav','.flac','.m4a','.ogg','.opus','.aac','.wma','.aif','.aiff'])
const video=new Set(['.mov','.mp4','.m4v','.webm','.mkv','.avi','.ts','.m2ts','.wmv'])
const token=()=>randomBytes(24).toString('hex')
const failure=code=>Object.assign(new Error(code),{code})
const writeAt=promisify(fs.write)

// Display names are never used as filesystem paths or command arguments.
export function validateUpload(input){
 if(!input||Array.isArray(input)||typeof input!=='object')throw failure('INVALID')
 const {name,size,music}=input
 if(typeof name!=='string'||!name.length||name.length>255||name!==name.trim()||
    /[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(name)||
    /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *\./i.test(name)||
    typeof music!=='boolean'||!Number.isSafeInteger(size)||size<=0)throw failure('INVALID')
 const ext=path.extname(name).toLowerCase()
 if(!(music?audio:video).has(ext)||!name.slice(0,-ext.length).replace(/[. ]/g,''))throw failure('FORMAT')
 if(size>(music?256*MiB:8*GiB))throw failure('LIMIT')
 return {name,size,music}
}

// These are container signatures only. The host still probes the media stream
// with its own restricted format and protocol allowlists before playing it.
function matches(ext,b,size){
 const tag=(s,i=0)=>b.toString('latin1',i,i+s.length)===s
 const id3=tag('ID3')
 switch(ext){
  case '.mp4':case '.mov':case '.m4v':case '.m4a':{
   if(b.length<8)return false
   const atom=b.readUInt32BE(0)
   if(atom===1){
    if(b.length<16||b.readBigUInt64BE(8)<16n||b.readBigUInt64BE(8)>BigInt(size))return false
   }else if(atom!==0&&(atom<8||atom>size))return false
   return tag('ftyp',4)||tag('moov',4)||tag('mdat',4)||tag('wide',4)||tag('free',4)||tag('skip',4)
  }
  case '.mkv':case '.webm':return tag('\x1a\x45\xdf\xa3')
  case '.avi':return tag('RIFF')&&tag('AVI ',8)
  case '.ts':return b[0]===0x47&&b[188]===0x47&&b[376]===0x47
  case '.m2ts':return b[4]===0x47&&b[196]===0x47&&b[388]===0x47
  case '.wmv':case '.wma':return tag('\x30\x26\xb2\x75\x8e\x66\xcf\x11\xa6\xd9\x00\xaa\x00\x62\xce\x6c')
  case '.mp3':return id3&&size>=10||b.length>=4&&b[0]===255&&(b[1]&224)===224&&(b[1]&6)!==0
  case '.wav':return (tag('RIFF')||tag('RF64'))&&tag('WAVE',8)
  case '.flac':case '.aac':{
   // Both may start with a syncsafe ID3v2 tag.
   const i=id3?10+(b[6]<<21)+(b[7]<<14)+(b[8]<<7)+b[9]:0
   if(ext==='.flac')return tag('fLaC',i)
   return tag('ADIF',i)||b.length>=i+7&&b[i]===255&&(b[i+1]&0xf6)===0xf0
  }
  case '.ogg':case '.opus':return tag('OggS')&&b[4]===0&&(ext==='.ogg'||b.subarray(0,512).includes('OpusHead'))
  case '.aiff':case '.aif':return tag('FORM')&&(tag('AIFF',8)||tag('AIFC',8))
  default:return false
 }
}

async function readChunk(stream,expected){
 if(!stream?.[Symbol.asyncIterator])throw failure('INVALID')
 const buf=Buffer.allocUnsafe(expected)
 let used=0
 try{
  // Do not tear down the HTTP connection before the route can return an error.
  const source=stream.iterator?.({destroyOnReturn:false})??stream
  for await(const part of source){
   if(!(part instanceof Uint8Array)||part.byteLength>expected-used)throw failure('INVALID')
   buf.set(part,used);used+=part.byteLength
  }
 }catch(e){
  // An interrupted body has not reached disk. Keep the last confirmed offset.
  if(['ECONNRESET','ERR_STREAM_PREMATURE_CLOSE','ABORT_ERR'].includes(e.code))throw e
  throw failure('INVALID')
 }
 if(used!==expected)throw failure('INVALID')
 return buf
}

export function createUploads({root,timeoutMs=90000,statfs=fs.promises.statfs}={}){
 if(typeof root!=='string'||!path.isAbsolute(root)||!Number.isSafeInteger(timeoutMs)||timeoutMs<1)throw failure('INVALID')
 const jobs=new Map(),files=new Map()
 let folder,closed=false,total=0
 function check(job){
  if(closed||jobs.get(job.id)!==job)throw failure('STALE')
 }
 function lookup(owner,id){
  const job=jobs.get(id)
  if(!job||job.owner!==owner)throw failure('STALE')
  return job
 }
 async function space(job){
  // Already committed bytes are reflected by statfs. Include reservations for
  // other uploads even when their begin/write operations are still in flight.
  const remaining=()=>Array.from(jobs.values()).reduce((n,j)=>n+j.size-j.offset,0)
  const pending=remaining()
  let available
  try{
   const stat=await statfs(folder)
   available=Number(stat.bavail)*Number(stat.bsize)
  }catch{throw failure('SPACE')}
  check(job)
  if(!Number.isFinite(available)||available<GiB+Math.max(pending,remaining()))throw failure('SPACE')
 }
 function refresh(job){
  if(job.timer)job.timer.refresh()
  else{
   job.timer=setTimeout(()=>cancel(job.owner,job.id),timeoutMs)
   job.timer.unref()
  }
 }
 function closeFile(job){
  if(job.fd===undefined||job.writing)return
  try{fs.closeSync(job.fd)}catch{}
  job.fd=undefined
 }
 function removeFolder(){
  // No recursive deletion, even when unexpected files are present.
  if(closed&&folder)try{fs.rmdirSync(folder)}catch{}
 }
 function release(filename){
  const size=files.get(filename)
  if(size===undefined)return false
  try{fs.unlinkSync(filename)}catch(e){if(e.code!=='ENOENT')return false}
  files.delete(filename);total-=size
  return true
 }
 function cancel(owner,id){
  const job=jobs.get(id)
  if(!job||job.owner!==owner)return false
  jobs.delete(id);clearTimeout(job.timer)
  job.abort?.()
  closeFile(job)
  if(job.path){
   files.set(job.path,job.size)
   release(job.path)
  }else total-=job.size
  return true
 }
 async function begin(owner,info){
  if(closed)throw failure('STALE')
  if(typeof owner!=='string'||!owner)throw failure('INVALID')
  const meta=validateUpload(info)
  if(jobs.size>=3||[...jobs.values()].some(j=>j.owner===owner))throw failure('BUSY')
  if(total+meta.size>12*GiB)throw failure('LIMIT')
  const job={...meta,owner,id:token(),offset:0,ext:path.extname(meta.name).toLowerCase()}
  // Reserve before awaiting filesystem operations to prevent overcommit.
  jobs.set(job.id,job);total+=job.size;refresh(job)
  try{
   if(!folder){
    fs.mkdirSync(root,{recursive:true,mode:0o700})
    folder=fs.realpathSync(fs.mkdtempSync(path.join(root,'guest-')))
   }
   await space(job)
   check(job)
   const file=path.join(folder,token()+job.ext)
   job.fd=fs.openSync(file,'wx',0o600)
   job.path=file
   return {id:job.id,chunkSize}
  }catch(e){
   cancel(owner,job.id)
   throw failure(e.code==='STALE'?'STALE':'SPACE')
  }
 }
 async function write(owner,id,offset,readable){
  const job=lookup(owner,id)
  if(job.busy)throw failure('BUSY')
  const retry=job.last&&offset===job.last.offset
  if(!Number.isSafeInteger(offset)||offset<0||offset>=job.size||(!retry&&offset!==job.offset))throw failure('OFFSET')
  const expected=Math.min(chunkSize,job.size-offset)
  job.busy=true
  try{
   const aborted=new Promise((_,reject)=>{
    job.abort=()=>{reject(failure('STALE'));readable?.destroy?.()}
   })
   const bytes=await Promise.race([readChunk(readable,expected),aborted])
   job.abort=null;check(job)
   const digest=createHash('sha256').update(bytes).digest('hex')
   if(retry){
    if(job.last.digest!==digest)throw failure('OFFSET')
    return {offset:job.offset,complete:job.offset===job.size}
   }
   if(!offset&&!matches(job.ext,bytes,job.size)){
    cancel(owner,id);throw failure('FORMAT')
   }
   await space(job)
   check(job)
   job.writing=true
   try{
    let written=0
    while(written<bytes.length){
     const result=await writeAt(job.fd,bytes,written,bytes.length-written,offset+written)
     if(!result.bytesWritten)throw failure('SPACE')
     written+=result.bytesWritten
     check(job)
    }
   }catch{
    check(job);cancel(owner,id);throw failure('SPACE')
   }finally{
    job.writing=false
    if(!jobs.has(id)){closeFile(job);release(job.path);removeFolder()}
   }
   job.last={offset,digest};job.offset+=expected
   refresh(job)
   return {offset:job.offset,complete:job.offset===job.size}
  }finally{job.busy=false;job.abort=null}
 }
 function take(owner,id){
  const job=lookup(owner,id)
  if(job.busy)throw failure('BUSY')
  if(job.offset!==job.size)throw failure('OFFSET')
  jobs.delete(id);clearTimeout(job.timer);closeFile(job)
  files.set(job.path,job.size)
  return {path:job.path,name:job.name,music:job.music,size:job.size}
 }
 function close(){
  closed=true
  for(const job of jobs.values())cancel(job.owner,job.id)
  for(const file of files.keys())release(file)
  removeFolder()
 }
 return {begin,write,take,cancel,release,close}
}
