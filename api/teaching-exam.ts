import { localTeachingProctoring } from '../server/teachingProctoringAvailability.js'
import { authenticateRequest, billingConfiguration, privateResponse } from '../server/billing.js'
import { validateExamEnvelope } from '../server/teachingExam.js'

export const config = { maxDuration: 30 }

export default async function handler(req: any, res: any) {
  privateResponse(res)
  if (req.method !== 'POST') return res.status(405).json({ error: 'TEST_INVALID_INPUT' })
  try {
    const origin = billingConfiguration().origin
    if (!localTeachingProctoring(origin)) return res.status(503).json({ error: 'TEST_EXAM_UNAVAILABLE' })
    if (!origin) throw new Error('TEST_EXAM_UNAVAILABLE')
    const { body, url, proof } = validateExamEnvelope(req, origin)
    const auth = await authenticateRequest(req)
    // getUser has verified the bearer. Never accept identity claims in body.
    const token = req.headers.authorization.slice(7)
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
    if (claims.sub !== auth!.user.id || claims.role !== 'authenticated'
      || !/^[a-f0-9-]{36}$/.test(claims.session_id || '')) throw new Error('TEST_DEVICE_REQUIRED')
    const { data, error } = await auth!.service.rpc('xelay_teaching_exam_request', {
      p_claims: claims, p_action: body.action, p_payload: body.payload,
      p_device: body.device, p_url: url, p_browser_hash: proof,
    })
    if (error) throw error
    return res.status(200).json(data)
  } catch (failure) {
    const message = String((failure as { message?: string })?.message || '')
    const code = message.match(/\b(?:TEST|TEACHING)_[A-Z_]+\b/)?.[0] || 'TEST_EXAM_UNAVAILABLE'
    return res.status(code === 'TEST_EXAM_UNAVAILABLE' ? 503 : 403).json({ error: code })
  }
}
