import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { managedSebFixture } from './teaching-managed-seb-fixture.mjs'
import { sebCanonical, sebConfiguration, sebFile, sebHash, sebSecret, sebEnvelope } from '../../server/teachingSeb.ts'
import { teachingSebDevice, teachingSebRequest } from '../../src/lib/teachingSeb.ts'
import * as seb from '../../server/teachingSeb.ts'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

test('launch HTTP boundary verifies login, hides private codes and issues only an HttpOnly exam cookie',async()=>{
  const module={exports:{}}
  const code=ts.transpileModule(readFileSync(new URL('../../server/teachingSebHandler.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  runInNewContext(code,{module,exports:module.exports,Buffer,URL,require(name){if(name==='./teachingIntegrityEvidence.js')return {};assert.equal(name,'./teachingSeb.js');return seb}})
  const calls=[],origin='https://example.com';let authenticated=false
  const handler=module.exports.createSebHandler({origin,authenticate:async()=>{if(!authenticated)throw Error('TEST_DEVICE_REQUIRED');return {sub:'verified'}},control:async(action,data)=>{
    calls.push({action,data});if(action==='prepare')return {quit_code:'teacher-private-code',exit_policy:'after_submit'}
    if(action==='redeem')return {test_id:'test',user_id:'student',group_id:'group'}
    return {ok:true}
  }})
  const run=async(req)=>{const res={headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.statusCode=n;return this},json(body){this.body=body;return this},send(body){this.body=body;return this}};await handler(req,res);return res}
  const prepare={method:'POST',url:'/api/teaching-seb',headers:{origin},body:{action:'prepare',test_id:randomUUID(),group_id:randomUUID()}}
  assert.equal((await run(prepare)).statusCode,403);assert.equal(calls.length,0)
  authenticated=true
  assert.equal((await run({...prepare,body:{...prepare.body,claims:{sub:'attacker'}}})).statusCode,403)
  assert.equal((await run({...prepare,headers:{origin:'https://evil.example'}})).statusCode,403)
  const created=await run(prepare)
  assert.equal(created.statusCode,200)
  assert.match(created.body.launch_url,/^sebs:\/\/example.com\/api\/teaching-seb\?op=config&ticket=[a-f0-9]{64}$/)
  assert.equal(JSON.stringify(created.body).includes('teacher-private-code'),false)
  assert.equal(created.headers['Cache-Control'],'private, no-store')
  const body=JSON.stringify({action:'redeem',ticket:sebSecret(),device:'b'.repeat(64),payload:{}})
  const redeem={method:'POST',url:'/api/teaching-seb?'+new URLSearchParams({t:String(Date.now()),n:randomUUID(),h:sebHash(body)}),headers:{origin,'x-safeexambrowser-configkeyhash':'a'.repeat(64)},body}
  const accepted=await run(redeem)
  assert.equal(accepted.statusCode,200)
  assert.match(accepted.headers['Set-Cookie'],/HttpOnly; SameSite=Strict; Path=\/api\/teaching-seb; Max-Age=28800; Secure/)
  assert.equal(accepted.body.session_hash,undefined)
  const last=calls.at(-1)
  assert.match(last.data.session_hash,/^[a-f0-9]{64}$/)
  assert.notEqual(last.data.session_hash,accepted.headers['Set-Cookie'].split(';')[0].split('=')[1])
  const before=calls.length
  assert.equal((await run({...redeem,headers:{origin}})).statusCode,403)
  assert.equal(calls.length,before)
})

test('scoped browser transport keeps its device on refresh, uses no account token and reports access-code errors',async t=>{
  const values=new Map(),storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)}
  const device=teachingSebDevice(storage)
  assert.match(device,/^[a-f0-9]{64}$/)
  assert.equal(teachingSebDevice(storage),device)
  const oldFetch=globalThis.fetch,oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage})
  t.after(()=>{globalThis.fetch=oldFetch;if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete globalThis.localStorage})
  globalThis.fetch=async(url,options)=>{
    assert.equal(options.headers.Authorization,undefined)
    assert.equal(options.credentials,'same-origin')
    assert.equal(new URL(url,'https://example.com').searchParams.get('h'),sebHash(options.body))
    assert.equal(JSON.parse(options.body).device,device)
    return Response.json({access_error:'TEST_CODE_INVALID'})
  }
  await assert.rejects(teachingSebRequest('start'),/TEST_CODE_INVALID/)
})

