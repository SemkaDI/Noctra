// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,sign,createHash} from 'node:crypto'
import {updater,newer,candidate,authenticate} from '../update.mjs'
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const name='NOCTRA-v1.2.10-Windows-x64.zip'
const url='https://github.com/SemkaDI/Noctra/releases/download/v1.2.10/'+name
const release={tag_name:'v1.2.10',assets:['','.sig'].map(s=>({name:name+s,browser_download_url:url+s,size:64}))}
test('Only stable, newer, correctly named releases can be selected',()=>{
 assert.ok(newer('1.2.10','1.2.9'))
 assert.ok(!newer('1.2.9','1.2.10'))
 assert.equal(candidate({...release,draft:true},'1.2.9'),null)
 assert.equal(candidate({...release,prerelease:true},'1.2.9'),null)
 assert.equal(candidate(release,'1.2.10'),null)
 assert.ok(!candidate({...release,assets:[]},'1.2.9').signed)
 assert.ok(candidate(release,'1.2.9').signed)
})
test('Installer requires a pinned public key, confirmation, and a valid signature for exact bytes and version',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'noctra-update-'))
 try{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const pub=publicKey.export({format:'pem',type:'spki'})
  const digest=createHash('sha256').update('sample').digest('hex')
  const sig=sign(null,Buffer.from(name+'\n'+digest+'\n'),privateKey)
  authenticate(name,digest,sig,pub)
  assert.throws(()=>authenticate('different.zip',digest,sig,pub))
  const get=async resource=>[resource===url?Buffer.from('changed'):resource===url+'.sig'?sig:Buffer.from(JSON.stringify(release))]
  await writeFile(path.join(root,'package.json'),'{"version":"1.2.9"}')
  const u=updater(root,root,get)
  assert.ok(!(await u.check()).token)
  await writeFile(path.join(root,'update-key.pem'),pub)
  const job=await u.check()
  await assert.rejects(u.install(job),/Подтвердите/)
  await assert.rejects(u.install({...job,confirm:true}),/Подпись/)
  assert.deepEqual(await readdir(path.join(root,'Noctra','versions')),[])
  assert.match(await readFile(path.join(root,'package.json'),'utf8'),/1\.2\.9/)
 }finally{
  if(path.dirname(root)===os.tmpdir()&&path.basename(root).startsWith('noctra-update-'))await rm(root,{recursive:true})
 }
})
