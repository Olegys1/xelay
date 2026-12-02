// Current React monitor, controlled camera/worker boundaries; no real device or production data.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { randomUUID } from 'node:crypto'
import ts from 'typescript'
import * as integrity from '../../src/lib/teachingIntegrity.ts'
import * as evidence from '../../src/lib/teachingIntegrityEvidence.ts'
import * as vision from '../../src/lib/teachingIntegrityVision.ts'

function harness({ snapshots = false, head_pose = false } = {}) {
  const policy = { ...integrity.MAXIMUM_INTEGRITY, head_pose, ...(snapshots ? { snapshots: true } : {}) }, stored = new Map(), pictures = []
  const evidenceApi = { ...evidence, browserEvidenceStore: { async all() { return [...stored.values()] }, async put(item) { stored.set(item.key, item) }, async remove(key) { stored.delete(key) } }, async encodeEvidenceFrame(frame) { frame.close(); return frame.exactBytes } }
  const cells = [], effects = [], timers = new Map(), values = new Map(), events = [], frames = []
  let index = 0, dirty = false, tree, clock = 0, sequence = 0, detector, offline = false
  let props = { test: { id: 'test', integrity: policy }, owner: 'student', attempt: null, onReady() {}, repository: { async mutate(action, payload) { if(action === 'integrity_snapshot') { assert.ok(events.some(e => e.id === payload.event_id)); if(offline) throw Error('offline'); pictures.push(payload); return { integrity_snapshot_ack: true } }; assert.equal(action, 'record_integrity'); if (offline) throw Error('offline'); events.push(...payload.events); return { integrity_ack: true } } } }
  const same = (a, b) => a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
  const hooks = {
    useState(initial) { const i = index++; if (!cells[i]) cells[i] = { value: initial, set(next) { const value = typeof next === 'function' ? next(this.value) : next; if (!Object.is(value, this.value)) { this.value = value; dirty = true } } }; return [cells[i].value, cells[i].set.bind(cells[i])] },
    useRef(value) { return cells[index++] ??= { current: value } },
    useCallback(callback, deps) { const i = index++; if (!cells[i] || !same(cells[i].deps, deps)) cells[i] = { deps, callback }; return cells[i].callback },
    useEffect(callback, deps) { const i = index++; if (!cells[i] || !same(cells[i].deps, deps)) { const previous = cells[i]; cells[i] = { deps, cleanup: previous?.cleanup }; effects.push(() => { previous?.cleanup?.(); cells[i].cleanup = callback() }) } },
  }
  const nodes = node => !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(nodes) : [node, ...nodes(node.props?.children)]
  const text = node => node == null || typeof node === 'boolean' ? '' : typeof node !== 'object' ? String(node) : Array.isArray(node) ? node.map(text).join(' ') : text(node.props?.children)
  const jsx = (type, props) => ({ type, props: props || {} })
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
  const window = { setTimeout: (fn, delay) => { const id = ++sequence; timers.set(id, { fn, at: clock + delay }); return id }, setInterval: (fn, delay) => { const id = ++sequence; timers.set(id, { fn, at: clock + delay, interval: delay }); return id }, clearTimeout: id => timers.delete(id), clearInterval: id => timers.delete(id), addEventListener() {}, removeEventListener() {} }
  const video = { srcObject: null, readyState: 0, currentTime: 0, play: async () => {} }
  class Worker { constructor() { detector = this } postMessage(data) { if (data.type === 'frame') frames.push({ at: clock, videoTime: video.currentTime }) } terminate() {} }
  const imports = { react: hooks, '../../lib/teachingIntegrityEvidence': evidenceApi, 'react/jsx-runtime': { jsx, jsxs: jsx }, '../../lib/teachingIntegrity': integrity, '../../lib/teachingIntegrityVision': vision, '../../lib/teachingIntegrity.worker.ts?worker-url': { default: 'test-worker' }, './teaching-integrity.css': {} }
  const module = { exports: {} }
  const source = readFileSync(new URL('../../src/components/teaching/TeachingIntegrityMonitor.tsx', import.meta.url), 'utf8')
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    module, exports: module.exports, require: name => { assert.ok(Object.hasOwn(imports, name), name); return imports[name] }, window, document: { addEventListener() {}, removeEventListener() {} }, localStorage: storage, navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }], getVideoTracks: () => [{ addEventListener() {} }] }) } }, Worker, createImageBitmap: async () => ({ close() {} }), performance: { now: () => clock }, crypto: { randomUUID }, Date, DOMException, clearInterval: window.clearInterval, clearTimeout: window.clearTimeout, Element: class {}, console,
  })
  const render = () => {
    for (let pass = 0; pass < 25; pass++) {
      index = 0; dirty = false; tree = module.exports.TeachingIntegrityMonitor(props)
      for (const node of nodes(tree)) if (node.type === 'video') node.props.ref.current = video
      effects.splice(0).forEach(effect => effect())
      if (!dirty) return
    }
    throw Error('Monitor did not settle')
  }
  const settle = async () => { for (let pass = 0; pass < 15; pass++) { await Promise.resolve(); render() } }
  render()
  return {
    events, values, frames, pictures, stored,
    videoFrame() { video.readyState = 2; video.currentTime += 1 / 15 },
    async camera() { nodes(tree).find(node => node.type === 'input').props.onChange({ target: { checked: true } }); render(); nodes(tree).find(node => node.type === 'button').props.onClick(); await settle(); detector.onmessage({ data: { type: 'ready', headStatus: head_pose ? 'ready' : 'off' } }); await settle() },
    async start() { props = { ...props, attempt: { id: 'attempt', test_id: 'test', status: 'in_progress', expires_at: new Date(Date.now() + 3600000).toISOString(), integrity_summary: { policy } } }; await settle() },
    async observe(score, evidenceFrame, extra = {}) { detector.onmessage({ data: { type: 'observation', phone: score, evidenceFrame, people: 1, blocked: false, elapsed: 100, ...extra } }); await settle() },
    async tick(ms) { clock += ms; for (const [id, timer] of [...timers]) if (timer.at <= clock) { if (timer.interval) timer.at = clock + timer.interval; else timers.delete(id); timer.fn() } await settle() },
    async submit() { props = { ...props, attempt: { ...props.attempt, status: 'submitted' } }; await settle() },
    set offline(value) { offline = value },
    get text() { return text(tree) },
    unmount() { cells.forEach(cell => cell?.cleanup?.()) },
  }
}

