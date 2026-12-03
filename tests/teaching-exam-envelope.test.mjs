import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { validateExamEnvelope } from '../server/teachingExam.ts'
import { teachingTestDevice, teachingTestDeviceTransport } from '../src/lib/teachingTestDevice.ts'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const origin='https://exam.example', now=1795900000000
function request() {
  const body=JSON.stringify({action:'start',payload:{id:randomUUID()},device:'a'.repeat(64)})
  return {body,url:'/api/teaching-exam?'+new URLSearchParams({t:String(now),n:randomUUID(),h:createHash('sha256').update(body).digest('hex')}),
    headers:{origin,'x-safeexambrowser-requesthash':'c'.repeat(64)}}
}
test('exam request binds the native browser proof to the full URL and exact body',()=>{
  const req=request()
  assert.equal(validateExamEnvelope(req,origin,now).url,origin+req.url)
  assert.throws(()=>validateExamEnvelope({...req,body:req.body.replace('"start"','"finish"')},origin,now),/EXPIRED/)
  assert.throws(()=>validateExamEnvelope(req,origin,now+120001),/EXPIRED/)
  assert.throws(()=>validateExamEnvelope({...req,url:'https://other.example'+req.url},origin,now),/EXPIRED/)
  assert.throws(()=>validateExamEnvelope({...req,headers:{...req.headers,origin:'https://other.example'}},origin,now),/FORBIDDEN/)
  assert.throws(()=>validateExamEnvelope({...req,headers:{origin}},origin,now),/BROWSER_REQUIRED/)
})
test('exam endpoint accepts only student operations and rejects supplied identity',()=>{
  const req=request()
  req.body=JSON.stringify({action:'save_test',payload:{},device:'a'.repeat(64)})
  assert.throws(()=>validateExamEnvelope(req,origin,now),/INVALID_INPUT/)
  req.body=JSON.stringify({action:'start',payload:{},device:'a'.repeat(64),claims:{sub:randomUUID()}})
  assert.throws(()=>validateExamEnvelope(req,origin,now),/INVALID_INPUT/)
})
test('device key persists on refresh, is account scoped and fails when storage is unavailable',()=>{
  const values=new Map()
  const storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)}
  const user=randomUUID(), first=teachingTestDevice(user,storage)
  assert.match(first,/^[a-f0-9]{64}$/)
  assert.equal(teachingTestDevice(user,storage),first)
  assert.notEqual(teachingTestDevice(randomUUID(),storage),first)
  assert.throws(()=>teachingTestDevice(user,{getItem(){throw new Error('storage disabled')},setItem(){}}),/storage disabled/)
})
test('ordinary requests pass through without loading device identity',async()=>{
  let received
  const transport=teachingTestDeviceTransport(async(input,init)=>{received={input,init};return new Response('{}')})
  await transport('https://db.example/rest/v1/rpc/unrelated',{method:'POST'})
  assert.equal(received.init.headers,undefined)
})

test('test and image transports attach the persistent device without changing authentication',async()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage'), values=new Map()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),
  }})
  try{
    const owner=randomUUID(), authorization='Bearer synthetic.'+Buffer.from(JSON.stringify({sub:owner})).toString('base64url')+'.synthetic'
    const received=[]
    const transport=teachingTestDeviceTransport(async(input,init)=>{received.push({input,init});return new Response('{}')})
    for(const name of ['xelay_teaching_test','xelay_teaching_test_mutate','xelay_teaching_test_question_image']){
      await transport('https://db.example/rest/v1/rpc/'+name,{method:'POST',headers:{Authorization:authorization},body:'{}'})
    }
    const device=received[0].init.headers.get('x-xelay-test-device')
    assert.match(device,/^[a-f0-9]{64}$/)
    for(const entry of received){
      assert.equal(entry.init.headers.get('x-xelay-test-device'),device)
      assert.equal(entry.init.headers.get('Authorization'),authorization)
      assert.equal(entry.init.body,'{}')
    }
    await assert.rejects(transport('https://db.example/rest/v1/rpc/xelay_teaching_test',{headers:{}}),/TEST_DEVICE_REQUIRED/)
    assert.equal(received.length,3)
  }finally{
    if(previous)Object.defineProperty(globalThis,'localStorage',previous)
    else delete globalThis.localStorage
  }
})

test('exam handler verifies bearer identity before dispatch and never exposes provider errors',async()=>{
  const user=randomUUID(), session=randomUUID(), calls=[]
  let rejected=false, wrongUser=false, providerError=null, localPreview=true
  const module={exports:{}}
  const code=ts.transpileModule(readFileSync(new URL('../api/teaching-exam.ts',import.meta.url),'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  runInNewContext(code,{module,exports:module.exports,Buffer,require(name){
    if(name==='../server/teachingProctoringAvailability.js') return {localTeachingProctoring:()=>localPreview}
    if(name==='../server/teachingExam.js') return {validateExamEnvelope}
    if(name==='../server/billing.js') return {
      billingConfiguration:()=>({origin}),
      privateResponse:res=>res.setHeader('Cache-Control','no-store, private'),
      authenticateRequest:async()=>{
        if(rejected)throw new Error('unverified bearer')
        return {user:{id:wrongUser?randomUUID():user},service:{rpc:async(name,args)=>{
          calls.push({name,args});return{data:{accepted:true},error:providerError}
        }}}
      },
    }
    assert.fail(name)
  }})
  const jwt='synthetic.'+Buffer.from(JSON.stringify({sub:user,session_id:session,role:'authenticated'})).toString('base64url')+'.synthetic'
  const req=request()
  const parsed=new URL(req.url,origin)
  parsed.searchParams.set('t',String(Date.now()))
  req.url=parsed.pathname+parsed.search
  req.method='POST';req.headers.authorization='Bearer '+jwt
  const run=async patch=>{
    const res={headers:{},setHeader(k,v){this.headers[k]=v},status(v){this.statusCode=v;return this},json(v){this.body=v;return this}}
    await module.exports.default({...req,...patch},res)
    return res
  }
  rejected=true
  assert.notEqual((await run()).statusCode,200);assert.equal(calls.length,0)
  rejected=false;wrongUser=true
  assert.notEqual((await run()).statusCode,200);assert.equal(calls.length,0)
  wrongUser=false
  const ok=await run()
  assert.equal(ok.statusCode,200)
  assert.equal(ok.headers['Cache-Control'],'no-store, private')
  assert.equal(calls[0].name,'xelay_teaching_exam_request')
  assert.equal(calls[0].args.p_claims.sub,user)
  assert.equal(calls[0].args.p_claims.session_id,session)
  assert.equal(calls[0].args.p_url,origin+req.url)
  providerError={message:'private key or database internals'}
  const failed=await run()
  assert.equal(failed.statusCode,503)
  assert.equal(failed.body.error,'TEST_EXAM_UNAVAILABLE')
  const count=calls.length
  assert.equal((await run({method:'GET'})).statusCode,405)
  assert.equal(calls.length,count)
  localPreview=false
  assert.equal((await run()).statusCode,503)
  assert.equal(calls.length,count)
})
