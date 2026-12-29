// SPDX-License-Identifier: GPL-3.0-only
// Windows-only integration test, run after Build.ps1. The disposable private key never leaves RAM.
import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,sign,createHash} from 'node:crypto'
import {readFile,mkdir,mkdtemp,copyFile,writeFile,rm,access} from 'node:fs/promises'
import path from 'node:path'
import {existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import os from 'node:os'
import {updater} from '../update.mjs'

test('Offline signed test archive installs alongside the original', {skip:process.platform!=='win32'||!existsSync('runtime/Unpack.exe')},async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'noctra-offline-'))
 try{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const pub=publicKey.export({format:'pem',type:'spki'})
  const app=path.join(root,'fixture')
  await mkdir(path.join(root,'runtime'))
  await mkdir(path.join(app,'runtime'),{recursive:true})
  await copyFile('runtime/Unpack.exe',path.join(root,'runtime','Unpack.exe'))
  await copyFile('Noctra.exe',path.join(app,'Noctra.exe'))
  await copyFile('package.json',path.join(app,'package.json'))
  for(const file of ['runtime/node.exe','runtime/Picker.exe','runtime/ffmpeg.exe','runtime/ffprobe.exe','runtime/Unpack.exe','server.mjs','index.html','playback.mjs','contributions.mjs','uploads.mjs','background.mjs','english.json'])
   await writeFile(path.join(app,file),'test stub')
  await writeFile(path.join(root,'package.json'),'{"name":"noctra","version":"0.2.1"}')
  for(const dir of [root,app])await writeFile(path.join(dir,'update-key.pem'),pub)
  const v=JSON.parse(await readFile('package.json','utf8')).version
  const name='NOCTRA-v'+v+'-Windows-x64.zip'
  const url='https://github.com/SemkaDI/Noctra/releases/download/v'+v+'/'+name
  const zip=path.join(root,'fixture.zip')
  execFileSync('tar.exe',['-a','-cf',zip,'Noctra.exe','runtime','server.mjs','package.json','index.html','playback.mjs','contributions.mjs','uploads.mjs','background.mjs','english.json','update-key.pem'],{cwd:app,windowsHide:true})
  const bytes=await readFile(zip)
  const digest=createHash('sha256').update(bytes).digest('hex')
  const sig=sign(null,Buffer.from(name+'\n'+digest+'\n'),privateKey)
  const release={tag_name:'v'+v,assets:['','.sig'].map(s=>({name:name+s,browser_download_url:url+s,size:s?64:bytes.length}))}
  const u=updater(root,root,async resource=>[resource===url?bytes:resource===url+'.sig'?sig:Buffer.from(JSON.stringify(release))])
  const request=await u.check()
  const result=await u.install({...request,confirm:true})
  assert.match(result.message,/Установлено/)
  await access(path.join(root,'Noctra','versions','v'+v,'Noctra.exe'))
  assert.equal(JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version,'0.2.1')
 }finally{
  if(path.dirname(root)===os.tmpdir()&&path.basename(root).startsWith('noctra-offline-'))await rm(root,{recursive:true})
 }
})
