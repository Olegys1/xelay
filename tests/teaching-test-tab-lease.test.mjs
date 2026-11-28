import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { acquireTeachingTestTab } from '../src/lib/teachingTestTabLease.ts'

async function stateOf(scope, locks = navigator.locks) {
  let release
  const state = await new Promise(resolve => {
    release = acquireTeachingTestTab(locks, scope, value => {
      if (value !== 'checking') resolve(value)
    })
  })
  return { state, release }
}

test('real lock manager admits one concurrent view and permits reopening after release', async () => {
  const scope = crypto.randomUUID()
  const [a, b] = await Promise.all([stateOf(scope), stateOf(scope)])
  try {
    assert.deepEqual([a.state, b.state].sort(), ['busy', 'owned'])
  } finally { a.release(); b.release() }
  await delay(0)
  const reopened = await stateOf(scope)
  try { assert.equal(reopened.state, 'owned') } finally { reopened.release() }
})

test('different student scopes do not block each other', async () => {
  const a = await stateOf(crypto.randomUUID()), b = await stateOf(crypto.randomUUID())
  try { assert.equal(a.state, 'owned'); assert.equal(b.state, 'owned') }
  finally { a.release(); b.release() }
})

test('unmount before asynchronous acquisition suppresses stale updates and releases ownership', async () => {
  const scope = crypto.randomUUID(), states = []
  const deferredLocks = { request: (...args) => Promise.resolve().then(() => navigator.locks.request(...args)) }
  const release = acquireTeachingTestTab(deferredLocks, scope, value => states.push(value))
  release()
  await delay(0)
  assert.deepEqual(states, ['checking'])
  const next = await stateOf(scope)
  try { assert.equal(next.state, 'owned') } finally { next.release() }
})

test('missing or failed lock support prevents mounting a live attempt', async () => {
  assert.equal((await stateOf('test', null)).state, 'unavailable')
  assert.equal((await stateOf('')).state, 'unavailable')
  assert.equal((await stateOf('test', { request: async () => { throw new Error('unavailable') } })).state, 'unavailable')
})
