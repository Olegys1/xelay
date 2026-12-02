// Loopback-only fixture. Real components and SQL; no production Auth or data.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { createPreviewServer } from './build/local-preview.mjs'
import { managedSebFixture } from './security/teaching-managed-seb-fixture.mjs'
import { sebConfiguration, sebSecret, sebHash } from '../server/teachingSeb.ts'
import { MAXIMUM_INTEGRITY } from '../src/lib/teachingIntegrity.ts'
const root = fileURLToPath(new URL('../', import.meta.url)), directory = path.join(root, '.integrity-preview.local'), port = Number(process.env.XELAY_INTEGRITY_PREVIEW_PORT || 3196)
const origin = 'http://127.0.0.1:' + port, bearer = 'local-' + sebSecret()
await mkdir(directory, { recursive: true })
await build({ entryPoints: [path.join(root, 'server/teachingSebHandler.ts')], bundle: true, platform: 'node', format: 'esm', outfile: path.join(directory, 'handler.mjs') })
const { createSebHandler } = await import(pathToFileURL(path.join(directory, 'handler.mjs')).href)
await build({ entryPoints: [path.join(root, 'server/teachingIntegrityEvidence.ts')], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: path.join(directory, 'evidence.mjs') })
const { saveIntegrityEvidence, readIntegrityEvidence, cleanIntegrityEvidence } = await import(pathToFileURL(path.join(directory, 'evidence.mjs')).href)
const fx = await managedSebFixture()
await fx.db.exec(await readFile(path.join(root, 'supabase/migrations/20261130092030_teaching_exam_integrity.sql'), 'utf8'))
const teacherSession = randomUUID()
await fx.db.query('insert into auth.sessions(id,user_id) values($1,$2)', [teacherSession, fx.ids.owner])
const teacherClaims = { sub: fx.ids.owner, session_id: teacherSession, role: 'authenticated', aal: 'aal2' }
const images = new Map()
const imageStorage = {
  async put(key, bytes) { if (images.has(key) && !images.get(key).equals(bytes)) throw Error('TEST_CONFLICT'); images.set(key, Buffer.from(bytes)) },
  async get(key) { if (!images.has(key)) throw Error('TEST_INTEGRITY_EXPIRED'); return Buffer.from(images.get(key)) },
  async remove(keys) { keys.forEach(key => images.delete(key)) },
}
async function evidenceService(action, data) {
  await fx.db.exec(`set role service_role; select set_config('request.jwt.claims','{"role":"service_role"}',false)`)
  try { return (await fx.db.query('select public.xelay_teaching_snapshot_service($1,$2::jsonb) result', [action, JSON.stringify(data)])).rows[0].result }
  finally { await fx.db.exec('reset role; reset "request.jwt.claims"') }
}
let testId, quickSession, generation = 0, queue = Promise.resolve()
const settingsKeys = ['testing_mode', 'exam_launch', 'exam_exit_policy', 'exam_exit_code', 'integrity', 'require_access_code', 'restrict_tab_switch', 'discourage_capture', 'restrict_copy', 'allow_skip', 'allow_return', 'allow_external_links']
const pick = value => Object.fromEntries(settingsKeys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]))
async function newTest(settings = {}) {
  const created = await fx.createTest({ title: 'Пробний тест ' + (++generation), description: 'Два вигадані завдання. Лише на цьому ноутбуці.', testing_mode: 'exam', exam_launch: 'managed', exam_exit_policy: 'teacher_code', integrity: { ...MAXIMUM_INTEGRITY, snapshots: true, head_pose: true }, require_access_code: false, shuffle_questions: false, shuffle_answers: false, duration_seconds: 1200, variants: [], ...pick(settings) })
  testId = created.definition.id; quickSession = undefined
}
await newTest()
async function state() {
  return { testId, userId: fx.ids.studentA, ownerId: fx.ids.owner, groupId: fx.groups[0], ...(await fx.testDetail(fx.ids.owner, testId)) }
}
async function quickRequest(action, payload) {
  const mode = (await fx.db.query('select mode from teaching_exam_private.settings where test_id=$1', [testId])).rows[0]?.mode
  if (mode !== 'exam') {
    await fx.db.exec('set role authenticated')
    await fx.db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify(fx.claims)])
    await fx.db.query("select set_config('request.headers',$1,false)", [JSON.stringify({ 'x-xelay-test-device': 'a'.repeat(64) })])
    try {
      const scoped = { ...payload, id: testId, expected_user_id: fx.ids.studentA, ...(action !== 'record_tab_exit' ? { group_id: fx.groups[0] } : {}) }
      const result = action === 'detail' ? await fx.db.query('select public.xelay_teaching_test($1) result', [testId]) : await fx.db.query('select public.xelay_teaching_test_mutate($1,$2::jsonb) result', [action, JSON.stringify(scoped)])
      return result.rows[0].result
    } finally { await fx.db.exec('reset role; reset "request.headers"; reset "request.jwt.claims"') }
  }
  if (!quickSession) {
    const ticket = sebSecret(), ticketHash = sebHash(ticket), sessionHash = sebHash(sebSecret())
    const setup = await fx.control('prepare', { claims: fx.claims, test_id: testId, group_id: fx.groups[0], ticket_hash: ticketHash })
    const { settings, configKey } = sebConfiguration(origin, ticket, setup.quit_code, setup.exit_policy, sebSecret(), setup.integrity?.camera)
    await fx.control('configure', { ticket_hash: ticketHash, configuration: settings, config_key: configKey })
    const url = origin + '/api/teaching-seb?t=1&h=local-preview'
    quickSession = { device: 'a'.repeat(64), url, proof: sebHash(url + configKey), session_hash: sessionHash }
    await fx.control('redeem', { ...quickSession, ticket_hash: ticketHash })
  }
  return fx.control('request', { ...quickSession, action, payload })
}
const nativeHandler = createSebHandler({ origin, authenticate: async req => {
  if (req.headers.authorization !== 'Bearer ' + bearer) throw Error('TEST_FORBIDDEN')
  return fx.claims
}, control: fx.control, evidence: { service: evidenceService, storage: imageStorage } })
await writeFile(path.join(directory, 'index.html'), '<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Xelay · Перевірка захисту тесту</title></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/teaching-integrity.tsx"></script></body></html>')
const virtual = '\0integrity-local-auth'
const server = await createPreviewServer({ root, port, spa: true, htmlPath: path.join(directory, 'index.html'), fixture: {
  resolveId(source, importer) {
    if (!importer || !source.startsWith('.')) return null
    const file = path.resolve(path.dirname(importer.split('?')[0]), source).replaceAll('\\', '/')
    return ['src/lib/supabase', 'src/lib/supabase.ts'].some(item => file === path.join(root, item).replaceAll('\\', '/')) ? virtual : null
  },
  load(id) {
    if (id !== virtual) return null
    return 'export const supabase={auth:{getSession:async()=>({data:{session:{access_token:' + JSON.stringify(bearer) + '}}}),mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:"aal1",nextLevel:"aal1"}})}},rpc:async(name)=>{if(name!=="xelay_teaching_seb_exit_code")throw Error("LOCAL_PREVIEW_ONLY");const r=await fetch("/__integrity",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"exit_code",teacher:true})});const data=await r.json();return r.ok?{data,error:null}:{data:null,error:data}}};'
  },
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      res.setHeader('Content-Security-Policy', req.url?.startsWith('/assets/teachingIntegrity.worker.ts-') ? "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'" : "connect-src 'self'; object-src 'none'; frame-src 'none'")
      const route = req.url?.split('?')[0]
      if (route !== '/__integrity' && route !== '/api/teaching-seb') { if (route?.startsWith('/api/')) { res.statusCode = 403; res.end(); return }; return next() }
      res.setHeader('Cache-Control', 'no-store')
      res.status = code => { res.statusCode = code; return res }
      res.json = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)) }
      res.send = value => res.end(value)
      let raw = ''
      for await (const chunk of req) { raw += chunk; if (raw.length > 250000) return res.status(413).json({ error: 'TOO_LARGE' }) }
      // All fixture actors share one connection; serialize to prevent role bleed.
      const run = queue.then(async () => {
        if (route === '/api/teaching-seb') { req.body = raw; return nativeHandler(req, res) }
        if (req.method === 'GET') return res.json(await state())
        if (req.method !== 'POST' || req.headers.origin !== origin) return res.status(403).json({ error: 'LOCAL_PREVIEW_ONLY' })
        const body = JSON.parse(raw)
        await cleanIntegrityEvidence(evidenceService, imageStorage)
        if (body.action === 'integrity_snapshot') return res.json(await saveIntegrityEvidence(body.payload, quickRequest,
          (action, data) => evidenceService(action, { ...quickSession, ...data }), imageStorage))
        if (body.action === 'integrity_snapshot_view' && body.teacher) return res.json(await readIntegrityEvidence(teacherClaims, body.payload, evidenceService, imageStorage))
        if (body.action === 'new_test') { await newTest(body.payload || {}); return res.json(await state()) }
        if (body.action === 'save_settings') {
          const before = await fx.testDetail(fx.ids.owner, testId)
          if (before.attempts?.length) throw Error('TEST_IMMUTABLE')
          await fx.stage(testId, pick(body.payload || {}))
          const saved = await fx.publish(testId)
          testId = saved.detail.test.id; quickSession = undefined
          return res.json(await state())
        }
        if (body.action === 'exit_code' && body.teacher) return res.json(await fx.rpc(fx.ids.owner, 'xelay_teaching_seb_exit_code', [testId]))
        const result = body.teacher
          ? await fx.testMutate(fx.ids.owner, body.action, { ...body.payload, id: testId, expected_user_id: fx.ids.owner })
          : await quickRequest(body.action, body.payload || {})
        res.json(result)
      })
      queue = run.catch(error => { if (!res.writableEnded) res.status(400).json({ error: error.message }) })
      await queue
    })
  }
} })
await server.listen()
console.log('Local integrity preview: ' + origin + '/.integrity-preview.local/index.html')
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void server.close().then(() => fx.close()).finally(() => process.exit(0)))
