import { createHash } from 'node:crypto'
import { validateUploadContent } from './uploadContentValidation.ts'

export const EVIDENCE_BUCKET = 'xelay-exam-evidence'
type Access = { path: string; sha256: string; size: number; expires_at: string }
export type EvidenceStorage = {
  put(path: string, bytes: Buffer): Promise<void>
  get(path: string): Promise<Buffer>
  remove(paths: string[]): Promise<void>
}
type Service = (action: string, data: Record<string, unknown>) => Promise<any>
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
function checked(value: Access): Access {
  if (!value || !/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.jpg$/.test(value.path) || !/^[a-f0-9]{64}$/.test(value.sha256)
    || !Number.isInteger(value.size) || value.size < 1 || value.size > 120000 || !(Date.parse(value.expires_at) > Date.now())) throw Error('TEST_INTEGRITY_EXPIRED')
  return value
}
export async function saveIntegrityEvidence(payload: any, request: Service, service: Service, storage: EvidenceStorage) {
  if (!payload || Object.keys(payload).some(key => !['id', 'attempt_id', 'expected_user_id', 'group_id', 'event_id', 'jpeg'].includes(key))
    || typeof payload.jpeg !== 'string' || payload.jpeg.length > 160000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.jpeg)) throw Error('TEST_INVALID_INPUT')
  const bytes = Buffer.from(payload.jpeg, 'base64')
  if (!bytes.length || bytes.toString('base64') !== payload.jpeg || bytes.length > 120000) throw Error('TEST_INVALID_INPUT')
  // Reuse the existing bounded JPEG parser. Reject scripts, malformed/trailing data, and other formats.
  await validateUploadContent(bytes, 'jpg', 'image/jpeg', undefined, 120000)
  const { jpeg: _discard, ...identity } = payload
  const metadata = { ...identity, sha256: hash(bytes), size: bytes.length }
  const access = checked(await request('integrity_snapshot_reserve', metadata))
  // Storage is immutable. The adapter accepts an existing identical object on retry.
  await storage.put(access.path, bytes)
  await service('commit', { action: 'integrity_snapshot_commit', payload: metadata })
  return { integrity_snapshot_ack: true }
}
export async function readIntegrityEvidence(claims: Record<string, unknown>, payload: any, service: Service, storage: EvidenceStorage) {
  if (!payload || Object.keys(payload).some(key => !['id', 'attempt_id', 'expected_user_id', 'event_id'].includes(key))) throw Error('TEST_INVALID_INPUT')
  const input = { claims, payload }, access = checked(await service('read', input))
  const bytes = await storage.get(access.path)
  if (bytes.length !== access.size || hash(bytes) !== access.sha256) throw Error('TEST_EXAM_UNAVAILABLE')
  // Recheck current permissions and expiry after Storage I/O, before returning any bytes.
  const final = checked(await service('read', input))
  if (final.path !== access.path || final.sha256 !== access.sha256) throw Error('TEST_FORBIDDEN')
  return { integrity_snapshot: { jpeg: bytes.toString('base64'), expires_at: access.expires_at } }
}
export function evidenceStorage(client: any): EvidenceStorage {
  const bucket = client.storage.from(EVIDENCE_BUCKET)
  const storage: EvidenceStorage = {
    async put(path, bytes) {
      const { error } = await bucket.upload(path, bytes, { contentType: 'image/jpeg', upsert: false, cacheControl: '0' })
      if (error) {
        // A lost response may still mean the immutable upload succeeded.
        // A read and digest match is the only acknowledgement accepted on retry.
        const previous = await storage.get(path)
        if (hash(previous) !== hash(bytes)) throw Error('TEST_CONFLICT')
      }
    },
    async get(path) {
      const { data, error } = await bucket.download(path)
      if (error || !data || data.size > 120000) throw Error('TEST_EXAM_UNAVAILABLE')
      return Buffer.from(await data.arrayBuffer())
    },
    async remove(paths) { const { error } = await bucket.remove(paths); if (error) throw Error('TEST_EXAM_UNAVAILABLE') },
  }
  return storage
}
export async function cleanIntegrityEvidence(service: Service, storage: EvidenceStorage) {
  const expired = await service('expired', {})
  if (!Array.isArray(expired) || expired.length > 200 || expired.some(x => !/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.jpg$/.test(x.path))) throw Error('TEST_EXAM_UNAVAILABLE')
  const paths = expired.map(x => x.path)
  if (paths.length) { await storage.remove(paths); await service('removed', { paths }) }
  return paths.length
}
