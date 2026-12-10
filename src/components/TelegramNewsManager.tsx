import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export function TelegramNewsManager({ onPublished, localPreview = false }: { onPublished: () => void; localPreview?: boolean }) {
  const [allowed, setAllowed] = useState(false)
  const [mode, setMode] = useState('automatic')
  const [paused, setPaused] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [lastImport, setLastImport] = useState<string | null>(null)
  const [pending, setPending] = useState<{ source_key: string; state: string; payload: { title?: string } }[]>([])
  const load = async () => {
    const capability = await supabase.rpc('xelay_is_platform_news_admin')
    if (capability.error || capability.data !== true) { setAllowed(false); return }
    const [source, queue] = await Promise.all([
      supabase.from('telegram_news_sources').select('mode,paused,last_import_at').eq('channel_id', '-1003902949000').maybeSingle(),
      supabase.from('telegram_news_imports').select('source_key,state,payload').in('state', ['pending', 'conflict']).limit(30),
    ])
    if (source.error || queue.error) { setMessage('Підключення Telegram ще не налаштоване в цій базі.'); setAllowed(true); return }
    if (source.data) { setMode(source.data.mode); setPaused(source.data.paused); setLastImport(source.data.last_import_at) }
    setPending(queue.data || [])
    setAllowed(true)
  }
  useEffect(() => { void load() }, [])
  if (!allowed) return null
  const save = async () => {
    setBusy(true); setMessage('')
    try {
      const result = await supabase.rpc('xelay_telegram_news_configure', { p_mode: mode, p_paused: paused })
      if (result.error) throw result.error
      setMessage('Налаштування збережено'); await load()
    } catch { setMessage('Не вдалося зберегти. Перевірте права адміністратора та підтвердження 2FA.') }
    finally { setBusy(false) }
  }
  const approve = async (key: string) => {
    setBusy(true); setMessage('')
    try {
      const result = await supabase.rpc('xelay_telegram_news_approve', { p_key: key })
      if (result.error) throw result.error
      await load(); onPublished(); setMessage('Новину опубліковано')
    } catch { setMessage('Публікацію не підтверджено. Оновіть список і перевірте 2FA.') }
    finally { setBusy(false) }
  }
  const sync = async () => {
    setBusy(true); setMessage('')
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw Error('No session')
      const result = await fetch('/api/news/telegram', { method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'sync' }) })
      if (!result.ok) throw Error('Sync failed')
      await load(); onPublished(); setMessage('Останні публікації перевірено')
    } catch { setMessage('Не вдалося синхронізувати. Перевірте 2FA та спробуйте ще раз.') }
    finally { setBusy(false) }
  }
  return <details className="mb-6 rounded-2xl border border-border bg-card p-4 sm:p-5">
    <summary className="cursor-pointer font-semibold">Telegram → Новини Xelay</summary>
    <p className="mt-3 text-sm text-muted-foreground">Канал @xelayknu. Керує лише адміністрація Xelay. Глави факультетів і СПУ не мають доступу до цього підключення.</p>
    <div className="mt-4 flex flex-wrap items-end gap-3">
      <label className="min-w-0 flex-1 text-sm">Режим публікації<select value={mode} onChange={e => setMode(e.target.value)} disabled={busy} className="mt-1 block w-full rounded-xl border border-border bg-background p-3">
        <option value="automatic">Автоматично</option><option value="review">Після перевірки</option><option value="hashtag">Лише з #xelay</option>
      </select></label>
      <label className="py-3 text-sm"><input type="checkbox" checked={paused} onChange={e => setPaused(e.target.checked)} disabled={busy} /> Призупинити</label>
      <button type="button" onClick={() => void save()} disabled={busy} className="rounded-xl bg-primary px-4 py-3 text-sm text-primary-foreground disabled:opacity-50">Зберегти</button>
      {!localPreview && <button type="button" onClick={() => void sync()} disabled={busy} className="rounded-xl border border-border px-4 py-3 text-sm disabled:opacity-50">Синхронізувати зараз</button>}
    </div>
    <p className="mt-3 text-xs text-muted-foreground">{lastImport ? `Остання обробка: ${new Date(lastImport).toLocaleString('uk-UA')}` : 'Публікацій ще не отримано'}</p>
    {message && <p role="status" className="mt-3 text-sm">{message}</p>}
    {pending.map(item => <div key={item.source_key} className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"><span>{item.payload?.title || 'Новина'} · {item.state === 'conflict' ? 'Є ручні зміни, потрібна перевірка' : 'Очікує перевірки'}</span>{item.state === 'pending' && <button type="button" disabled={busy} onClick={() => void approve(item.source_key)} className="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground">Опублікувати</button>}</div>)}
  </details>
}