test('one weak frame is preserved immediately as uncertain, and a later strong frame is not suppressed', async () => {
  const h = harness({ snapshots: true }), frame = label => ({ exactBytes: btoa(label), close() {} })
  try {
    await h.camera(); await h.start()
    await h.observe(0.28, frame('weak-first')); await h.tick(250)
    assert.equal(h.events.filter(e => e.kind === 'phone_uncertain').length, 1)
    assert.equal(h.events.filter(e => e.kind === 'phone_visible').length, 0)
    assert.equal(h.pictures[0].jpeg, btoa('weak-first'))
    await h.observe(0.82, frame('strong-next')); await h.tick(250)
    assert.equal(h.events.filter(e => e.kind === 'phone_visible').length, 1)
    assert.equal(h.pictures[1].jpeg, btoa('strong-next'))
    assert.equal(h.pictures.length, 2)
  } finally { h.unmount() }
})

test('only a sustained fresh head turn creates a review event and its frame; a crop does not imply absence', async () => {
  const h = harness({ snapshots: true, head_pose: true })
  const turn = { headChecked: true, headStatus: 'ready', pose: { yaw: 45, pitch: 0, turned: true }, people: undefined }
  try {
    await h.camera(); await h.start()
    for (let i = 0; i < 6; i++) {
      await h.observe(0, { exactBytes: btoa('head-' + i), close() {} }, turn)
      await h.tick(500)
    }
    assert.equal(h.events.filter(e => e.kind === 'head_turned').length, 1)
    assert.equal(h.events.some(e => e.kind === 'person_absent'), false)
    assert.equal(h.pictures[0].jpeg, btoa('head-5'))
    assert.equal(h.events.find(e => e.kind === 'head_turned').details.model, vision.HEAD_MODEL)
  } finally { h.unmount() }
})

