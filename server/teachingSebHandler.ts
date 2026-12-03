import { SEB_COOKIE, sebConfiguration, sebEnvelope, sebFile, sebHash, sebSecret } from './teachingSeb.js'
import { readIntegrityEvidence, saveIntegrityEvidence, type EvidenceStorage } from './teachingIntegrityEvidence.js'

type Dependencies = {
  origin: string
  authenticate: (req: any) => Promise<Record<string, unknown>>
  control: (action: string, data: Record<string, unknown>) => Promise<any>
  evidence?: { service: (action: string, data: Record<string, unknown>) => Promise<any>; storage: EvidenceStorage }
}
export function createSebHandler({ origin, authenticate, control, evidence }: Dependencies) {
  return async (req: any, res: any) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const url = new URL(req.url || '', origin)
      if (url.origin !== origin) throw Error('TEST_FORBIDDEN')
      if (req.method === 'GET' && url.searchParams.get('op') === 'config') {
        const ticket = url.searchParams.get('ticket') || ''
        if (!/^[a-f0-9]{64}$/.test(ticket)) throw Error('TEST_INVALID_INPUT')
        const settings = await control('download', { ticket_hash: sebHash(ticket) })
        res.setHeader('Content-Type', 'application/seb')
        res.setHeader('Content-Disposition', 'attachment; filename="Xelay-exam.seb"')
        return res.status(200).send(sebFile(settings))
      }
      if (req.method !== 'POST') return res.status(405).json({ error: 'TEST_INVALID_INPUT' })
      if (req.headers.origin !== origin) throw Error('TEST_FORBIDDEN')
      const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
      if (!raw || Buffer.byteLength(raw) > 250000) throw Error('TEST_INVALID_INPUT')
      const input = JSON.parse(raw)
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('TEST_INVALID_INPUT')
      if (input.action === 'integrity_snapshot_view') {
        if (!evidence || Object.keys(input).some(k => !['action', 'payload'].includes(k))) throw Error('TEST_FORBIDDEN')
        return res.status(200).json(await readIntegrityEvidence(await authenticate(req), input.payload, evidence.service, evidence.storage))
      }
      if (input.action === 'prepare') {
        if (Object.keys(input).some(k => !['action', 'test_id', 'group_id'].includes(k))
          || !/^[a-f0-9-]{36}$/.test(input.test_id || '') || !/^[a-f0-9-]{36}$/.test(input.group_id || '')) throw Error('TEST_INVALID_INPUT')
        const claims = await authenticate(req)
        const ticket = sebSecret(), ticketHash = sebHash(ticket)
        const setup = await control('prepare', { claims, test_id: input.test_id, group_id: input.group_id, ticket_hash: ticketHash })
        const { settings, configKey } = sebConfiguration(origin, ticket, setup.quit_code, setup.exit_policy, sebSecret(), setup.integrity?.level === 'maximum' && setup.integrity.camera === true)
        await control('configure', { ticket_hash: ticketHash, configuration: settings, config_key: configKey })
        const download = `${origin}/api/teaching-seb?op=config&ticket=${ticket}`
        return res.status(200).json({ download_url: download, launch_url: download.replace(/^https:/, 'sebs:').replace(/^http:/, 'seb:'), expires_in: 300 })
      }
      const { body, url: proofUrl, proof } = sebEnvelope(req, origin)
      if (Object.keys(body).some(k => !['action', 'payload', 'device', 'ticket'].includes(k))) throw Error('TEST_INVALID_INPUT')
      const common = { device: body.device, url: proofUrl, proof }
      if (body.action === 'redeem') {
        if (!/^[a-f0-9]{64}$/.test(body.ticket || '')) throw Error('TEST_INVALID_INPUT')
        const session = sebSecret()
        const result = await control('redeem', { ...common, ticket_hash: sebHash(body.ticket), session_hash: sebHash(session) })
        res.setHeader('Set-Cookie', `${SEB_COOKIE}=${session}; HttpOnly; SameSite=Strict; Path=/api/teaching-seb; Max-Age=28800${origin.startsWith('https:') ? '; Secure' : ''}`)
        return res.status(200).json(result)
      }
      const cookie = String(req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(SEB_COOKIE + '='))?.slice(SEB_COOKIE.length + 1)
      if (!cookie || !/^[a-f0-9]{64}$/.test(cookie)) throw Error('TEST_SEB_SESSION_EXPIRED')
      if (!body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) throw Error('TEST_INVALID_INPUT')
      if (body.action === 'integrity_snapshot') {
        if (!evidence) throw Error('TEST_EXAM_UNAVAILABLE')
        const session = { ...common, session_hash: sebHash(cookie) }
        return res.status(200).json(await saveIntegrityEvidence(body.payload,
          (action, payload) => control('request', { ...session, action, payload }),
          (action, data) => evidence.service(action, { ...session, ...data }), evidence.storage))
      }
      const result = await control('request', { ...common, session_hash: sebHash(cookie), action: body.action, payload: body.payload })
      return res.status(200).json(result)
    } catch (error) {
      const code = String((error as { message?: string })?.message || '').match(/\b(?:TEST|TEACHING)_[A-Z_]+\b/)?.[0] || 'TEST_EXAM_UNAVAILABLE'
      return res.status(code === 'TEST_EXAM_UNAVAILABLE' ? 503 : 403).json({ error: code })
    }
  }
}
