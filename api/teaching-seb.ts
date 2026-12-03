import { localTeachingProctoring } from '../server/teachingProctoringAvailability.js'
import { authenticateRequest, billingConfiguration, serverSupabase } from '../server/billing.js'
import { createSebHandler } from '../server/teachingSebHandler.js'
import { evidenceStorage } from '../server/teachingIntegrityEvidence.js'
import { mediaMaintenanceClient } from '../server/mediaMaintenance.js'

export const config = { maxDuration: 30 }
export default async function handler(req: any, res: any) {
  const origin = billingConfiguration().origin
  // Existing evidence remains readable through the original staff + 2FA check.
  const viewingEvidence = req.method === 'POST' && req.body?.action === 'integrity_snapshot_view'
  if (!localTeachingProctoring(origin) && !viewingEvidence) return res.status(503).json({ error: 'TEST_EXAM_UNAVAILABLE' })
  if (!origin) return res.status(503).json({ error: 'TEST_EXAM_UNAVAILABLE' })
  return createSebHandler({ origin,
    evidence: { storage: evidenceStorage(mediaMaintenanceClient()), service: async (action, data) => {
      const result = await serverSupabase().rpc('xelay_teaching_snapshot_service', { p_action: action, p_data: data })
      if (result.error) throw result.error
      return result.data
    } },
    authenticate: async request => {
      const auth = await authenticateRequest(request)
      // Claims are read only after Auth verifies the token with getUser.
      const claims = JSON.parse(Buffer.from(request.headers.authorization.slice(7).split('.')[1], 'base64url').toString('utf8'))
      if (claims.sub !== auth!.user.id || claims.role !== 'authenticated' || !/^[a-f0-9-]{36}$/.test(claims.session_id || '')) throw Error('TEST_DEVICE_REQUIRED')
      return { sub: claims.sub, session_id: claims.session_id, role: claims.role, aal: claims.aal, amr: claims.amr }
    },
    control: async (action, data) => {
      const { data: result, error } = await serverSupabase().rpc('xelay_teaching_seb_control', { p_action: action, p_data: data })
      if (error) throw error
      return result
    },
  })(req, res)
}