test('a camera phone sighting reaches the journal without waiting for a heartbeat', async () => {
  const h = harness()
  try {
    await h.camera(); await h.observe(0.8)
    assert.equal(h.events.length, 0, 'preflight must not record the camera')
    await h.start(); await h.observe(0.7)
    assert.match(h.text, /Спостереження про телефон додано/)
    await h.tick(250)
    assert.equal(h.events.filter(e => e.kind === 'phone_visible').length, 1)
    assert.equal(h.events.find(e => e.kind === 'phone_visible').details.model, vision.INTEGRITY_MODEL)
    assert.match(h.text, /Журнал збережено на сервері/)
    await h.tick(1000); await h.observe(0)
    assert.match(h.text, /В останньому кадрі телефон не розпізнано/)
    assert.match(h.text, /Спостереження про телефон додано/, 'latest miss does not erase recorded sighting')
  } finally { h.unmount() }
})

test('a brief strong sighting on a fresh frame is saved without a half-second idle gap or a frame backlog', async () => {
  const h = harness()
  try {
    await h.camera(); await h.start(); h.videoFrame(); await h.tick(40)
    assert.equal(h.frames.length, 1)
    h.videoFrame(); await h.tick(100)
    assert.equal(h.frames.length, 1, 'a busy worker must not accumulate frames')
    await h.observe(0)
    h.videoFrame(); await h.tick(160)
    assert.equal(h.frames.length, 2, 'take the next fresh frame before the former 500 ms idle pause')
    assert.equal(h.frames[1].at - h.frames[0].at, 260)
    await h.tick(100); await h.observe(0.8)
    h.videoFrame(); await h.tick(250); await h.tick(100); await h.observe(0)
    assert.equal(h.events.filter(event => event.kind === 'phone_visible').length, 1)
    assert.match(h.text, /Найдовший інтервал/)
    assert.match(h.text, /Спостереження про телефон додано/)
    const captured = h.frames.length
    await h.tick(1000)
    assert.equal(h.frames.length, captured, 'a frozen video frame must not count as a new observation')
    await h.submit(); h.videoFrame(); await h.tick(1000)
    assert.equal(h.frames.length, captured, 'camera analysis stops after submission')
  } finally { h.unmount() }
})

test('offline phone event remains queued after submission and is delivered on retry', async () => {
  const h = harness()
  try {
    await h.camera(); await h.start(); h.offline = true
    await h.observe(0.8); await h.tick(250)
    assert.match(h.text, /ще не синхронізовано/)
    await h.submit()
    assert.ok(h.values.size > 0)
    h.offline = false; await h.tick(15000)
    assert.equal(h.events.filter(e => e.kind === 'phone_visible').length, 1)
    assert.equal(h.values.size, 0)
    assert.match(h.text, /Журнал збережено на сервері/)
  } finally { h.unmount() }
})

test('only an opted-in active event queues its exact frame, after event acknowledgement, including offline submission', async () => {
  const h = harness({ snapshots: true }), closed = []
  const frame = label => ({ exactBytes: btoa(label), close() { closed.push(label) } })
  try {
    await h.camera(); await h.observe(0.8, frame('preflight'))
    assert.equal(h.stored.size, 0)
    await h.start(); await h.observe(0.24, frame('below-threshold'))
    assert.equal(h.stored.size, 0)
    h.offline = true; await h.tick(100); await h.observe(0.8, frame('observed-frame'))
    await h.tick(250)
    assert.equal(h.pictures.length, 0)
    assert.equal([...h.stored.values()][0].jpeg, btoa('observed-frame'))
    await h.submit(); h.offline = false; await h.tick(15000)
    assert.equal(h.pictures.length, 1)
    assert.equal(h.pictures[0].jpeg, btoa('observed-frame'))
    assert.equal([...h.stored.values()][0].jpeg, undefined)
    assert.deepEqual(closed, ['preflight', 'below-threshold', 'observed-frame'])
  } finally { h.unmount() }
})
