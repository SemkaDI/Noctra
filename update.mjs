// SPDX-License-Identifier: GPL-3.0-only
import {createHash,verify,createPublicKey,randomBytes} from 'node:crypto'
import {readFile,mkdir,mkdtemp,rename,rm} from 'node:fs/promises'
import path from 'node:path'
import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {createWriteStream} from 'node:fs'

const origin='https://github.com/SemkaDI/Noctra/releases/download/'
const api='https://api.github.com/repos/SemkaDI/Noctra/releases/latest'
const run=promisify(execFile)
const max=512*1024*1024
export function newer(v,local){
 const parse=x=>/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/.test(x)?x.split('.').map(Number):null
 const a=parse(v),b=parse(local)
 if(!a||!b)return false
 for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i]
 return false
}
export function candidate(data,version){
 if(data.draft||data.prerelease||!/^v\d/.test(data.tag_name))return null
 const v=data.tag_name.slice(1)
 if(!newer(v,version))return null
 const name='NOCTRA-v'+v+'-Windows-x64.zip',url=origin+'v'+v+'/'+name
 const asset=ext=>data.assets?.find(a=>a.name===name+ext&&a.browser_download_url===url+ext)
 const zip=asset('')
 return {v,name,url,signed:!!(zip&&asset('.sig')&&zip.size>0&&zip.size<=max&&asset('.sig').size===64)}
}
export function authenticate(name,digest,sig,key){
 const pub=createPublicKey(key)
 if(pub.asymmetricKeyType!=='ed25519'||sig.length!==64||!verify(null,Buffer.from(name+'\n'+digest+'\n'),pub,sig))throw Error('Подпись обновления не прошла проверку.')
}
async function download(url,limit,signal){
 for(let i=0;i<4;i++){
  const u=new URL(url)
  if(u.protocol!=='https:'||u.username||u.password||u.port||
    !['api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(u.hostname))throw Error('Недопустимый адрес обновления.')
  const r=await fetch(u,{redirect:'manual',signal,headers:{'User-Agent':'Noctra updater'}})
  if([301,302,303,307,308].includes(r.status)){
   await r.body?.cancel()
   url=new URL(r.headers.get('location'),u).href;continue
  }
  if(!r.ok||Number(r.headers.get('content-length'))>limit){await r.body?.cancel();throw Error('Не удалось получить обновление.')}
  return r.body
 }
 throw Error('Слишком много перенаправлений.')
}
async function* bounded(stream,limit){
 let bytes=0
 for await(const part of stream){
  bytes+=part.length
  if(bytes>limit)throw Error('Превышен размер файла обновления.')
  yield part
 }
}
async function small(url,maxBytes,get){
 const data=await get(url,maxBytes,AbortSignal.timeout(15000))
 return Buffer.concat(await Array.fromAsync(bounded(data,maxBytes)))
}
export function updater(root,home,get=download){
 let pending,installing=false
 const publicKey=()=>readFile(path.join(root,'update-key.pem'),'utf8')
 async function check(){
  const local=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version
  const info=candidate(JSON.parse(await small(api,512000,get)),local)
  pending=null
  if(!info)return {local,message:'Новых стабильных версий нет.'}
  let trusted=false
  try{trusted=createPublicKey(await publicKey()).asymmetricKeyType==='ed25519'}catch{}
  const label='Доступна v'+info.v+'. '
  if(!info.signed||!trusted)return {local,message:label+'Автоустановка отключена. Нужны доверенный ключ и подпись выпуска.'}
  pending={...info,token:randomBytes(20).toString('hex'),until:Date.now()+900000}
  return {local,message:label+'Перед установкой проверим подпись.',token:pending.token,v:info.v}
 }
 async function install(d){
  const job=pending
  if(installing||!job||Date.now()>=job.until||d.confirm!==true||d.token!==job.token||d.v!==job.v)throw Error('Подтвердите выбранную версию заново.')
  pending=null;installing=true
  let temp
  try{
   const key=await publicKey()
   const sig=await small(job.url+'.sig',64,get)
   const base=path.join(home,'Noctra','versions')
   await mkdir(base,{recursive:true})
   temp=await mkdtemp(path.join(base,'pending-'))
   const zip=path.join(temp,'payload.zip'),dir=path.join(temp,'app')
   const source=await get(job.url,max,AbortSignal.timeout(300000))
   const hash=createHash('sha256')
   await pipeline(Readable.from(bounded(source,max)),async function*(input){
    for await(const buf of input){hash.update(buf);yield buf}
   },createWriteStream(zip,{flags:'wx'}))
   const digest=hash.digest('hex')
   authenticate(job.name,digest,sig,key)
   await run(path.join(root,'runtime','Unpack.exe'),[zip,dir,digest,job.v],{windowsHide:true,timeout:120000})
   const pkg=JSON.parse(await readFile(path.join(dir,'package.json'),'utf8'))
   if(pkg.name!=='noctra'||pkg.version!==job.v)throw Error('Версия пакета не совпадает.')
   if(createPublicKey(await readFile(path.join(dir,'update-key.pem'))).export({format:'pem',type:'spki'})!==createPublicKey(key).export({format:'pem',type:'spki'}))throw Error('Изменился ключ обновлений.')
   const dest=path.join(base,'v'+job.v)
   await rename(dir,dest)
   return {message:'Установлено в '+dest+'. Закройте зал и откройте там Noctra.exe. Для отката запустите прежнюю копию из '+root+'.'}
  }finally{
   installing=false
   if(temp&&path.dirname(temp)===path.resolve(home,'Noctra','versions')&&path.basename(temp).startsWith('pending-'))await rm(temp,{recursive:true,force:true}).catch(()=>{})
  }
 }
 return {check,install}
}
