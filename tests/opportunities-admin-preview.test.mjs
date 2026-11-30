import test from 'node:test'
import assert from 'node:assert/strict'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'

const load = teacherModuleLoader({
  crypto: globalThis.crypto,
  localStorage: { getItem() { throw Error('Persistent storage forbidden') }, setItem() { throw Error('Persistent storage forbidden') } },
  indexedDB: { open() { throw Error('Persistent files forbidden') } },
})
const { createAdminStudentPreviewRepository: preview } = load('src/lib/opportunities/adminStudentPreview.ts')
const { LOCAL_ACTORS } = load('src/lib/opportunities/fixtures.ts')

test('admin student preview has no admin capabilities or live workspace data', async () => {
  for (const role of ['student', 'company', 'school']) assert.throws(() => preview(LOCAL_ACTORS[role], true), /адміністратору/)
  const repo = preview(LOCAL_ACTORS.admin, true), state = await repo.load()
  assert.equal(state.actor.role, 'student')
  assert.notEqual(state.actor.id, LOCAL_ACTORS.admin.id)
  assert.equal(state.resumeReview.status, 'approved')
  assert.ok(state.opportunities.length > 0)
  assert.equal(state.resumeQueue.length, 0)
  assert.equal(state.candidateResumes.length, 0)
  assert.equal(state.orders.length, 0)
  assert.equal(state.audit.length, 0)
  await assert.rejects(repo.execute({ type: 'settings.save', settings: { ...state.settings, enabled: false } }), /адміністратору/)
})

test('demo saves and messages remain within one disposable preview', async () => {
  const first = preview(LOCAL_ACTORS.admin, true), second = preview(LOCAL_ACTORS.admin, true)
  const initial = await first.load(), untouched = await second.load()
  const id = initial.opportunities.find(o => !initial.savedIds.includes(o.id)).id
  await first.execute({ type: 'saved.toggle', id })
  assert.ok((await first.load()).savedIds.includes(id))
  assert.equal((await second.load()).savedIds.includes(id), false)
  const application = initial.applications[0]
  await first.execute({ type: 'application.message', id: application.id, body: 'Only a preview message' })
  assert.equal((await first.load()).applications[0].messages.at(-1).body, 'Only a preview message')
  assert.equal((await second.load()).applications[0].messages.length, untouched.applications[0].messages.length)
  assert.equal((await preview(LOCAL_ACTORS.admin, true).load()).savedIds.includes(id), false)
})

test('new student example preserves the real approval gate', async () => {
  const repo = preview(LOCAL_ACTORS.admin, false), state = await repo.load()
  assert.equal(state.opportunities.length, 0)
  assert.equal(state.companies.length, 0)
  assert.equal(state.resumeReview.approvedResume, null)
  await assert.rejects(repo.execute({ type: 'saved.toggle', id: '30000000-0000-4000-8000-000000000001' }), /схвалення/)
})
