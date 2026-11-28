import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { publicationRevisionsFixture } from '../scripts/security/teaching-test-publication-revisions-fixture.mjs'
import { readCourseModuleMigration } from '../scripts/security/teaching-course-modules-fixture.mjs'
import { syntheticRetakeJpeg } from '../scripts/security/teaching-test-personal-retakes-fixture.mjs'

test('device binding and exam dispatch preserve attempts, deadlines and authorisation', async t => {
  const fx = await publicationRevisionsFixture()
  t.after(() => fx.close())
  const { db, ids, groups } = fx
  const legacy = await fx.createTest({ variants: [] })
  const old = await fx.testMutate(ids.studentA, 'start', { id: legacy.definition.id, group_id: groups[0] })
  const oldAnswers = JSON.stringify(old.attempt.answers)
  await db.exec('create table if not exists auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz)')
  await db.exec(await readCourseModuleMigration('202611140120_teaching_first_exit_submission.sql'))
  await db.exec(await readCourseModuleMigration('20261128214811_teaching_attempt_device_and_exam.sql'))
  const sid = randomUUID(), otherSession = randomUUID(), device = 'a'.repeat(64)
  await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [sid,ids.studentA])
  const call = async (who, name, values, session = sid, token = device) => {
    const args = name === 'xelay_teaching_test_mutate' ? ['$3::text','$4::jsonb'] : ['$3::uuid']
    return (await fx.asUser(who, `with identity as materialized (
      select set_config('request.jwt.claims',(auth.jwt()||jsonb_build_object('session_id',$1::text))::text,true)),
      headers as materialized(select set_config('request.headers',jsonb_build_object('x-xelay-test-device',$2::text)::text,true))
      select public.${name}(${args.join(',')}) result from identity,headers`,
    [session,token,...values])).rows[0].result
  }
  const act = (action,payload,session=sid,token=device) => call(ids.studentA,'xelay_teaching_test_mutate',
    [action,JSON.stringify({...payload,expected_user_id:ids.studentA})],session,token)
  const detail = (id,session=sid,token=device) => call(ids.studentA,'xelay_teaching_test',[id],session,token)
  const image = (id,session=sid,token=device) => call(ids.studentA,'xelay_teaching_test_question_image',[id],session,token)
  const photo=await fx.rpc(ids.owner,'xelay_teaching_test_question_image_upload',[ids.course,ids.owner,syntheticRetakeJpeg])
  const withPhoto=() => fx.definition().questions.map(q=>({...q,images:[{id:photo.id,mime_type:'image/jpeg',alt:'Synthetic'}]}))
  const fresh = async options => (await fx.createTest({ variants: [], ...options })).definition.id

  await t.test('migration preserves existing answers and binds resumed attempts', async () => {
    assert.equal(JSON.stringify((await detail(legacy.definition.id)).attempt.answers),oldAnswers)
    await assert.rejects(detail(legacy.definition.id,otherSession),/TEST_DEVICE_MISMATCH/)
    await assert.rejects(detail(legacy.definition.id,sid,'b'.repeat(64)),/TEST_DEVICE_MISMATCH/)
    assert.equal((await detail(legacy.definition.id)).attempt.expires_at,old.attempt.expires_at)
  })
  await t.test('new attempt binds atomically; reconnect saves before deadline and expires without timer reset',async () => {
    const id = await fresh()
    let run = await act('start',{id,group_id:groups[0]})
    const original = run.attempt
    await assert.rejects(act('start',{id,group_id:groups[0]},otherSession),/TEST_DEVICE_MISMATCH/)
    await assert.rejects(act('save_answer',{id,attempt_id:original.id,version:original.version,question_id:'base_one',answer:'b'},sid,'b'.repeat(64)),/TEST_DEVICE_MISMATCH/)
    run = await act('save_answer',{id,attempt_id:original.id,version:original.version,question_id:'base_one',answer:'b'})
    assert.equal((await detail(id)).attempt.answers.base_one,'b')
    assert.equal(run.attempt.expires_at,original.expires_at)
    await db.query("update public.teaching_test_attempts set expires_at=clock_timestamp()-interval '1 second' where id=$1",[original.id])
    run = await act('save_answer',{id,attempt_id:original.id,version:run.attempt.version,question_id:'base_one',answer:'a',received_at:'2000-01-01'})
    assert.equal(run.attempt.status,'submitted')
    assert.equal(run.attempt.answers.base_one,'b')
  })
  await t.test('offline exit replay saves the pending answer once and cannot reopen on refresh',async () => {
    const id=await fresh({restrict_tab_switch:true})
    const run=await act('start',{id,group_id:groups[0]})
    const event_id=randomUUID()
    const exit={id,attempt_id:run.attempt.id,event_id,pending_answer:{
      question_id:run.attempt.current_question.id,answer:'b',version:run.attempt.version,
    }}
    const grades=await fx.journalState()
    await assert.rejects(act('record_tab_exit',exit,otherSession),/TEST_DEVICE_MISMATCH/)
    const submitted=await act('record_tab_exit',exit)
    assert.equal(submitted.attempt.status,'submitted')
    assert.equal(submitted.attempt.completion_reason,'tab_switch')
    assert.equal(submitted.attempt.answers[run.attempt.current_question.id],'b')
    assert.deepEqual((await act('record_tab_exit',exit)).attempt,submitted.attempt)
    assert.equal((await detail(id)).attempt.status,'submitted')
    const again=await act('start',{id,group_id:groups[0]})
    assert.equal(again.attempt.id,run.attempt.id)
    assert.equal(again.attempt.status,'submitted')
    assert.deepEqual(await fx.journalState(),grades)
  })
  await t.test('missing device identity creates no attempt',async () => {
    const id = await fresh()
    await assert.rejects(act('start',{id,group_id:groups[0]},sid,''),/TEST_DEVICE_REQUIRED/)
    assert.equal((await db.query('select count(*)::int n from teaching_test_attempts where test_id=$1',[id])).rows[0].n,0)
  })
  await t.test('question image reads require the same session and device as the active attempt',async()=>{
    const id=await fresh({questions:withPhoto()})
    await act('start',{id,group_id:groups[0]})
    assert.equal(await image(photo.id),syntheticRetakeJpeg)
    await assert.rejects(image(photo.id,otherSession),/TEST_DEVICE_MISMATCH/)
    await assert.rejects(image(photo.id,sid,'b'.repeat(64)),/TEST_DEVICE_MISMATCH/)
    const run=(await detail(id)).attempt
    await act('finish',{id,attempt_id:run.id,version:run.version})
    await assert.rejects(image(photo.id),/TEST_FORBIDDEN/)
  })
  await t.test('published drafts keep the chosen mode, and active tests cannot change device rules',async () => {
    const id=await fresh()
    let draft=await fx.stage(id,{testing_mode:'exam',exam_browser_keys:['e'.repeat(64)]})
    assert.equal(draft.test.publication_draft.definition.testing_mode,'exam')
    assert.equal(draft.test.testing_mode,'standard')
    const published=await fx.publish(id)
    assert.equal(published.detail.test.testing_mode,'exam')
    assert.equal((await fx.testDetail(ids.owner,published.detail.test.id)).test.testing_mode,'exam')
    const active=await fresh()
    const run=await act('start',{id:active,group_id:groups[0]})
    await fx.stage(active,{testing_mode:'exam',exam_browser_keys:['e'.repeat(64)]})
    const newer=await fx.publish(active)
    assert.equal(newer.detail.test.testing_mode,'exam')
    assert.notEqual(newer.detail.test.id,active)
    assert.equal((await detail(active)).attempt.expires_at,run.attempt.expires_at)
    assert.equal((await fx.testDetail(ids.owner,active)).test.testing_mode,'standard')
  })
  await t.test('exam configuration persists privately and requires valid native proof for every operation',async () => {
    const key = 'c'.repeat(64)
    const id = await fresh({testing_mode:'exam',exam_browser_keys:[key],questions:withPhoto()})
    assert.equal((await fx.testDetail(ids.owner,id)).test.testing_mode,'exam')
    assert.equal((await fx.testDetail(ids.owner,id)).test.exam_browser_keys,undefined)
    await assert.rejects(act('start',{id,group_id:groups[0]}),/TEST_EXAM_BROWSER_REQUIRED/)
    const claims = {sub:ids.studentA,session_id:sid,role:'authenticated',aal:'aal1'}
    const url='https://exam.example/api/teaching-exam?t=1234567890000&n=synthetic&h=synthetic'
    const proof=createHash('sha256').update(url+key).digest('hex')
    // Use the fixture's role switch directly, keeping this an isolated database.
    const request=async (action,payload,hash=proof) => {
      await db.exec("set role service_role; select set_config('request.jwt.claims','{\"role\":\"service_role\"}',false)")
      try { return (await db.query('select public.xelay_teaching_exam_request($1::jsonb,$2,$3::jsonb,$4,$5,$6) result',
        [JSON.stringify(claims),action,JSON.stringify({...payload,expected_user_id:ids.studentA}),device,url,hash])).rows[0].result }
      finally { await db.exec('reset role; reset "request.jwt.claims"') }
    }
    await assert.rejects(request('start',{id,group_id:groups[0]},'d'.repeat(64)),/TEST_EXAM_BROWSER_REQUIRED/)
    const accessCode=(await db.query('select current_code from public.teaching_test_access_codes where test_id=$1',[id])).rows[0].current_code
    const run=await request('start',{id,group_id:groups[0],access_code:accessCode})
    assert.equal(run.attempt.status,'in_progress')
    await assert.rejects(detail(id),/TEST_EXAM_BROWSER_REQUIRED/)
    await assert.rejects(image(photo.id),/TEST_EXAM_BROWSER_REQUIRED/)
    assert.equal(await request('image',{image_id:photo.id}),syntheticRetakeJpeg)
    const questionId=run.attempt.current_question.id
    const saved=await request('save_answer',{id,attempt_id:run.attempt.id,version:run.attempt.version,question_id:questionId,answer:'b'})
    assert.equal((await request('detail',{id})).attempt.answers[questionId],'b')
    assert.equal(run.test.restrict_tab_switch,true)
    assert.equal(run.test.allow_return,false)
    assert.equal(saved.attempt.expires_at,run.attempt.expires_at)
    const list=await fx.testList(ids.studentA)
    assert.ok(!JSON.stringify(list).includes(key))
    for(const role of ['anon','authenticated']) {
      assert.equal((await db.query("select has_function_privilege($1,'public.xelay_teaching_exam_request(jsonb,text,jsonb,text,text,text)','execute') allowed",[role])).rows[0].allowed,false)
    }
    await request('finish',{id,attempt_id:run.attempt.id,version:saved.attempt.version})
    const parent=await fx.testDetail(ids.owner,id)
    const granted=await fx.testMutate(ids.owner,'grant_retake',{
      id,version:parent.test.version,request_id:randomUUID(),user_id:ids.studentA,group_id:groups[0],
      source_attempt_id:run.attempt.id,variant_choice:'random',opens_at:new Date(Date.now()-1000).toISOString(),
      closes_at:new Date(Date.now()+3600000).toISOString(),duration_seconds:1200,confirm_retake:true,
    })
    const child=granted.test.retake_grants.at(-1).child_test_id
    assert.equal((await fx.testDetail(ids.owner,child)).test.testing_mode,'exam')
    await assert.rejects(act('start',{id:child,group_id:groups[0]}),/TEST_EXAM_BROWSER_REQUIRED/)
  })
})
