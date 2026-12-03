import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, FileText, MessageCircle, Search, Send, UserRound, X } from 'lucide-react'
import type { ApplicationStatus, CareerApplication, CareerFile, Opportunity } from '../../lib/opportunities/types'
import { APPLICATION_LABELS } from '../../lib/opportunities/types'
import { applicationActivity, applicationNeedsReply } from '../../lib/business/organizationAnalytics'
import { CareerModal } from '../opportunities/shared'
import './OrganizationInbox.css'

const stamp = (date: string) => new Date(date).toLocaleString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Kyiv' })
const initials = (name: string) => name.split(/\s+/).map(word => word[0]).slice(0, 2).join('')
const closed = (application: CareerApplication) => application.status === 'completed' || application.status === 'withdrawn'
function storedDrafts(key?: string): Record<string, string> {
  if (!key) return {}
  try { const value = JSON.parse(sessionStorage.getItem(key) || '{}'); return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([id, body]) => [id, body.slice(0, 3000)])) } catch { return {} }
}
export interface OrganizationInboxProps {
  applications: CareerApplication[]; offers: Opportunity[]; selectedId: string; onSelect: (id: string) => void;
  actorId: string; busy: boolean; onSend: (id: string, body: string) => Promise<boolean>;
  onStatus: (id: string, status: ApplicationStatus) => Promise<boolean>;
  onOpenAttachment?: (file: CareerFile) => Promise<void>; onConversationChange?: (id: string | null) => void;
  draftKey?: string; school?: boolean; localPreview?: boolean;
}
export function OrganizationInbox({ applications, offers, selectedId, onSelect, actorId, busy, onSend, onStatus, onOpenAttachment, onConversationChange, draftKey, school = false, localPreview = false }: OrganizationInboxProps) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'reply' | 'closed'>('all')
  const [details, setDetails] = useState(false)
  const [confirmClose, setConfirmClose] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>(() => storedDrafts(draftKey))
  const [error, setError] = useState('')
  const [pending, setPending] = useState<{ id: string; body: string } | null>(null)
  const [sentId, setSentId] = useState('')
  const feed = useRef<HTMLDivElement>(null)
  const sending = useRef(false)
  const selected = applications.find(application => application.id === selectedId)
  const opportunity = offers.find(offer => offer.id === selected?.opportunityId)
  const search = query.trim().toLocaleLowerCase('uk-UA')
  const filtered = applications.filter(application => {
    if (filter === 'reply' && !applicationNeedsReply(application) || filter === 'closed' && !closed(application)) return false
    const offer = offers.find(item => item.id === application.opportunityId)
    return !search || [application.studentName, offer?.title || '', application.message, ...application.messages.map(message => message.body)].join(' ').toLocaleLowerCase('uk-UA').includes(search)
  }).sort((a, b) => applicationActivity(b) - applicationActivity(a))
  const awaiting = applications.filter(applicationNeedsReply).length
  const body = selected ? drafts[selected.id] || '' : ''
  useEffect(() => { onConversationChange?.(selected?.id || null); return () => onConversationChange?.(null) }, [selected?.id, onConversationChange])
  useEffect(() => { if (feed.current) feed.current.scrollTop = feed.current.scrollHeight }, [selected?.id, selected?.messages.length])
  useEffect(() => { setError(''); setDetails(false) }, [selected?.id])
  useEffect(() => { if (!draftKey) return; try { sessionStorage.setItem(draftKey, JSON.stringify(drafts)) } catch { /* Sending remains available when session storage is disabled. */ } }, [draftKey, drafts])
  async function send() {
    if (!selected || closed(selected) || !body.trim() || busy || sending.current) return
    const id = selected.id, sentBody = body
    sending.current = true; setError(''); setSentId(''); setPending({ id, body: sentBody.trim() })
    try { if (await onSend(id, sentBody.trim())) { setDrafts(previous => previous[id] === sentBody ? { ...previous, [id]: '' } : previous); setSentId(id) } else setError('Повідомлення не надіслано. Текст залишився у полі, спробуйте ще раз.') }
    catch { setError('Не вдалося надіслати повідомлення. Спробуйте ще раз.') }
    finally { sending.current = false; setPending(null) }
  }
  return <section className="xb-inbox" aria-labelledby="org-inbox-title">
    <header className="xbi-page-heading"><div><span>РОЗМОВИ ЗІ СТУДЕНТАМИ</span><h1 id="org-inbox-title">Повідомлення</h1><p>{school ? 'Запитання про курси, заявки та домовленості про навчання.' : 'Відповідайте на заявки щодо роботи, стажувань і навчання.'}</p></div><div className="xbi-reply-count"><i />{awaiting ? `${awaiting} очікують відповіді` : 'Нових запитів на відповідь немає'}</div></header>
    <div className={`xbi-layout ${selected ? 'has-conversation' : ''} ${details ? 'has-details' : ''}`}>
      <aside className="xbi-list" aria-label="Список розмов"><label className="xbi-search"><Search size={17} /><input aria-label="Пошук у розмовах" placeholder="Ім’я, публікація, повідомлення" value={query} onChange={event => setQuery(event.target.value)} /></label><div className="xbi-filters">{([{ value: 'all', label: 'Усі' }, { value: 'reply', label: 'Без відповіді' }, { value: 'closed', label: 'Завершені' }] as const).map(item => <button key={item.value} aria-pressed={filter === item.value} onClick={() => setFilter(item.value)}>{item.label}</button>)}</div>
        <div className="xbi-thread-list">{filtered.map(application => { const offer = offers.find(item => item.id === application.opportunityId); const last = [...application.messages].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).slice(-1)[0]; return <button key={application.id} className={`xbi-thread ${application.id === selectedId ? 'is-selected' : ''}`} aria-current={application.id === selectedId ? 'true' : undefined} onClick={() => onSelect(application.id)}><span className="xbi-avatar">{initials(application.studentName)}</span><span className="xbi-thread-content"><strong>{application.studentName}</strong><small>Пропозиція: {offer?.title || application.opportunityTitle || 'Архівна публікація'}</small><span>{last?.authorId === actorId ? 'Ви: ' : last && last.authorId !== application.studentId ? `${last.authorName}: ` : ''}{last?.body || application.message || 'Нова заявка'}</span><time>{stamp(last?.createdAt || application.createdAt)}</time></span>{applicationNeedsReply(application) && <i className="xbi-thread-dot" aria-label="Потребує відповіді" />}</button> })}
          {!filtered.length && <div className="xbi-list-empty"><MessageCircle size={24} /><strong>{applications.length ? 'Нічого не знайдено' : 'Розмов поки немає'}</strong><p>{applications.length ? 'Спробуйте інше ім’я або змініть фільтр.' : 'Коли студент подасть заявку, тут відкриється розмова з ним.'}</p></div>}
        </div>
      </aside>
      <div className="xbi-conversation">{selected ? <>
        <header className="xbi-conversation-heading"><button className="xbi-mobile-back xbi-icon-button" aria-label="Повернутися до розмов" onClick={() => onSelect('')}><ArrowLeft size={20} /></button><span className="xbi-avatar">{initials(selected.studentName)}</span><div><h2>{selected.studentName}</h2><p>Пропозиція: {opportunity?.title || selected.opportunityTitle || 'Архівна публікація'}</p></div><button className={`xbi-icon-button ${details ? 'is-selected' : ''}`} aria-label={details ? 'Закрити дані заявки' : 'Відкрити дані заявки'} aria-expanded={details} onClick={() => setDetails(!details)}><UserRound size={19} /></button></header>
        <div className="xbi-context"><span className={`xbi-status is-${selected.status}`}>{APPLICATION_LABELS[selected.status]}</span><button onClick={() => setDetails(true)}>Дані заявки<ChevronRight size={14} /></button></div>
        <div className="xbi-feed" ref={feed} role="log" aria-label="Історія повідомлень" aria-live="polite"><div className="xbi-start-date">Заявка від {stamp(selected.createdAt)}</div>{selected.message && <article className="xbi-bubble is-student"><small>{selected.studentName}</small><p>{selected.message}</p><time>{stamp(selected.createdAt)}</time></article>}{[...selected.messages].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).map(message => <article key={message.id} className={`xbi-bubble ${message.authorId === selected.studentId ? 'is-student' : 'is-company'}`}><small>{message.authorId === actorId ? 'Ви' : message.authorName}</small><p>{message.body}</p><time>{stamp(message.createdAt)}{message.authorId === actorId && <span className="xbi-message-state"><Check size={12} />{localPreview ? 'Збережено у демо' : 'Надіслано'}</span>}</time></article>)}{pending?.id === selected.id && <article className="xbi-bubble is-company is-pending"><small>Ви</small><p>{pending.body}</p><time>Надсилаємо…</time></article>}{!selected.messages.length && <div className="xbi-start-hint"><MessageCircle size={20} /><p>Привітайтеся та обговоріть наступний крок. Повідомлення залишаться в цій заявці.</p></div>}</div>
        {closed(selected) ? <div className="xbi-closed"><Check size={18} /><div><strong>{selected.status === 'withdrawn' ? 'Студент відкликав заявку' : 'Розмову завершено'}</strong><p>Історія доступна для перегляду.</p></div></div> : <form className="xbi-composer" onSubmit={event => { event.preventDefault(); void send() }}><label className="op-sr-only" htmlFor="organization-message">Повідомлення студенту</label><textarea id="organization-message" placeholder="Напишіть повідомлення…" rows={3} maxLength={3000} value={body} onChange={event => setDrafts(previous => ({ ...previous, [selected.id]: event.target.value }))} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() } }} /><div className="xbi-composer-actions"><small>{body.length ? `${body.length} / 3000` : 'Enter надсилає · Shift + Enter переносить рядок'}</small><button className="org-button" disabled={busy || !!pending || !body.trim()}><span>{pending ? 'Надсилаємо…' : 'Надіслати'}</span><Send size={16} /></button></div>{sentId === selected.id && <p className="xbi-send-result" role="status">{localPreview ? 'Збережено на цьому пристрої. Це демо, повідомлення назовні не надсилаються.' : 'Повідомлення збережено в розмові.'}</p>}{error && <p className="xbi-error" role="alert">{error}</p>}</form>}
      </> : <div className="xbi-empty-conversation"><span><MessageCircle size={30} /></span><h2>{applications.length ? 'Оберіть розмову' : 'Від заявки до знайомства'}</h2><p>{applications.length ? 'Ліворуч усі звернення. Тут можна відповісти, переглянути резюме та змінити етап заявки.' : 'Опублікуйте пропозицію. Студент залишить заявку, а ви отримаєте його повідомлення та надані контакти.'}</p><div><span>01 Заявка</span><ArrowUpRight size={15} /><span>02 Розмова</span><ArrowUpRight size={15} /><span>03 Домовленість</span></div></div>}</div>
      {selected && details && <aside className="xbi-details" aria-label="Дані заявки"><header><h3>Дані заявки</h3><button className="xbi-icon-button" aria-label="Закрити дані заявки" onClick={() => setDetails(false)}><X size={18} /></button></header><span className="xbi-avatar xbi-avatar-large">{initials(selected.studentName)}</span><h2>{selected.studentName}</h2><p className="xbi-detail-subtitle">{selected.resumeShared !== false ? selected.resumeSnapshot.headline : opportunity?.title}</p><section><h4>Контакт від студента</h4><p>{selected.contact || 'Не вказано'}</p></section><section><h4>Етап заявки</h4>{closed(selected) ? <p>{APPLICATION_LABELS[selected.status]}</p> : <><select aria-label="Етап заявки" disabled={busy} value={selected.status} onChange={event => { const status = event.target.value as ApplicationStatus; if (status === 'completed') setConfirmClose(selected.id); else void onStatus(selected.id, status) }}><option value="sent" disabled>Нова заявка</option><option value="reviewing">На розгляді</option><option value="invited">Запрошено</option><option value="completed">Завершити</option></select><small>{school ? 'Запрошення означає, що ви запропонували студенту продовжити запис на навчання.' : 'Запрошення означає, що ви запропонували кандидату наступний етап.'}</small></>}</section>{selected.resumeShared !== false ? <><section><h4>Про студента</h4><p>{selected.resumeSnapshot.about || 'Опис не додано'}</p></section><section><h4>Освіта</h4><p>{selected.resumeSnapshot.education || 'Не вказано'}</p></section>{selected.resumeSnapshot.skills.length > 0 && <section><h4>Навички</h4><div className="xbi-skills">{selected.resumeSnapshot.skills.map(skill => <span key={skill}>{skill}</span>)}</div></section>}{selected.resumeSnapshot.experience && <section><h4>Досвід</h4><p>{selected.resumeSnapshot.experience}</p></section>}{selected.resumeSnapshot.projects && <section><h4>Проєкти</h4><p>{selected.resumeSnapshot.projects}</p></section>}{selected.resumeSnapshot.file && onOpenAttachment && <button className="org-button org-button-outline" onClick={() => void onOpenAttachment(selected.resumeSnapshot.file!)}><FileText size={17} />Відкрити резюме PDF</button>}<small className="xbi-snapshot-note">Резюме збережене на момент подання заявки.</small></> : <p className="xbi-snapshot-note">До цієї заявки студент передав лише контакт і повідомлення.</p>}</aside>}
    </div>
    {confirmClose && <CareerModal title="Завершити заявку?" description="Історія залишиться доступною. Нові повідомлення в цій розмові надсилати вже не можна." onClose={() => setConfirmClose(null)}><div className="op-modal-actions"><button className="org-button org-button-outline" onClick={() => setConfirmClose(null)}>Повернутися</button><button className="org-button" disabled={busy} onClick={async () => { if (await onStatus(confirmClose, 'completed')) setConfirmClose(null) }}>Завершити заявку</button></div></CareerModal>}
  </section>
}