test('managed SEB config and request envelopes bind settings and request bodies', () => {
  assert.equal(sebCanonical({ Z: [], a: { b: 'x\\y', empty: {} }, originatorVersion: 'ignored' }), '{"a":{"b":"x\\y"},"Z":[]}')
  const { settings, configKey } = sebConfiguration('https://example.com', sebSecret(), 'private-exit', 'teacher_code', sebSecret())
  assert.equal(settings.quitURL, '')
  assert.equal(settings.hashedQuitPassword, sebHash('private-exit'))
  assert.equal(settings.allowSwitchToApplications, false)
  assert.equal(settings.sebServicePolicy, 2)
  assert.equal(settings.sendBrowserExamKey, true)
  assert.notEqual(configKey, sebHash(sebCanonical({ ...settings, enableAltTab: true })))
  const packed = gunzipSync(sebFile(settings))
  assert.equal(packed.subarray(0,4).toString(), 'plnd')
  assert.match(gunzipSync(packed.subarray(4)).toString(), /<key>startURL<\/key>/)
  const body = JSON.stringify({action:'detail',payload:{},device:'b'.repeat(64)})
  const url = '/api/teaching-seb?t=' + Date.now() + '&n=' + randomUUID() + '&h=' + sebHash(body)
  const headers = {origin:'https://example.com','x-safeexambrowser-configkeyhash':'a'.repeat(64)}
  assert.equal(sebEnvelope({url,body,headers}, headers.origin).body.action,'detail')
  assert.throws(()=>sebEnvelope({url,body:body.replace('detail','finish'),headers},headers.origin),/REQUEST_EXPIRED/)
  assert.throws(()=>sebEnvelope({url,body,headers:{...headers,origin:'https://evil.example'}},headers.origin),/FORBIDDEN/)
})

