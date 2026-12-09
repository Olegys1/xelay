import { useEffect, useState } from 'react'
import { offlineGroupFiles, offlineStudyError, type OfflineGroupSnapshot, type OfflineStudyFile } from '../lib/offlineStudy'

export function OfflineMaterials({ snapshot }: { snapshot: OfflineGroupSnapshot }) {
  const [files, setFiles] = useState<OfflineStudyFile[]>([]), [error, setError] = useState('')
  const owner = { id: snapshot.ownerId, sessionId: snapshot.sessionId, displayName: '' }
  useEffect(() => {
    let alive = true
    void offlineGroupFiles(owner, snapshot.groupId).then(rows => { if (alive) setFiles(rows) }).catch(e => { if (alive) setError(offlineStudyError(e)) })
    return () => { alive = false }
  }, [snapshot.ownerId, snapshot.sessionId, snapshot.groupId])
  async function open(file: OfflineStudyFile) {
    try {
      const fresh = (await offlineGroupFiles(owner, snapshot.groupId)).find(row => row.id === file.id)
      if (!fresh) throw Error('OFFLINE_OWNER_CHANGED')
      const url = URL.createObjectURL(fresh.blob)
      const link = document.createElement('a'); link.href = url; link.download = fresh.name; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) { setError(offlineStudyError(e)) }
  }
  async function remove(id: string) {
    try { setFiles(await offlineGroupFiles(owner, snapshot.groupId, { remove: id })) } catch (e) { setError(offlineStudyError(e)) }
  }
  return <section className="mt-6 rounded-3xl border border-border bg-card p-5"><h2 className="text-lg font-semibold">Збережені матеріали</h2><p className="mt-2 text-sm text-muted-foreground">Файли доступні на цьому пристрої без інтернету. Для додавання натисніть «Зберегти офлайн» біля матеріалу, поки є мережа. До 10 МБ на файл і 30 МБ на групу.</p>{files.length ? <ul className="mt-4 space-y-3">{files.map(file => <li key={file.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-muted p-3"><span className="min-w-0 basis-full break-words text-sm sm:flex-1 sm:basis-auto">{file.name}<small className="block text-muted-foreground">{Math.ceil(file.blob.size / 1024)} КБ · до {new Date(file.expiresAt).toLocaleDateString('uk-UA')}</small></span><button type="button" onClick={() => void open(file)} className="rounded-full border border-border px-4 py-3 text-sm">Відкрити файл</button><button type="button" onClick={() => void remove(file.id)} className="px-3 py-3 text-sm text-muted-foreground">Прибрати</button></li>)}</ul> : <p className="mt-4 text-sm">Збережених файлів ще немає.</p>}{error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}</section>
}
