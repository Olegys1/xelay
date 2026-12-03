import { useCallback, useEffect, useRef, useState } from 'react'
import { useOpportunities } from '../opportunities/OpportunitiesContext'
import type { CandidateInvitation, RecruitingCommand } from '../../lib/opportunities/recruiting'
import './RecruitingWorkspace.css'

const labels = { pending: 'Очікує відповіді', accepted: 'Розмову відкрито', declined: 'Відхилено', blocked: 'Заблоковано' }
export function CandidateInvitations({ companyId, selectedId }: { companyId?: string; selectedId?: string }) {
  const { repository, data } = useOpportunities()
  const [items, setItems] = useState<CandidateInvitation[]>([])
  const [selection, setSelection] = useState(selectedId || '')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const lock = useRef(false); const epoch = useRef(0)
  const pending = useRef<{ key: string; id: string } | null>(null)
  const reload = useCallback(async () => {
    if (!repository.recruiting || lock.current) return
    const version = epoch.current
    try { const state = await repository.recruiting({ action: 'list', companyId }); if (version === epoch.current && !lock.current) { setItems(state.invitations); setError('') } }
    catch (e) { if (version === epoch.current) setError(e instanceof Error ? e.message : 'Не вдалося оновити розмови.') }
  }, [repository, companyId])
  useEffect(() => { epoch.current++; setItems([]); setSelection(selectedId || ''); void reload(); const timer = setInterval(() => { if (!document.hidden) void reload() }, 8000); return () => { epoch.current++; clearInterval(timer) } }, [reload])
  useEffect(() => { if (selectedId) setSelection(selectedId) }, [selectedId])
  const item = items.find(i => i.id === selection) || items[0]
  async function act(command: Omit<Extract<RecruitingCommand, { action: 'message' }>, 'requestId'> | Omit<Extract<RecruitingCommand, { action: 'respond' }>, 'requestId'> | Omit<Extract<RecruitingCommand, { action: 'block' }>, 'requestId'>) {
    if (lock.current || !repository.recruiting) return
    const key = JSON.stringify(command); if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() }
    lock.current = true; setBusy(true); setError(''); const version = ++epoch.current
    try {
      const state = await repository.recruiting({ ...command, requestId: pending.current.id })
      if (version !== epoch.current) return
      setItems(previous => previous.map(i => state.invitations.find(updated => updated.id === i.id) || i)); pending.current = null
      if (command.action === 'message') setDrafts(previous => ({ ...previous, [command.id]: '' }))
    } catch (e) { if (version === epoch.current) setError(e instanceof Error ? e.message : 'Не вдалося зберегти. Спробуйте ще раз.') }
    finally { lock.current = false; setBusy(false) }
  }
  if (!repository.capabilities?.recruiting) return null
  return <section className="org-recruiting"><header><h2>{companyId ? 'Запрошення та розмови' : 'Запрошення від компаній'}</h2><p>{companyId ? 'Спочатку студент приймає запрошення. Після цього можна продовжити листування.' : 'Ти сам вирішуєш, з ким спілкуватися. Прийняття запрошення не передає приватні контакти.'}</p><button className="org-button org-button-outline" type="button" disabled={busy} onClick={() => void reload()}>Оновити</button></header>{error && <p role="alert" className="org-error">{error}</p>}
    {!items.length ? <p>Запрошень поки немає.</p> : <div className="org-recruiting-chat"><nav aria-label="Запрошення">{items.map(i => <button key={i.id} aria-pressed={item?.id === i.id} onClick={() => setSelection(i.id)}><strong>{companyId ? i.studentName : i.companyName}</strong><span>{i.listingTitle || 'Знайомство'}</span><small>{labels[i.status]}</small></button>)}</nav>{item && <article><h3>{companyId ? item.studentName : item.companyName}</h3><p>{item.listingTitle ? 'Пропозиція: '+item.listingTitle : 'Знайомство без конкретної пропозиції'}</p><div className="org-invite-opening">{item.openingMessage}</div><small>{labels[item.status]}</small>
      {item.studentId === data.actor.id && item.status === 'pending' && <div className="org-recruiting-actions"><button className="org-button" disabled={busy} onClick={() => void act({ action: 'respond', id: item.id, revision: item.revision, response: 'accepted' })}>Прийняти запрошення</button><button className="org-button org-button-outline" disabled={busy} onClick={() => void act({ action: 'respond', id: item.id, revision: item.revision, response: 'declined' })}>Відхилити</button></div>}
      <ol aria-label="Повідомлення">{item.messages.map(m => <li key={m.id} className={m.authorId === data.actor.id ? 'is-own' : ''}><strong>{m.authorName}</strong><p>{m.body}</p><time>{new Date(m.createdAt).toLocaleString('uk-UA')}</time></li>)}</ol>
      {item.status === 'accepted' && <form onSubmit={e => { e.preventDefault(); const body = drafts[item.id]?.trim(); if (body) void act({ action: 'message', id: item.id, body }) }}><label>Повідомлення<textarea rows={3} maxLength={4000} disabled={busy} value={drafts[item.id] || ''} onChange={e => setDrafts(v => ({ ...v, [item.id]: e.target.value }))} /></label><button className="org-button" disabled={busy || !drafts[item.id]?.trim()}>{busy ? 'Надсилаємо…' : 'Надіслати'}</button><small>Збережені повідомлення видно після оновлення. Нові перевіряються кожні 8 секунд.</small></form>}
      {item.studentId === data.actor.id && item.status !== 'blocked' && <button className="org-link" disabled={busy} onClick={() => { if (window.confirm('Заблокувати нові повідомлення цієї компанії? Історія залишиться.')) void act({ action: 'block', id: item.id }) }}>Заблокувати компанію</button>}
    </article>}</div>}
  </section>
}
