import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { managedSebFixture } from './teaching-managed-seb-fixture.mjs'
import { sebConfiguration, sebHash, sebSecret } from '../../server/teachingSeb.ts'
import { MAXIMUM_INTEGRITY, IntegrityObservationFilter, integrityQueue, integritySender } from '../../src/lib/teachingIntegrity.ts'
import { INTEGRITY_MODEL, PhoneObservationFilter, phoneDetailRegion } from '../../src/lib/teachingIntegrityVision.ts'

test('teacher exit code stays private, is used by native SEB, survives publication and locks at launch', async t => {
  const fx = await managedSebFixture(); t.after(() => fx.close())
  await fx.db.exec(await readFile(new URL('../../supabase/migrations/20261130092030_teaching_exam_integrity.sql', import.meta.url), 'utf8'))
  for (const code of ['123', '123 456', 'x'.repeat(33), null, 123456]) {
    await assert.rejects(fx.createTest({ testing_mode: 'exam', exam_launch: 'managed', exam_exit_policy: 'teacher_code', exam_exit_code: code }), /EXIT_CODE_INVALID/)
  }
  const code = 'LocalCheck6824'
  const created = await fx.createTest({ testing_mode: 'exam', exam_launch: 'managed', exam_exit_policy: 'teacher_code', exam_exit_code: code, integrity: MAXIMUM_INTEGRITY })
  const id = created.definition.id
  assert.equal((await fx.rpc(fx.ids.owner, 'xelay_teaching_seb_exit_code', [id])).code, code)
  assert.equal(JSON.stringify(await fx.testDetail(fx.ids.owner, id)).includes(code), false, 'private code must not leak in public test definitions')
  assert.equal(JSON.stringify(await fx.testDetail(fx.ids.studentA, id)).includes(code), false)
  await assert.rejects(fx.rpc(fx.ids.studentA, 'xelay_teaching_seb_exit_code', [id]), /FORBIDDEN/)
  await fx.stage(id, { exam_exit_code: 'Changed9123', integrity: { ...MAXIMUM_INTEGRITY, retention_days: 7 } })
  const published = await fx.publish(id)
  const current = published.detail.test.id
  assert.equal((await fx.rpc(fx.ids.owner, 'xelay_teaching_seb_exit_code', [current])).code, 'Changed9123')
  assert.equal(published.detail.test.integrity.retention_days, 7)
  const setup = await fx.control('prepare', { claims: fx.claims, test_id: current, group_id: fx.groups[0], ticket_hash: sebHash(sebSecret()) })
  const config = sebConfiguration('https://example.com', sebSecret(), setup.quit_code, setup.exit_policy, sebSecret(), setup.integrity.camera)
  assert.equal(config.settings.hashedQuitPassword, sebHash('Changed9123'))
  assert.equal(config.settings.quitURL, '')
  assert.equal(JSON.stringify(config.settings).includes('Changed9123'), false)
  await assert.rejects(fx.db.query('select teaching_exam_private.save_settings($1,$2::jsonb)', [current, JSON.stringify({ exam_exit_code: 'Different888' })]), /EXIT_CODE_LOCKED/)
  await fx.db.query('select teaching_exam_private.save_settings($1,$2::jsonb)', [current, JSON.stringify({ exam_exit_code: '' })])
  assert.equal((await fx.rpc(fx.ids.owner, 'xelay_teaching_seb_exit_code', [current])).code, 'Changed9123')
})

