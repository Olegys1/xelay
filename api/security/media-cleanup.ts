import { authorizeMediaMaintenance, cleanDetachedMedia, MaintenanceError, mediaMaintenanceClient } from '../../server/mediaMaintenance.js'
import { handleOpportunitiesFileValidation } from '../../server/opportunitiesFiles.js'
import { handleTeachingMaterialFileView } from '../../server/teachingMaterialFiles.js'
import { handleUploadContentVerification } from '../../server/uploadContentVerification.js'

export const config = { maxDuration: 60 }
export default async function handler(req: any, res: any) {
  if (req.query?.xelay_media_route === 'opportunities-cover') return (await import('../../server/opportunitiesCover.js')).handleOpportunitiesCover(req, res)
  if (req.query?.xelay_media_route === 'opportunities-plus') return (await import('../../server/opportunitiesPlus.js')).handleOpportunitiesPlus(req, res)
  if (req.query?.xelay_upload_route === 'verify') return handleUploadContentVerification(req, res)
  if (req.query?.xelay_media_route === 'opportunities-file') return handleOpportunitiesFileValidation(req, res)
  if (req.query?.xelay_media_route === 'teaching-material-view') return handleTeachingMaterialFileView(req, res)
  res.setHeader('Cache-Control', 'no-store, private')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    authorizeMediaMaintenance(req)
    const summary = await cleanDetachedMedia(mediaMaintenanceClient())
    return res.status(summary.failed ? 503 : 200).json({ ok: summary.failed === 0, ...summary })
  } catch (error) {
    const known = error instanceof MaintenanceError
    return res.status(known ? error.status : 503).json({ error: known ? error.message : 'Maintenance unavailable' })
  }
}
