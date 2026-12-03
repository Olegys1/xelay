import test from 'node:test'
import assert from 'node:assert/strict'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
test('local examples add company and school conversations once and preserve edited records', () => {
  const records = new Map(), storage = { getItem: key => records.get(key) || null, setItem: (key, value) => records.set(key, value) }
  const load = teacherModuleLoader({ crypto: globalThis.crypto })
  const { ensureBusinessPreviewExamples } = load('src/lib/business/previewExamples.ts')
  const { LOCAL_WORKSPACE_KEY } = load('src/lib/opportunities/fixtures.ts')
  const now = Date.parse('2026-12-10T12:00:00Z')
  ensureBusinessPreviewExamples(storage, now)
  const state = JSON.parse(storage.getItem(LOCAL_WORKSPACE_KEY))
  const examples = state.applications.filter(item => item.id.startsWith('72000000'))
  assert.equal(examples.length, 5)
  assert.equal(examples.filter(item => item.resumeShared === false).length, 3)
  assert.ok(examples.every(item => item.messages.every(message => Date.parse(message.createdAt) < now)))
  examples[0].messages.push({ id: 'user-message', authorId: 'owner', body: 'Не перезаписувати', createdAt: new Date(now).toISOString() })
  state.companies[0].name = 'Назва, змінена користувачем'
  storage.setItem(LOCAL_WORKSPACE_KEY, JSON.stringify(state))
  const before = storage.getItem(LOCAL_WORKSPACE_KEY)
  ensureBusinessPreviewExamples(storage, now + 86400000)
  assert.equal(storage.getItem(LOCAL_WORKSPACE_KEY), before)
})
test('invalid existing local data is not overwritten by example seeding', () => {
  let value = 'invalid json', writes = 0
  const storage = { getItem: () => value, setItem: (key, next) => { writes++; value = next } }
  const load = teacherModuleLoader({ crypto: globalThis.crypto })
  load('src/lib/business/previewExamples.ts').ensureBusinessPreviewExamples(storage)
  assert.equal(writes, 0)
  assert.equal(value, 'invalid json')
})