test('maximum control preserves answers and deadlines, authorizes telemetry and human review', async t => {
  const fx = await managedSebFixture(); t.after(() => fx.close())
  await fx.db.exec(await readFile(new URL('../../supabase/migrations/20261130092030_teaching_exam_integrity.sql', import.meta.url), 'utf8'))
  const { db, ids, groups, claims, control } = fx
  await t.test('only a complete maximum policy with managed SEB is accepted; revisions retain it', async () => {
    for (const integrity of [{ ...MAXIMUM_INTEGRITY, sensitivity: null }, { ...MAXIMUM_INTEGRITY, retention_days: null }, { ...MAXIMUM_INTEGRITY, retention_days: '14' }, { ...MAXIMUM_INTEGRITY, level: 'strict' }]) {
      await assert.rejects(fx.createTest({ testing_mode: 'exam', exam_launch: 'managed', integrity }), /CONFIG_INVALID/)
    }
    await assert.rejects(fx.createTest({ testing_mode: 'standard', integrity: MAXIMUM_INTEGRITY }), /SEB_REQUIRED/)
    const other = await fx.createTest({ testing_mode: 'exam', exam_launch: 'managed', integrity: MAXIMUM_INTEGRITY })
    const staged = await fx.stage(other.definition.id, { title: 'Уточнена назва' })
    assert.deepEqual(staged.test.publication_draft.definition.integrity, MAXIMUM_INTEGRITY)
    const published = await fx.publish(other.definition.id)
    assert.deepEqual(published.detail.test.integrity, MAXIMUM_INTEGRITY)
  })
  await db.query("insert into teaching_course_teachers(course_id,user_id,permissions,status,invited_by,group_scope,group_ids) values($1,$2,array['assignments','grades'],'accepted',$3,'selected',$4::uuid[])", [ids.course, ids.colleague, ids.owner, [groups[1]]])
  const created = await fx.createTest({ targets: groups.map(group_id => ({ group_id, audience_mode: 'all', subgroup_ids: [] })), testing_mode: 'exam', exam_launch: 'managed', integrity: MAXIMUM_INTEGRITY, require_access_code: false, shuffle_questions: false, shuffle_answers: false, variants: [] })
  const testId = created.definition.id, ticket = sebSecret(), ticketHash = sebHash(ticket), sessionHash = sebHash(sebSecret())
  const setup = await control('prepare', { claims, test_id: testId, group_id: groups[0], ticket_hash: ticketHash })
  assert.deepEqual(setup.integrity, MAXIMUM_INTEGRITY)
  const { settings, configKey } = sebConfiguration('https://example.com', ticket, setup.quit_code, setup.exit_policy, sebSecret(), setup.integrity.camera)
  assert.equal(settings.allowVideoCapture, true)
  assert.equal(settings.allowAudioCapture, false)
  await control('configure', { ticket_hash: ticketHash, configuration: settings, config_key: configKey })
  const url = 'https://example.com/api/teaching-seb?t=1&h=abc', common = { device: 'a'.repeat(64), url, proof: sebHash(url + configKey), session_hash: sessionHash }
  await control('redeem', { ...common, ticket_hash: ticketHash })
  const request = (action, payload = {}, extra = {}) => control('request', { ...common, action, payload, ...extra })
  await assert.rejects(request('start'), /PREFLIGHT_REQUIRED/)
  await assert.rejects(request('start', { integrity_notice: 'v1', integrity_camera_ready: false }), /PREFLIGHT_REQUIRED/)
  let state = await request('start', { integrity_notice: 'v1', integrity_camera_ready: true })
  assert.equal(state.test.shuffle_questions, false)
  assert.equal(state.test.shuffle_answers, false)
  assert.deepEqual(state.attempt.integrity_summary.policy, MAXIMUM_INTEGRITY)
  assert.match(state.attempt.integrity_summary.watermark, /^[a-f0-9]{24}$/)
  const attemptId = state.attempt.id, deadline = state.attempt.expires_at, question = state.attempt.current_question
  const base = { id: testId, attempt_id: attemptId, expected_user_id: ids.studentA }
  const staff = (action, extra = {}) => fx.testMutate(ids.owner, action, { ...base, expected_user_id: ids.owner, ...extra })
  const event = kind => ({ id: randomUUID(), kind, at: new Date().toISOString(), details: {} })
  await t.test('healthy preflight is not a suspicion, wrong device and foreign accounts denied', async () => {
    await request('record_integrity', { ...base, events: [event('camera_ready')] })
    assert.equal((await staff('integrity_report')).integrity_report.status, 'none')
    await assert.rejects(request('record_integrity', { ...base, events: [] }, { device: 'b'.repeat(64) }), /DEVICE_MISMATCH/)
    await assert.rejects(fx.testMutate(ids.studentB, 'integrity_report', { ...base, expected_user_id: ids.studentB }), /FORBIDDEN/)
    await assert.rejects(fx.testMutate(ids.colleague, 'integrity_report', { ...base, expected_user_id: ids.colleague }), /FORBIDDEN/)
    await assert.rejects(fx.testMutate(ids.colleague, 'integrity_review', { ...base, expected_user_id: ids.colleague, decision: 'confirmed', note: 'Недозволена чужа група.', review_version: 0 }), /FORBIDDEN/)
    await assert.rejects(request('integrity_review', { ...base, decision: 'confirmed', note: 'invalid access', review_version: 0 }), /FORBIDDEN/)
    await assert.rejects(request('record_integrity', { ...base, events: [{ ...event('phone_visible'), details: { image: 'forbidden' } }] }), /INVALID_INPUT/)
    for (const details of [{ model: null }, { model: 'unknown' }, { observations: null }, { observations: '3' }, { observations: 0 }, { observations: 25 }, { observations: 2.5 }]) await assert.rejects(request('record_integrity', { ...base, events: [{ ...event('phone_visible'), details }] }), /INVALID_INPUT/)
    await assert.rejects(request('record_integrity', { ...base, events: Array.from({ length: 21 }, () => event('offline')) }), /INVALID_INPUT/)
  })
  await t.test('offline replay deduplicates, independent answer saving and deadline unchanged', async () => {
    const events = [event('offline'), { ...event('phone_visible'), details: { confidence: 0.72, model: INTEGRITY_MODEL, observations: 3, duration_seconds: 4 } }, event('online')]
    state = await request('save_answer', { attempt_id: attemptId, version: state.attempt.version, question_id: question.id, answer: question.options[0].id })
    await request('record_integrity', { ...base, events })
    await request('record_integrity', { ...base, events })
    state = await request('detail')
    assert.equal(state.attempt.answers[question.id], question.options[0].id)
    assert.equal(state.attempt.expires_at, deadline)
    assert.equal(state.attempt.integrity_summary.events, 4)
    const report = (await staff('integrity_report')).integrity_report
    assert.equal(report.status, 'review')
    assert.equal(report.events.length, 4)
    assert.ok(report.events.every(e => e.received_at && e.source === 'client_telemetry'))
    assert.equal(report.events.find(e => e.kind === 'phone_visible').details.observations, 3)
    assert.equal((await db.query('select count(*)::int n from teaching_grades')).rows[0].n, 0)
  })
  await t.test('only explicit teacher review confirms, student appeal reopens, no grading mutation', async () => {
    const version = (await staff('integrity_report')).integrity_report.review_version
    const reviewed = (await staff('integrity_review', { decision: 'confirmed', note: 'Перевірено з викладачем під час іспиту.', review_version: version })).integrity_report
    assert.equal(reviewed.status, 'confirmed')
    await assert.rejects(staff('integrity_review', { decision: 'dismissed', note: 'Повторний перегляд.', review_version: version }), /CONFLICT/)
    await request('record_integrity', { ...base, events: [event('camera_lost')] })
    assert.equal((await staff('integrity_report')).integrity_report.status, 'confirmed', 'client telemetry cannot clear a teacher-confirmed violation')
    const appealed = (await request('integrity_appeal', { ...base, note: 'Це був звичайний калькулятор, а не телефон.' })).integrity_report
    assert.equal(appealed.decision, 'pending')
    assert.equal(appealed.can_appeal, false)
    const dismissed = (await staff('integrity_review', { decision: 'dismissed', note: 'Після пояснення підозри відхилено.', review_version: appealed.review_version })).integrity_report
    assert.equal(dismissed.status, 'dismissed')
    const later = event('camera_lost')
    await request('record_integrity', { ...base, events: [later] })
    const reopened = (await staff('integrity_report')).integrity_report
    assert.equal(reopened.status, 'review')
    assert.equal(reopened.review_history.length, 3)
    assert.equal(reopened.review_version, dismissed.review_version + 1)
    await request('record_integrity', { ...base, events: [later] })
    assert.equal((await staff('integrity_report')).integrity_report.review_version, reopened.review_version)
    state = await request('detail')
    assert.equal(state.attempt.status, 'in_progress')
    assert.equal(state.attempt.expires_at, deadline)
    const exitId = randomUUID()
    state = await request('record_tab_exit', { attempt_id: attemptId, event_id: exitId, pending_answer: { version: state.attempt.version, question_id: question.id, answer: question.options[0].id } })
    assert.equal(state.attempt.completion_reason, 'tab_switch')
    state = await request('record_tab_exit', { attempt_id: attemptId, event_id: exitId })
    const restarted = await request('start', { integrity_notice: 'v1', integrity_camera_ready: true })
    assert.equal(restarted.attempt.status, 'submitted')
    await request('record_integrity', { ...base, events: [event('offline')] })
    assert.equal(state.attempt.status, 'submitted')
    assert.equal((await db.query('select count(*)::int n from teaching_grades')).rows[0].n, 0)
    await db.query('delete from study_group_members where user_id=$1 and group_id=$2', [ids.studentA, groups[0]])
    const ownHistory = (await fx.testMutate(ids.studentA, 'integrity_report', base)).integrity_report
    assert.equal(ownHistory.attempt_id, attemptId, 'leaving a group must not erase access to own completed review')
    assert.equal(ownHistory.can_review, false)
  })
  await t.test('private tables and helpers are inaccessible; expiry erases only telemetry', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) for (const table of ['integrity_sessions', 'integrity_events']) {
      assert.equal((await db.query('select has_table_privilege($1,$2,\'select\') ok', [role, 'teaching_exam_private.' + table])).rows[0].ok, false)
    }
    await db.query("update teaching_exam_private.integrity_sessions set expires_at=now()-interval '1 second' where attempt_id=$1", [attemptId])
    await assert.rejects(staff('integrity_report'), /EXPIRED/)
    await assert.rejects(fx.rpc(ids.owner, 'xelay_teaching_integrity_cleanup', []), /permission denied|FORBIDDEN/)
    await db.exec(`set role service_role; select set_config('request.jwt.claims','{"role":"service_role"}',false)`)
    try { assert.equal((await db.query('select public.xelay_teaching_integrity_cleanup() n')).rows[0].n, 1) }
    finally { await db.exec('reset role; reset "request.jwt.claims"') }
    assert.equal((await db.query('select count(*)::int n from teaching_exam_private.integrity_events')).rows[0].n, 0)
    assert.equal((await db.query('select answers from teaching_test_attempts where id=$1', [attemptId])).rows[0].answers[question.id], question.options[0].id)
  })
})

