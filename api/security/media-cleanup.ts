import { authorizeMediaMaintenance, cleanDetachedMedia, MaintenanceError, mediaMaintenanceClient } from '../../server/mediaMaintenance.js'
import { handleOpportunitiesFileValidation } from '../../server/opportunitiesFiles.js'
import { handleTeachingMaterialFileView } from '../../server/teachingMaterialFiles.js'
import { handleUploadContentVerification } from '../../server/uploadContentVerification.js'
import { cleanIntegrityEvidence, evidenceStorage } from '../../server/teachingIntegrityEvidence.js'

export const config = { maxDuration: 60 }
export default async function handler(req: any, res: any) {
  if (req.query?.xelay_media_route === 'telegram-news') return (await import('../../server/telegramNews.js')).handleTelegramNews(req, res)
  if (req.query?.xelay_media_route === 'opportunities-cover') return (await import('../../server/opportunitiesCover.js')).handleOpportunitiesCover(req, res)
  if (req.query?.xelay_media_route === 'opportunities-plus') return (await import('../../server/opportunitiesPlus.js')).handleOpportunitiesPlus(req, res)
  if (req.query?.xelay_upload_route === 'verify') return handleUploadContentVerification(req, res)
  if (req.query?.xelay_media_route === 'opportunities-file') return handleOpportunitiesFileValidation(req, res)
  if (req.query?.xelay_media_route === 'teaching-material-view') return handleTeachingMaterialFileView(req, res)
  res.setHeader('Cache-Control', 'no-store, private')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    authorizeMediaMaintenance(req)
    const deadline = Date.now() + 45000
    const client = mediaMaintenanceClient()
    // Reuse scheduled maintenance. Retention never deletes attempts or grades.
    const integrity = await client.rpc('xelay_teaching_integrity_cleanup')
    const evidencePurged = await cleanIntegrityEvidence(async (action, data) => {
      const result = await client.rpc('xelay_teaching_snapshot_service', { p_action: action, p_data: data })
      if (result.error) throw result.error
      return result.data
    }, evidenceStorage(client))
    if (req.query?.xelay_media_route === 'exam-evidence-cleanup') return res.status(integrity.error ? 503 : 200).json({ ok: !integrity.error, evidencePurged, integrityPurged: integrity.error ? 0 : integrity.data })
    const summary = await cleanDetachedMedia(client, deadline)
    const ok = summary.failed === 0 && !integrity.error
    return res.status(ok ? 200 : 503).json({ ok, ...summary, integrityPurged: integrity.error ? 0 : integrity.data, evidencePurged, integrityCleanupFailed: Boolean(integrity.error) })
  } catch (error) {
    const known = error instanceof MaintenanceError
    return res.status(known ? error.status : 503).json({ error: known ? error.message : 'Maintenance unavailable' })
  }
}
