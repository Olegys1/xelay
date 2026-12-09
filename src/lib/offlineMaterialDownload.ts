import { OFFLINE_FILE_MAX_BYTES } from './offlineStudy'
import type { TeachingFile, TeachingPublication, TeachingRepository } from './teaching'
import { getMaterialFileUrl, type MaterialAttachment } from './studyGroupMaterialFiles'

export async function downloadOfflineGroupFile(file: MaterialAttachment, signal: AbortSignal): Promise<Blob> {
  if (!offlineFileSupported(file.mime_type, file.file_size)) throw Error('OFFLINE_SNAPSHOT_INVALID')
  const signed = await getMaterialFileUrl(file)
  const url = new URL(signed)
  if (!url.pathname.includes('/storage/v1/object/sign/xelay-study-materials/')) throw Error('OFFLINE_SNAPSHOT_INVALID')
  const response = await fetch(url, { signal, cache: 'no-store', credentials: 'omit', redirect: 'error' })
  if (!response.ok || !response.body) throw Error('OFFLINE_SNAPSHOT_INVALID')
  const reader = response.body.getReader(), chunks: Uint8Array<ArrayBuffer>[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > file.file_size) throw Error('OFFLINE_SNAPSHOT_TOO_LARGE')
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
  if (total !== file.file_size) throw Error('OFFLINE_SNAPSHOT_INVALID')
  // Permission is checked again; the signed URL is never persisted.
  await getMaterialFileUrl(file)
  signal.throwIfAborted()
  return new Blob(chunks, { type: file.mime_type })
}

export const offlineFileSupported = (mime: string, size: number) => size > 0 && size <= OFFLINE_FILE_MAX_BYTES && ['application/pdf','image/png','image/jpeg','image/webp','text/plain','text/csv'].includes(mime)
export async function downloadOfflineTeachingFile(repository: TeachingRepository, publication: TeachingPublication, file: TeachingFile, signal: AbortSignal): Promise<Blob> {
  if (publication.module_locked || publication.allow_download === false || !offlineFileSupported(file.mime_type, file.size)) throw Error('OFFLINE_SNAPSHOT_INVALID')
  const info = await repository.materialFileInfo(publication, file, signal)
  if (!info.download_allowed || !info.allow_download || info.size !== file.size || info.version !== publication.version) throw Error('OFFLINE_SNAPSHOT_INVALID')
  const chunks: ArrayBuffer[] = []
  let offset = 0
  while (offset < info.size) {
    signal.throwIfAborted()
    const bytes = await repository.materialFileChunk(publication, file, offset, Math.min(1024 * 1024, info.size - offset), signal)
    if (!bytes.byteLength || offset + bytes.byteLength > info.size) throw Error('OFFLINE_SNAPSHOT_INVALID')
    chunks.push(bytes); offset += bytes.byteLength
  }
  // Recheck publication consent after a multi-request download.
  const latest = await repository.materialFileInfo(publication, file, signal)
  if (!latest.download_allowed || !latest.allow_download || latest.version !== info.version) throw Error('OFFLINE_SNAPSHOT_INVALID')
  return new Blob(chunks, { type: file.mime_type })
}