test('absence and technical signals remain sustained; queue keeps unacknowledged events across refresh', () => {
  const filter = new IntegrityObservationFilter()
  assert.equal(filter.observe('multiple_people', true, 0), false)
  assert.equal(filter.observe('multiple_people', true, 8000), true)
  assert.equal(filter.observe('multiple_people', true, 9000), false)
  filter.observe('person_absent', true, 0, true)
  assert.equal(filter.observe('person_absent', true, 30000, true), false)
  assert.equal(filter.observe('person_absent', true, 60000, true), true)
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
  const event = { id: randomUUID(), kind: 'offline', at: new Date().toISOString(), details: {} }
  integrityQueue('a', 'attempt', storage).add(event)
  assert.deepEqual(integrityQueue('b', 'attempt', storage).read(), [])
  const restored = integrityQueue('a', 'attempt', storage)
  assert.deepEqual(restored.read(), [event])
  restored.acknowledge([randomUUID()]); assert.equal(restored.read().length, 1)
  restored.acknowledge([event.id]); assert.equal(restored.read().length, 0)
  const expired = integrityQueue('a', 'expired', storage, new Date(Date.now() - 1).toISOString())
  expired.add(event); assert.equal(expired.read().length, 0)
  assert.throws(() => restored.add({ ...event, details: { image: 'not allowed' } }), /Некоректна/)
})

