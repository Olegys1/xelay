import { useRef, useState, useEffect } from 'react'
import { Download } from 'lucide-react'
import { getOfflineOwner, loadOfflineGroup, offlineGroupFiles, offlineStudyError, OFFLINE_FILE_MAX_BYTES } from '../lib/offlineStudy'

export function OfflineMaterialSave({ groupId, id, name, expiresAt, load }: { groupId: string; id: string; name: string; expiresAt?: string | null; load: (signal: AbortSignal) => Promise<Blob> }) {
  const [busy, setBusy] = useState(false), [status, setStatus] = useState('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [groupId, id])
  async function save() {
    if (controller.current) return
    const request = new AbortController(); controller.current = request; setBusy(true); setStatus('')
    try {
      const owner = await getOfflineOwner()
      const copy = owner && await loadOfflineGroup(owner.id, groupId)
      if (!owner || !copy) { setStatus('Спочатку збережіть розклад цієї групи для офлайн-перегляду.'); return }
      const blob = await load(request.signal)
      if (request.signal.aborted) return
      if (blob.size > OFFLINE_FILE_MAX_BYTES) { setStatus('Для офлайн-перегляду оберіть файл до 10 МБ.'); return }
      await offlineGroupFiles(owner, groupId, { save: { id, name, blob, savedAt: new Date().toISOString(), expiresAt: expiresAt || copy.expiresAt } })
      if (!request.signal.aborted) setStatus('Збережено · відкрийте «Офлайн» → «Збережені матеріали»')
    } catch (error) { if (!request.signal.aborted) setStatus(offlineStudyError(error)) }
    finally { if (controller.current === request) controller.current = null; if (!request.signal.aborted) setBusy(false) }
  }
  return <span className="inline-flex max-w-full flex-col items-start gap-1"><button type="button" className="teaching-resource" disabled={busy} onClick={() => void save()} aria-label={`Зберегти офлайн ${name}`}><Download size={14} /><span>{busy ? 'Зберігаємо…' : 'Зберегти офлайн'}</span></button>{status && <span role="status" className="max-w-xs text-xs text-muted-foreground">{status}</span>}</span>
}
