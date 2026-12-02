import { createHash } from 'node:crypto'

const ACTIONS = new Set(['detail', 'image', 'start', 'save_answer', 'navigate', 'finish', 'record_tab_exit', 'record_integrity', 'integrity_report', 'integrity_appeal'])

export function validateExamEnvelope(req: { url?: string; body?: unknown; headers: Record<string, unknown> }, origin: string, now = Date.now()) {
  const base = new URL(origin)
  if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname)) throw new Error('TEST_EXAM_UNAVAILABLE')
  if (req.headers.origin !== base.origin) throw new Error('TEST_FORBIDDEN')
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
  if (!raw || Buffer.byteLength(raw) > 250000) throw new Error('TEST_INVALID_INPUT')
  const body = JSON.parse(raw)
  if (!body || !ACTIONS.has(body.action) || !body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)
    || Object.keys(body).some(key => !['action', 'payload', 'device'].includes(key))
    || !/^[a-f0-9]{64}$/.test(body.device || '')) throw new Error('TEST_INVALID_INPUT')
  const url = new URL(req.url || '', base)
  const timestamp = url.searchParams.get('t') || ''
  if (url.origin !== base.origin || url.pathname !== '/api/teaching-exam'
    || !/^\d{13}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 120000
    || !/^[a-f0-9-]{36}$/.test(url.searchParams.get('n') || '')
    || url.searchParams.get('h') !== createHash('sha256').update(raw).digest('hex')) throw new Error('TEST_EXAM_REQUEST_EXPIRED')
  const proof = req.headers['x-safeexambrowser-requesthash']
  if (typeof proof !== 'string' || !/^[a-f0-9]{64}$/.test(proof)) throw new Error('TEST_EXAM_BROWSER_REQUIRED')
  return { body, url: url.href, proof }
}