test('phone sightings survive brief misses, while weak isolated detections do not become reports', () => {
  const filter = new PhoneObservationFilter()
  assert.equal(filter.observe(0.45, 0).record, false)
  assert.equal(filter.observe(0, 1000).record, false)
  assert.equal(filter.observe(0.51, 2000).record, false)
  assert.equal(filter.observe(0, 3000).record, false)
  const repeated = filter.observe(0.46, 4000)
  assert.deepEqual(repeated, { record: true, confidence: 0.51, duration_seconds: 4, observations: 3 })
  assert.equal(filter.observe(0.9, 5000).record, false, 'cooldown bounds journal size')
  assert.equal(filter.observe(0.7, 64000).record, true)
  const intermittent = new PhoneObservationFilter()
  assert.equal(intermittent.observe(0.67, 0).record, true, 'the strong sighting shown in the UI must not silently disappear')
  intermittent.observe(0, 2000)
  assert.equal(intermittent.observe(0.67, 4000).record, false)
  const isolated = new PhoneObservationFilter()
  for (const at of [0, 14000, 28000]) assert.equal(isolated.observe(0.45, at).record, false)
  for (const score of [NaN, Infinity, 1.1, -1, 0.39]) assert.equal(new PhoneObservationFilter().observe(score, 0).record, false)
  const relaxed = new PhoneObservationFilter()
  assert.equal(relaxed.observe(0.72, 0, true).record, false)
  assert.equal(relaxed.observe(0.45, 2000, true).record, false)
  assert.equal(relaxed.observe(0.46, 4000, true).record, false)
  assert.equal(relaxed.observe(0.48, 6000, true).record, true)
  assert.equal(new PhoneObservationFilter().observe(0.85, 0, true).record, true)
})

