import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const code=ts.transpileModule(readFileSync('src/lib/offlineMaterialDownload.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
function library(){const module={exports:{}};vm.runInNewContext(code,{module,exports:module.exports,Blob,Error,require(name){if(name==='./offlineStudy')return {OFFLINE_FILE_MAX_BYTES:10*1024*1024};if(name==='./studyGroupMaterialFiles')return {};throw Error(name)}});return module.exports}
const file={name:'test.txt',storage_path:'file',mime_type:'text/plain',size:5}
const publication={version:1,allow_download:true}
test('offline material uses actual authorized chunks and rechecks download permission',async()=>{
 let checks=0;const repo={async materialFileInfo(){checks++;return {download_allowed:true,allow_download:true,size:5,version:1}},async materialFileChunk(){return new TextEncoder().encode('hello').buffer}}
 const blob=await library().downloadOfflineTeachingFile(repo,publication,file,new AbortController().signal)
 assert.equal(await blob.text(),'hello');assert.equal(checks,2)
})
test('revoked author consent rejects bytes after download and locked files never fetch',async()=>{
 let checks=0;const repo={async materialFileInfo(){checks++;return {download_allowed:checks===1,allow_download:checks===1,size:5,version:1}},async materialFileChunk(){return new TextEncoder().encode('hello').buffer}}
 await assert.rejects(library().downloadOfflineTeachingFile(repo,publication,file,new AbortController().signal),/OFFLINE_SNAPSHOT_INVALID/)
 checks=0;await assert.rejects(library().downloadOfflineTeachingFile(repo,{...publication,allow_download:false},file,new AbortController().signal),/OFFLINE_SNAPSHOT_INVALID/);assert.equal(checks,0)
})
