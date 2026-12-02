// Only event-triggered still images, never a rolling recording. Private per-attempt outbox.
export const EVIDENCE_LIMIT = 24
export const EVIDENCE_UNCERTAIN_LIMIT = 12
export const EVIDENCE_BYTES = 120000
export const EVIDENCE_DAYS = 7
export type EvidenceItem = { key: string; owner: string; attempt: string; event: string; test: string; kind?: 'phone_visible' | 'phone_uncertain' | 'head_turned'; expires: number; jpeg?: string; sent?: boolean; discarded?: boolean }
export interface EvidenceStore { all(): Promise<EvidenceItem[]>; put(value: EvidenceItem): Promise<void>; remove(key: string): Promise<void> }
let connection: Promise<IDBDatabase> | undefined
function database() {
  if (!connection) connection = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('xelay-exam-evidence-v1', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('outbox', { keyPath: 'key' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(Error('TEST_EVIDENCE_LOCAL_UNAVAILABLE'))
  }).catch(error => { connection = undefined; throw error })
  return connection
}
async function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('outbox', mode), request = work(tx.objectStore('outbox'))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = tx.onerror = () => reject(Error('TEST_EVIDENCE_LOCAL_UNAVAILABLE'))
  })
}
export const browserEvidenceStore: EvidenceStore = {
  all: () => transaction('readonly', store => store.getAll()),
  put: async value => { await transaction('readwrite', store => store.put(value)) },
  remove: async key => { await transaction('readwrite', store => store.delete(key)) },
}
export function evidenceOutbox(store: EvidenceStore, owner: string, attempt: string, test: string, deadline: string) {
  const expires = Date.parse(deadline) + EVIDENCE_DAYS * 86400000
  let sending: Promise<number> | null = null
  let adding: Promise<unknown> = Promise.resolve()
  async function items() {
    const all = await store.all(), now = Date.now()
    for (const item of all) if (!Number.isFinite(item.expires) || item.expires <= now) await store.remove(item.key)
    return all.filter(item => item.owner === owner && item.attempt === attempt && item.expires > now)
  }
  return {
    add(event: string, jpeg: string, kind: NonNullable<EvidenceItem['kind']> = 'phone_visible'): Promise<boolean> {
      const operation = adding.then(async () => {
      if (!Number.isFinite(expires) || expires <= Date.now() || jpeg.length > Math.ceil(EVIDENCE_BYTES / 3) * 4) return false
      const saved = await items()
      if (saved.some(item => item.event === event)) return true
      if (saved.length >= EVIDENCE_LIMIT || kind !== 'phone_visible' && saved.filter(item => item.kind && item.kind !== 'phone_visible').length >= EVIDENCE_UNCERTAIN_LIMIT) return false
      await store.put({ key: owner + ':' + attempt + ':' + event, owner, attempt, test, event, kind, expires, jpeg })
      return true
      })
      adding = operation.catch(() => {})
      return operation
    },
    flush(send: (item: EvidenceItem) => Promise<void>, onDiscard?: () => void): Promise<number> {
      if (sending) return sending
      sending = (async () => {
        for (const item of (await items()).filter(item => !item.sent && item.jpeg)) {
          try { await send(item) }
          catch (error) {
            // A restart may capture again inside the server cooldown. A definitive refusal
            // must not poison the queue and hide subsequent eligible evidence.
            const code = error instanceof Error ? error.message : ''
            if (!/TEST_(INTEGRITY_LIMIT|INTEGRITY_EXPIRED|EVIDENCE_EVENT_REQUIRED)/.test(code)) throw error
            await store.put({ ...item, jpeg: undefined, sent: true, discarded: true })
            onDiscard?.(); continue
          }
          // Acknowledgement removes image bytes; the small marker enforces the local quota.
          await store.put({ ...item, jpeg: undefined, sent: true })
        }
        return (await items()).filter(item => !item.sent && item.jpeg).length
      })().finally(() => { sending = null })
      return sending
    },
  }
}
export async function encodeEvidenceFrame(frame: ImageBitmap): Promise<string> {
  try {
    const scale = Math.min(1, 960 / Math.max(frame.width, frame.height))
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(frame.width * scale)), Math.max(1, Math.round(frame.height * scale)))
    canvas.getContext('2d')!.drawImage(frame, 0, 0, canvas.width, canvas.height)
    let blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 })
    if (blob.size > EVIDENCE_BYTES) blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.45 })
    if (blob.type !== 'image/jpeg' || blob.size > EVIDENCE_BYTES) throw Error('TEST_EVIDENCE_TOO_LARGE')
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
    return btoa(binary)
  } finally { frame.close() }
}