test('detail views stay inside the frame and retain context around small objects', () => {
  assert.notDeepEqual(phoneDetailRegion(0), phoneDetailRegion(1))
  for (const box of [{ x: 0.99, y: 0.99, width: 0.02, height: 0.1 }, { x: -0.2, y: -0.2, width: 0.02, height: 0.05 }, { x: 0, y: 0, width: 1, height: 1 }]) {
    const crop = phoneDetailRegion(0, box)
    assert.ok(crop.x >= 0 && crop.y >= 0 && crop.x + crop.width <= 1 && crop.y + crop.height <= 1)
    assert.ok(crop.width >= 0.4 && crop.height >= 0.5)
  }
})

test('journal delivery retries offline, preserves events arriving in flight, and works after submission', async () => {
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
  const queue = integrityQueue('student', 'phone-attempt', storage)
  const event = () => ({ id: randomUUID(), kind: 'phone_visible', at: new Date().toISOString(), details: { model: INTEGRITY_MODEL, confidence: 0.7, observations: 1, duration_seconds: 0 } })
  const first = event(); queue.add(first)
  const offline = integritySender(queue, async () => { throw Error('offline') })
  await assert.rejects(offline.flush(), /offline/)
  assert.equal(queue.read().length, 1)
  let acknowledge, calls = 0
  const sender = integritySender(queue, async events => { calls++; assert.deepEqual(events, [first]); return new Promise(resolve => { acknowledge = resolve }) })
  const sending = sender.flush()
  assert.equal(sender.flush(), sending)
  const second = event(); queue.add(second)
  acknowledge({ integrity_ack: true })
  assert.equal(await sending, 1)
  assert.equal(calls, 1)
  assert.deepEqual(queue.read(), [second])
  const unacknowledged = integritySender(queue, async () => ({}))
  await assert.rejects(unacknowledged.flush(), /NOT_ACKNOWLEDGED/)
  const restored = integrityQueue('student', 'phone-attempt', storage)
  const afterSubmit = integritySender(restored, async events => { assert.deepEqual(events, [second]); return { integrity_ack: true } })
  assert.equal(await afterSubmit.flush(false), 0)
  assert.equal(queue.read().length, 0)
})