test('managed SEB lifecycle preserves identity, MFA, device, answers, deadlines and exit policy', async t => {
  const fx = await managedSebFixture(); t.after(()=>fx.close())
  const { db, ids, groups, claims, control } = fx
  const created = await fx.createTest({ testing_mode:'exam', exam_launch:'managed', require_access_code:false, variants:[] })
  const testId = created.definition.id, device = 'a'.repeat(64), sessionHash=sebHash(sebSecret())
  const ticket=sebSecret(), ticketHash=sebHash(ticket), url='https://example.com/api/teaching-seb?t=1&h=abc'
  const prepare = extra => control('prepare',{claims,test_id:testId,group_id:groups[0],ticket_hash:ticketHash,...extra})
  await t.test('new test has managed settings and optional start code; students never receive exit code',async()=>{
    const detail=await fx.testDetail(ids.studentA,testId)
    assert.equal(detail.test.require_access_code,false)
    assert.equal(detail.test.exam_launch,'managed')
    assert.equal(detail.test.exam_configured,true)
    assert.equal(detail.test.quit_code,undefined)
    await assert.rejects(fx.rpc(ids.studentA,'xelay_teaching_seb_exit_code',[testId]),/FORBIDDEN/)
  })
  await t.test('source login and MFA are required; other users cannot obtain a launch',async()=>{
    await assert.rejects(prepare({claims:{...claims,session_id:randomUUID()}}),/DEVICE_REQUIRED/)
    await db.query("insert into auth.mfa_factors(user_id,status) values($1,'verified')",[ids.studentA])
    await assert.rejects(prepare({}),/MFA_REQUIRED/)
    claims.aal='aal2'
  })
  const setup=await prepare({})
  const {settings,configKey}=sebConfiguration('https://example.com',ticket,setup.quit_code,setup.exit_policy,sebSecret())
  await control('configure',{ticket_hash:ticketHash,configuration:settings,config_key:configKey})
  const proof=sebHash(url+configKey), common={device,url,proof}
  await t.test('only an unchanged SEB config can redeem; one redemption and no downloads afterwards',async()=>{
    await assert.rejects(control('redeem',{...common,proof:'b'.repeat(64),ticket_hash:ticketHash,session_hash:sessionHash}),/BROWSER_REQUIRED/)
    const got=await control('redeem',{...common,ticket_hash:ticketHash,session_hash:sessionHash})
    assert.equal(got.user_id,ids.studentA)
    await assert.rejects(control('redeem',{...common,ticket_hash:ticketHash,session_hash:sebSecret()}),/LAUNCH_EXPIRED/)
    await assert.rejects(control('download',{ticket_hash:ticketHash}),/LAUNCH_EXPIRED/)
  })
  const request=(action,payload={},extra={})=>control('request',{...common,session_hash:sessionHash,action,payload,...extra})
  let state
  await t.test('scope and native proof guard every action; start needs no teacher code',async()=>{
    await assert.rejects(request('detail',{id:randomUUID()}),/FORBIDDEN/)
    await assert.rejects(request('save_test'),/FORBIDDEN/)
    await assert.rejects(request('detail',{}, {device:'b'.repeat(64)}),/DEVICE_MISMATCH/)
    await assert.rejects(request('detail',{}, {proof:'b'.repeat(64)}),/BROWSER_REQUIRED/)
    state=await request('start')
    assert.equal(state.attempt.status,'in_progress')
    await assert.rejects(request('exit'),/EXIT_LOCKED/)
  })
  await t.test('saved answer survives a new request, no timer reset, exit only after submission',async()=>{
    const deadline=state.attempt.expires_at, q=state.attempt.current_question
    const answer=q.options[0].id
    state=await request('save_answer',{attempt_id:state.attempt.id,version:state.attempt.version,question_id:q.id,answer})
    state=await request('detail')
    assert.equal(state.attempt.answers[q.id],answer)
    assert.equal(state.attempt.expires_at,deadline)
    state=await request('finish',{attempt_id:state.attempt.id,version:state.attempt.version})
    assert.equal(state.attempt.status,'submitted')
    assert.equal((await request('exit')).quit_url,settings.quitURL)
    assert.equal((await db.query('select count(*)::int n from teaching_grades')).rows[0].n,0)
  })
  await t.test('revoked source login immediately revokes scoped session',async()=>{
    await db.query('delete from auth.sessions where id=$1',[claims.session_id])
    await assert.rejects(request('detail'),/DEVICE_REQUIRED/)
  })
  await t.test('teacher-only exit remains locked after submission; optional start code remains enforced',async()=>{
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[claims.session_id,ids.studentA])
    const second=await fx.createTest({testing_mode:'exam',exam_launch:'managed',exam_exit_policy:'teacher_code',require_access_code:true,variants:[]})
    const id=second.definition.id, hash=sebHash(sebSecret()), secondSession=sebHash(sebSecret())
    const setup=await control('prepare',{claims,test_id:id,group_id:groups[0],ticket_hash:hash})
    assert.equal(setup.exit_policy,'teacher_code')
    const config=sebConfiguration('https://example.com',sebSecret(),setup.quit_code,setup.exit_policy,sebSecret())
    assert.equal(config.settings.quitURL,'')
    assert.equal(config.settings.hashedQuitPassword,sebHash(setup.quit_code))
    await control('configure',{ticket_hash:hash,configuration:config.settings,config_key:config.configKey})
    const common={device,url,proof:sebHash(url+config.configKey),session_hash:secondSession}
    await control('redeem',{...common,ticket_hash:hash})
    const call=(action,payload={})=>control('request',{...common,action,payload})
    assert.deepEqual(await call('start'),{access_error:'TEST_CODE_INVALID'})
    const code=(await fx.testMutate(ids.owner,'read_access_code',{id})).access_code.current
    assert.notEqual(code,setup.quit_code)
    let attempt=(await call('start',{access_code:code})).attempt
    await call('finish',{attempt_id:attempt.id,version:attempt.version})
    await assert.rejects(call('exit'),/EXIT_LOCKED/)
    assert.equal((await call('start',{access_code:code})).attempt.status,'submitted')
    assert.equal((await fx.rpc(ids.owner,'xelay_teaching_seb_exit_code',[id])).code,setup.quit_code)
  })
  await t.test('launch expiry, config changes and table permissions fail closed',async()=>{
    const pending=await fx.createTest({testing_mode:'exam',exam_launch:'managed',variants:[]})
    const hash=sebHash(sebSecret())
    await control('prepare',{claims,test_id:pending.definition.id,group_id:groups[0],ticket_hash:hash})
    await db.query("update teaching_exam_private.launches set expires_at=now()-interval '1 second' where ticket_hash=$1",[hash])
    await assert.rejects(control('download',{ticket_hash:hash}),/LAUNCH_EXPIRED/)
    for(const role of ['anon','authenticated','service_role']){
      assert.equal((await db.query("select has_table_privilege($1,'teaching_exam_private.launches','select') allowed",[role])).rows[0].allowed,false)
    }
    assert.equal((await db.query("select has_function_privilege('authenticated','public.xelay_teaching_seb_control(text,jsonb)','execute') allowed")).rows[0].allowed,false)
    const legacy=await fx.createTest({testing_mode:'exam',exam_launch:'manual',exam_browser_keys:['c'.repeat(64)],variants:[]})
    assert.equal(legacy.detail.test.exam_launch,'manual')
    await assert.rejects(control('prepare',{claims,test_id:legacy.definition.id,group_id:groups[0],ticket_hash:sebHash(sebSecret())}),/FORBIDDEN/)
  })
  await t.test('managed offline saves preserve the server deadline and cannot revive an expired attempt',async()=>{
    const created=await fx.createTest({testing_mode:'exam',exam_launch:'managed',variants:[]})
    const id=created.definition.id,hash=sebHash(sebSecret()),session=sebHash(sebSecret())
    const setup=await control('prepare',{claims,test_id:id,group_id:groups[0],ticket_hash:hash})
    const config=sebConfiguration('https://example.com',sebSecret(),setup.quit_code,setup.exit_policy,sebSecret())
    await control('configure',{ticket_hash:hash,configuration:config.settings,config_key:config.configKey})
    const envelope={device,url,proof:sebHash(url+config.configKey),session_hash:session}
    await control('redeem',{...envelope,ticket_hash:hash})
    const call=(action,payload={})=>control('request',{...envelope,action,payload})
    let state=await call('start'),attempt=state.attempt,q=attempt.current_question
    state=await call('save_answer',{attempt_id:attempt.id,version:attempt.version,question_id:q.id,answer:'b'})
    assert.equal(state.attempt.expires_at,attempt.expires_at)
    await db.query("update teaching_test_attempts set expires_at=clock_timestamp()-interval '1 second' where id=$1",[attempt.id])
    const late=await call('save_answer',{attempt_id:attempt.id,version:state.attempt.version,question_id:q.id,answer:'a',received_at:'2000-01-01'})
    assert.equal(late.attempt.status,'submitted')
    assert.equal(late.attempt.answers[q.id],'b')
    assert.equal((await call('start')).attempt.status,'submitted')
    assert.equal((await db.query('select count(*)::int n from teaching_grades')).rows[0].n,0)
  })
})
