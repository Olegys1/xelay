import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { build } from 'esbuild'
import { createCanvas } from '@napi-rs/canvas'
import { managedSebFixture } from './teaching-managed-seb-fixture.mjs'
import { MAXIMUM_INTEGRITY } from '../../src/lib/teachingIntegrity.ts'
import { evidenceOutbox, EVIDENCE_LIMIT } from '../../src/lib/teachingIntegrityEvidence.ts'
import { sebConfiguration, sebHash, sebSecret } from '../../server/teachingSeb.ts'

const built = await build({ entryPoints: [new URL('../../server/teachingIntegrityEvidence.ts', import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1')], bundle: true, packages: 'external', platform: 'node', format: 'esm', write: false, logLevel: 'silent' })
const moduleUrl = new URL('../../.tool-cache/integrity-evidence-tests.mjs', import.meta.url)
await mkdir(new URL('../../.tool-cache/', import.meta.url), { recursive: true })
await writeFile(moduleUrl, built.outputFiles[0].text)
const { saveIntegrityEvidence, readIntegrityEvidence, cleanIntegrityEvidence } = await import(moduleUrl.href)
const canvas = createCanvas(96, 64), context = canvas.getContext('2d')
context.fillStyle = '#cbd5e1'; context.fillRect(0, 0, 96, 64); context.fillStyle = '#172554'; context.fillText('LOCAL QA', 8, 30)
const jpeg = canvas.toBuffer('image/jpeg').toString('base64')
function memory() {
  const values = new Map()
  return { values, async all() { return structuredClone([...values.values()]) }, async put(item) { values.set(item.key, structuredClone(item)) }, async remove(key) { values.delete(key) } }
}
test('snapshot outbox survives refresh and offline delivery, scopes owners, bounds count and removes acknowledged bytes', async () => {
  const store = memory(), deadline = new Date(Date.now() + 100000).toISOString()
  const q = evidenceOutbox(store, 'owner', 'attempt', 'test', deadline)
  for (let i = 0; i < EVIDENCE_LIMIT; i++) assert.equal(await q.add('event' + i, jpeg), true)
  assert.equal(await q.add('extra', jpeg), false)
  await assert.rejects(q.flush(async () => { throw Error('offline') }), /offline/)
  const restored = evidenceOutbox(store, 'owner', 'attempt', 'test', deadline)
  await evidenceOutbox(store, 'other', 'attempt', 'test', deadline).flush(async () => assert.fail('foreign owner'))
  const received = []
  await restored.flush(async item => received.push(item.event))
  assert.equal(received.length, EVIDENCE_LIMIT)
  assert.ok([...store.values.values()].every(item => item.sent && !item.jpeg))
  assert.equal(await restored.add('25th', jpeg), false, 'refresh and ack must not reset the quota')
  await restored.flush(async () => assert.fail('already acknowledged'))
  for (const item of store.values.values()) item.expires = Date.now() - 1
  await restored.flush(async () => assert.fail('expired'))
  assert.equal(store.values.size, 0)
})

test('private event snapshots: verified upload, immutable retry, exact teacher scope, 2FA and seven-day expiry', async t => {
  const fx = await managedSebFixture(); t.after(() => fx.close())
  await fx.db.exec(await readFile(new URL('../../supabase/migrations/20261130092030_teaching_exam_integrity.sql', import.meta.url), 'utf8'))
  const { db, ids, groups, claims, control } = fx
  async function service(action, data) {
    await db.exec(`set role service_role; select set_config('request.jwt.claims','{"role":"service_role"}',false)`)
    try { return (await db.query('select public.xelay_teaching_snapshot_service($1,$2::jsonb) result', [action, JSON.stringify(data)])).rows[0].result }
    finally { await db.exec('reset role; reset "request.jwt.claims"') }
  }
  const images = new Map(), storage = {
    async put(path, bytes) { if (images.has(path)) assert.deepEqual(images.get(path), bytes); images.set(path, Buffer.from(bytes)) },
    async get(path) { assert.ok(images.has(path)); return images.get(path) },
    async remove(paths) { paths.forEach(path => images.delete(path)) },
  }
  const created = await fx.createTest({ testing_mode: 'exam', exam_launch: 'managed', integrity: { ...MAXIMUM_INTEGRITY, snapshots: true, head_pose: true }, require_access_code: false, variants: [], shuffle_questions: false, shuffle_answers: false })
  const id = created.definition.id, ticket = sebSecret(), sessionHash = sebHash(sebSecret())
  const setup = await control('prepare', { claims, test_id: id, group_id: groups[0], ticket_hash: sebHash(ticket) })
  const { settings, configKey } = sebConfiguration('https://example.com', ticket, setup.quit_code, setup.exit_policy, sebSecret(), true)
  await control('configure', { ticket_hash: sebHash(ticket), configuration: settings, config_key: configKey })
  const url = 'https://example.com/api/teaching-seb?t=1&h=fixture', common = { device: 'a'.repeat(64), url, proof: sebHash(url + configKey), session_hash: sessionHash }
  await control('redeem', { ...common, ticket_hash: sebHash(ticket) })
  const request = (action, payload) => control('request', { ...common, action, payload })
  const commit = (action, data) => service(action, { ...common, ...data })
  await assert.rejects(request('start', { integrity_notice: 'v1', integrity_camera_ready: true }), /PREFLIGHT_REQUIRED/)
  await assert.rejects(request('start', { integrity_notice: 'v2', integrity_camera_ready: true }), /PREFLIGHT_REQUIRED/)
  let state = await request('start', { integrity_notice: 'v3', integrity_camera_ready: true })
  const attempt = state.attempt.id, deadline = state.attempt.expires_at, question = state.attempt.current_question
  const identity = { id, attempt_id: attempt, expected_user_id: ids.studentA }
  // Synthetic historical timestamps exercise the per-attempt and temporal quota without sleeping.
  await db.query("update teaching_test_attempts set started_at=now()-interval '30 minutes' where id=$1", [attempt])
  const event = randomUUID(), at = new Date(Date.now() - 25 * 60000).toISOString()
  await request('record_integrity', { ...identity, events: [{ id: event, kind: 'phone_visible', at, details: { confidence: 0.8 } }] })
  const payload = { ...identity, event_id: event, jpeg }
  assert.deepEqual(await saveIntegrityEvidence(payload, request, commit, storage), { integrity_snapshot_ack: true })
  assert.deepEqual(await saveIntegrityEvidence(payload, request, commit, storage), { integrity_snapshot_ack: true })
  assert.equal(images.size, 1)
  await assert.rejects(request('integrity_snapshot_commit', { ...identity, event_id: event, sha256: sebHash(Buffer.from(jpeg, 'base64')), size: Buffer.from(jpeg, 'base64').length }), /FORBIDDEN/)
  await assert.rejects(saveIntegrityEvidence({ ...payload, event_id: randomUUID() }, request, commit, storage), /EVENT_REQUIRED/)
  await assert.rejects(saveIntegrityEvidence({ ...payload, expected_user_id: ids.studentB }, request, commit, storage), /FORBIDDEN/)
  await assert.rejects(saveIntegrityEvidence({ ...payload, jpeg: Buffer.from('<html>no</html>').toString('base64') }, request, commit, storage))
  const stored = (await db.query('select * from teaching_exam_private.integrity_snapshots')).rows[0]
  assert.equal(Number((await db.query('select extract(epoch from(x.expires_at-a.expires_at)) seconds from teaching_exam_private.integrity_snapshots x join teaching_test_attempts a on a.id=x.attempt_id limit 1')).rows[0].seconds), 7 * 86400)
  const staffClaims = {}
  for (const who of [ids.owner, ids.colleague, ids.studentA]) {
    const session = randomUUID(); await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [session, who])
    staffClaims[who] = { sub: who, session_id: session, role: 'authenticated', aal: 'aal2' }
  }
  const view = { id, attempt_id: attempt, event_id: event, expected_user_id: ids.owner }
  await assert.rejects(readIntegrityEvidence({ ...staffClaims[ids.owner], aal: 'aal1' }, view, service, storage), /MFA_REQUIRED/)
  await assert.rejects(readIntegrityEvidence(staffClaims[ids.studentA], { ...view, expected_user_id: ids.studentA }, service, storage), /FORBIDDEN/)
  await assert.rejects(readIntegrityEvidence(staffClaims[ids.colleague], { ...view, expected_user_id: ids.colleague }, service, storage), /FORBIDDEN/)
  assert.equal((await readIntegrityEvidence(staffClaims[ids.owner], view, service, storage)).integrity_snapshot.jpeg, jpeg)
  const report = await fx.testMutate(ids.owner, 'integrity_report', { ...identity, expected_user_id: ids.owner })
  assert.equal(report.integrity_report.events[0].snapshot, 'available')
  assert.equal(JSON.stringify(report).includes(jpeg), false)
  // Storage rejects even a deliberately broad pre-existing permissive policy.
  await db.exec("create policy evidence_test_broad on storage.objects for all to anon,authenticated using(true) with check(true)")
  await db.query('insert into storage.objects(bucket_id,name) values($1,$2)', ['xelay-exam-evidence', stored.storage_path])
  assert.equal((await fx.asUser(ids.owner, "select * from storage.objects where bucket_id='xelay-exam-evidence'")).rows.length, 0)
  await assert.rejects(fx.asUser(ids.studentA, "insert into storage.objects(bucket_id,name) values('xelay-exam-evidence','foreign.jpg')"), /row-level security/)
  for (const role of ['anon', 'authenticated', 'service_role']) assert.equal((await db.query("select has_table_privilege($1,'teaching_exam_private.integrity_snapshots','select') ok", [role])).rows[0].ok, false)
  for (let i = 1; i <= 24; i++) {
    const eventId = randomUUID()
    await request('record_integrity', { ...identity, events: [{ id: eventId, kind: i <= 12 ? (i === 6 ? 'head_turned' : 'phone_uncertain') : 'phone_visible', at: new Date(Date.parse(at) + i * 61000).toISOString(), details: {} }] })
    const operation = saveIntegrityEvidence({ ...payload, event_id: eventId }, request, commit, storage)
    if (i < 24) await operation; else await assert.rejects(operation, /INTEGRITY_LIMIT/)
    if (i === 12) {
      const extra = randomUUID()
      await request('record_integrity', { ...identity, events: [{ id: extra, kind: 'phone_uncertain', at: new Date(Date.parse(at) + i * 61000 + 31000).toISOString(), details: { confidence: 0.26 } }] })
      await assert.rejects(saveIntegrityEvidence({ ...payload, event_id: extra }, request, commit, storage), /INTEGRITY_LIMIT/)
      assert.equal(images.size, 13, 'uncertain images cannot consume the reserved stronger-observation slots')
    }
  }
  state = await request('save_answer', { attempt_id: attempt, version: state.attempt.version, question_id: question.id, answer: question.options[0].id })
  assert.equal(state.attempt.expires_at, deadline)
  await db.query("update teaching_exam_private.integrity_snapshots set expires_at=now()-interval '1 second',lease_until=now()-interval '1 second' where attempt_id=$1", [attempt])
  await assert.rejects(readIntegrityEvidence(staffClaims[ids.owner], view, service, storage), /EXPIRED/)
  await assert.rejects(cleanIntegrityEvidence(service, { ...storage, remove: async () => { throw Error('offline') } }), /offline/)
  assert.equal((await db.query('select count(*)::int n from teaching_exam_private.integrity_snapshots')).rows[0].n, 24)
  assert.equal(await cleanIntegrityEvidence(service, storage), 24)
  assert.equal(images.size, 0)
  assert.equal((await db.query('select answers from teaching_test_attempts where id=$1', [attempt])).rows[0].answers[question.id], question.options[0].id)
  assert.equal((await db.query('select count(*)::int n from teaching_grades')).rows[0].n, 0)
})
