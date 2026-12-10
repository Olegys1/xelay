import { useEffect, useState } from 'react'
import { getOfflineOwner, offlineGroupNotes, offlineStudyError, type OfflineGroupSnapshot } from '../lib/offlineStudy'

/** Mounted by the scoped reader; it disappears immediately on logout or expiry. */
export function OfflineStudyNotebook({ snapshot, preview = false }: { snapshot: OfflineGroupSnapshot; preview?: boolean }) {
  const [text, setText] = useState('')
  const [status, setStatus] = useState('')
  const [ready, setReady] = useState(preview)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let active = true
    if (preview) return
    void (async () => {
      try {
        const owner = await getOfflineOwner()
        if (!owner || owner.id !== snapshot.ownerId || owner.sessionId !== snapshot.sessionId) throw Error('OFFLINE_OWNER_CHANGED')
        const note = await offlineGroupNotes(owner, snapshot.groupId)
        if (active) { setText(note?.text || ''); setReady(true) }
      } catch (error) { if (active) setStatus(offlineStudyError(error)) }
    })()
    return () => { active = false }
  }, [snapshot.ownerId, snapshot.sessionId, snapshot.groupId, preview])
  async function save() {
    setSaving(true)
    try {
      if (!preview) {
        const owner = await getOfflineOwner()
        if (!owner || owner.id !== snapshot.ownerId || owner.sessionId !== snapshot.sessionId) throw Error('OFFLINE_OWNER_CHANGED')
        await offlineGroupNotes(owner, snapshot.groupId, text)
      }
      setStatus(preview ? 'Приклад збереження. Демонстраційний текст зникне після оновлення.' : 'Збережено на цьому пристрої')
    } catch (error) { setStatus(offlineStudyError(error)) }
    finally { setSaving(false) }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a'); link.href = url; link.download = 'xelay-notes.txt'; link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <details className="mt-6 rounded-3xl border border-border bg-card p-5">
    <summary className="cursor-pointer font-semibold">Мої офлайн-нотатки</summary>
    <p className="my-3 text-sm text-muted-foreground">Підготуй відповідь або конспект без інтернету. Це особистий запис: викладачу він не надсилається. Перед виходом з акаунта збережи важливий текст у файл.</p>
    <textarea aria-label="Особисті офлайн-нотатки" maxLength={32000} disabled={!ready || saving} value={text} onChange={event => { setText(event.target.value); setStatus('Є незбережені зміни') }} className="min-h-40 w-full rounded-xl border border-border bg-background p-3 text-base" />
    <div className="mt-3 flex flex-wrap gap-3"><button type="button" disabled={!ready || saving} onClick={() => void save()} className="rounded-full bg-primary px-5 py-3 text-sm text-primary-foreground">{saving ? 'Зберігаємо…' : 'Зберегти на пристрої'}</button><button type="button" disabled={!text || saving} onClick={download} className="rounded-full border border-border px-5 py-3 text-sm">Завантажити текст</button></div>
    <p role="status" className="mt-3 text-xs text-muted-foreground">{status}</p>
  </details>
}
