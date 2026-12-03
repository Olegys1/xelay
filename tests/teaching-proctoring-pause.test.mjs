import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { managedSebFixture } from '../scripts/security/teaching-managed-seb-fixture.mjs'
import { MAXIMUM_INTEGRITY } from '../src/lib/teachingIntegrity.ts'
import { localTeachingProctoring as clientAllowed } from '../src/lib/teachingProctoringAvailability.ts'
import { localTeachingProctoring as serverAllowed } from '../server/teachingProctoringAvailability.ts'
import ts from 'typescript'
import { runInNewContext } from 'node:vm'

test('teacher controls hide camera and SEB on hosted pages but retain ordinary rules and local experiments', async () => {
  const source = await readFile(new URL('../src/components/teaching/TeachingTestIntegritySettings.tsx', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const text = node => node == null || typeof node === 'boolean' ? '' : typeof node !== 'object' ? String(node) : Array.isArray(node) ? node.map(text).join(' ') : text(node.props?.children)
  function render(host) {
    const module = { exports: {} }, jsx = (type, props) => ({ type, props })
    const imports = {
      react: { useState: value => [value, () => {}] },
      'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
      '../../lib/teachingIntegrity': { MAXIMUM_INTEGRITY },
      '../../lib/teachingProctoringAvailability': { localTeachingProctoring: () => clientAllowed(host) },
      './teaching-integrity.css': {},
    }
    runInNewContext(code, { exports: module.exports, module, require: name => { assert.ok(name in imports, name); return imports[name] } })
    return text(module.exports.TeachingTestIntegritySettings({ test: { testing_mode: 'exam', integrity: MAXIMUM_INTEGRITY }, onChange() {} }))
  }
  const hosted = render('www.xelay.ink')
  assert.doesNotMatch(hosted, /SEB|Safe Exam Browser|Контроль камери|Максимальний захист/)
  assert.match(hosted, /Вхід за кодом викладача/)
  assert.match(hosted, /Контролювати вихід із вкладки/)
  assert.match(render('127.0.0.1'), /Safe Exam Browser/)
  assert.match(render('127.0.0.1'), /Контроль камери/)
})

test('proctoring is local only, never enabled by a hosted deployment', () => {
  for (const host of ['xelay.ink', 'www.xelay.ink', 'preview.vercel.app', 'localhost.evil.test', '']) assert.equal(clientAllowed(host), false)
  assert.equal(clientAllowed('127.0.0.1'), true)
  assert.equal(serverAllowed('http://127.0.0.1:3242', false), true)
  assert.equal(serverAllowed('http://127.0.0.1:3242', true), false)
  assert.equal(serverAllowed('https://www.xelay.ink', false), false)
})

test('pause preserves results and lets configured exams run without camera or SEB', async t => {
  const fx = await managedSebFixture(); t.after(() => fx.close())
  const { db, ids, groups, session } = fx
  const migration = name => readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8')
  await db.exec(await migration('20261130092030_teaching_exam_integrity.sql'))
  const exam = await fx.createTest({ testing_mode: 'exam', exam_launch: 'managed', integrity: { ...MAXIMUM_INTEGRITY } })
  const standard = await fx.createTest({ variants: [] })
  const act = async (action, payload, device = 'a'.repeat(64)) => (await fx.asUser(ids.studentA, `
    with identity as materialized (select set_config('request.jwt.claims',(auth.jwt()||jsonb_build_object('session_id',$1::text))::text,true)),
    headers as materialized (select set_config('request.headers',jsonb_build_object('x-xelay-test-device',$2::text)::text,true))
    select public.xelay_teaching_test_mutate($3,$4::jsonb) result from identity,headers`,
    [session, device, action, JSON.stringify({ ...payload, expected_user_id: ids.studentA })])).rows[0].result
  const run = await act('start', { id: standard.definition.id, group_id: groups[0] })
  const saved = await act('save_answer', { id: standard.definition.id, attempt_id: run.attempt.id, version: run.attempt.version, question_id: 'base_one', answer: 'b' })
  const journal = await fx.journalState()
  const attempts = (await db.query('select * from public.teaching_test_attempts order by id')).rows
  await db.exec(await migration('20261203152926_pause_exam_proctoring.sql'))
  assert.deepEqual((await db.query('select * from public.teaching_test_attempts order by id')).rows, attempts)
  assert.deepEqual(await fx.journalState(), journal)
  assert.equal((await db.query("select mode from teaching_exam_private.paused_settings where test_id=$1", [exam.definition.id])).rows[0].mode, 'exam')
  const newRun = await act('start', { id: exam.definition.id, group_id: groups[0] })
  assert.equal(newRun.test.testing_mode, 'standard')
  assert.deepEqual(newRun.test.integrity, {})
  assert.ok(newRun.attempt.current_question)
  assert.equal(newRun.attempt.integrity_summary, undefined)
  const resumed = await act('save_answer', { id: standard.definition.id, attempt_id: saved.attempt.id, version: saved.attempt.version, question_id: 'base_one', answer: 'b' })
  assert.equal(resumed.attempt.expires_at, saved.attempt.expires_at)
  assert.equal(resumed.attempt.answers.base_one, 'b')
  await assert.rejects(act('save_answer', { id: standard.definition.id, attempt_id: resumed.attempt.id, version: resumed.attempt.version, question_id: 'base_one', answer: 'a' }, 'b'.repeat(64)), /TEST_DEVICE_MISMATCH/)
  await assert.rejects(fx.control('prepare', { claims: fx.claims, test_id: exam.definition.id, group_id: groups[0], ticket_hash: 'a'.repeat(64) }), /TEST_EXAM_UNAVAILABLE/)
  await assert.rejects(act('record_integrity', { id: exam.definition.id, attempt_id: newRun.attempt.id }), /TEST_EXAM_UNAVAILABLE/)
  await assert.rejects(fx.asUser(ids.studentA, 'select * from teaching_exam_private.paused_settings'), /permission denied/)
  const stale = await fx.createTest({ testing_mode: 'exam', exam_launch: 'managed', integrity: { ...MAXIMUM_INTEGRITY } })
  const staleDetail = await fx.testDetail(ids.owner, stale.definition.id)
  assert.equal(staleDetail.test.testing_mode, 'standard')
  assert.deepEqual(staleDetail.test.integrity, {})
  const finalJournal = await fx.journalState()
  assert.deepEqual(finalJournal.grades, journal.grades)
  assert.deepEqual(finalJournal.grade_audit, journal.grade_audit)
  assert.deepEqual(finalJournal.activities.filter(item => journal.activities.some(old => old.id === item.id)), journal.activities)
})
