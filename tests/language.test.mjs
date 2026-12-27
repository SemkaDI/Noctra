// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const load=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8')
const dictionary=JSON.parse(load('english.json'))
const html=load('index.html')
const [markup,code]=html.split('<script type="module">')
const check=label=>{
 if(!/[А-Яа-яЁё]/.test(label))return
 assert.ok(Object.hasOwn(dictionary,label)&&dictionary[label].trim(),label)
 assert.doesNotMatch(dictionary[label],/[А-Яа-яЁё]/)
 assert.equal(dictionary[label].startsWith(' '),label.startsWith(' '),label)
 assert.equal(dictionary[label].endsWith(' '),label.endsWith(' '),label)
}

test('English covers static labels, accessible names, form hints and dynamic UI strings',()=>{
 const clean=markup.replace(/<style>[\s\S]*?<\/style>/g,'').split('<dialog id="chooseLanguage"')[0]
 for(const part of clean.match(/<[^>]+>|[^<]+/g)){
  if(part.startsWith('<')){
   for(const [,value] of part.matchAll(/="([^"]+)"/g))check(value)
  }else check(part.trim())
 }
 for(const [,label] of code.matchAll(/\bui\('([^'\n]*)'\)/g))check(label)
 assert.ok(Object.keys(dictionary).length>400)
})

test('Language gate runs before browser entry or opening the host window',()=>{
 assert.ok(code.indexOf('await chooseLanguage()')>0)
 assert.ok(code.indexOf('await chooseLanguage()')<code.indexOf("fetch('/invite'"))
 assert.ok(code.indexOf('await chooseLanguage()')<code.indexOf("$('welcome').showModal()"))
 const launcher=load('Source/Noctra.cs')
 assert.ok(launcher.indexOf('selector.ShowDialog()')>0)
 assert.ok(launcher.indexOf('selector.ShowDialog()')<launcher.indexOf('Application.Run(new Noctra())'))
 assert.match(launcher,/env\["NOCTRA_LANG"\]/)
})
