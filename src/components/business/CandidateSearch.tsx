import { useEffect, useRef, useState } from 'react'
import { useOpportunities } from '../opportunities/OpportunitiesContext'
import { CareerModal, Field } from '../opportunities/shared'
import type { CandidateFilters, CandidateProfile, CandidateSearchPage } from '../../lib/opportunities/recruiting'
import type { Opportunity } from '../../lib/opportunities/types'
import { AudienceFields } from './AudienceFields'
import './RecruitingWorkspace.css'

export function CandidateSearch({ companyId, offers, onInvitation }: { companyId: string; offers: Opportunity[]; onInvitation: (id: string) => void }) {
  const { repository } = useOpportunities()
  const [filters, setFilters] = useState<CandidateFilters>({}); const [page, setPage] = useState<CandidateSearchPage | null>(null)
  const [skillsText, setSkillsText] = useState('')
  const appliedFilters = useRef<CandidateFilters>({})
  const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const [candidate, setCandidate] = useState<CandidateProfile | null>(null); const [message, setMessage] = useState(''); const [listingId, setListingId] = useState('')
  const controller = useRef<AbortController | null>(null); const sequence = useRef(0); const sending = useRef(false)
  const request = useRef<{ value: string; id: string } | null>(null)
  const refreshSearch=useRef(()=>{});refreshSearch.current=()=>{if(!busy&&!candidate&&document.visibilityState==='visible')void search(false,appliedFilters.current)}
  useEffect(()=>{const refresh=()=>refreshSearch.current();const timer=setInterval(refresh,20000);window.addEventListener('focus',refresh);return()=>{clearInterval(timer);window.removeEventListener('focus',refresh)}},[companyId])
  async function search(next = false, initial?: CandidateFilters) {
    if (!repository.candidates) return
    controller.current?.abort(); const current = ++sequence.current; controller.current = new AbortController(); setBusy(true); setError('')
    try { const query = initial || (next ? appliedFilters.current : filters); if (!next) appliedFilters.current = query; const result = await repository.candidates(companyId, { ...query, cursor: next ? page?.nextCursor || undefined : undefined }, controller.current.signal); if (current === sequence.current) setPage(previous => next && previous ? { ...result, items: [...previous.items, ...result.items] } : result) }
    catch (e) { if (current === sequence.current && !controller.current?.signal.aborted) setError(e instanceof Error ? e.message : 'Пошук недоступний.') }
    finally { if (current === sequence.current) setBusy(false) }
  }
  useEffect(() => { setFilters({}); setSkillsText(''); setPage(null); void search(false, {}); return () => { sequence.current++; controller.current?.abort() } }, [companyId, repository])
  async function invite() {
    if (!candidate || !repository.recruiting || sending.current) return
    const value = JSON.stringify({ student: candidate.id, listingId, message: message.trim() }); if (request.current?.value !== value) request.current = { value, id: crypto.randomUUID() }
    sending.current = true; setBusy(true); setError('')
    try { const result = await repository.recruiting({ action: 'invite', companyId, studentId: candidate.id, listingId: listingId || undefined, body: message.trim(), requestId: request.current.id }); request.current = null; setCandidate(null); if (result.invitations[0]) onInvitation(result.invitations[0].id) }
    catch (e) { setError(e instanceof Error ? e.message : 'Не вдалося надіслати запрошення.') }
    finally { sending.current = false; setBusy(false) }
  }
  return <section className="org-recruiting"><header><h1>Пошук студентів</h1><p>Тут лише студенти, які відкрили своє резюме для компаній. Приватні контакти й документи не показуються.</p></header><form onSubmit={e => { e.preventDefault(); void search() }}><AudienceFields companyId={companyId} value={filters} options={page || undefined} onChange={a => setFilters(v => ({ ...v, facultyId: undefined, programmeId: undefined, years: [], studyLevels: [], interests: [], ...a }))} /><div className="org-form-grid"><Field label="Ім’я, посада або опис"><input maxLength={120} value={filters.query || ''} onChange={e => setFilters(v => ({ ...v, query: e.target.value }))} /></Field><Field label="Навички через кому"><input maxLength={500} value={skillsText} onChange={e => { setSkillsText(e.target.value); setFilters(v => ({ ...v, skills: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })) }} /></Field><Field label="Місто"><input maxLength={120} value={filters.city || ''} onChange={e => setFilters(v => ({ ...v, city: e.target.value }))} /></Field><Field label="Формат"><select value={filters.format || ''} onChange={e => setFilters(v => ({ ...v, format: e.target.value }))}><option value="">Будь-який</option><option value="remote">Дистанційно</option><option value="office">На місці</option><option value="hybrid">Гібридно</option></select></Field></div><button className="org-button" disabled={busy}>{busy ? 'Шукаємо…' : 'Знайти студентів'}</button></form>{error && <p className="org-error" role="alert">{error}</p>}{page && <><p>Нових запрошень доступно: {page.invitesRemaining}. Ліміт рахується за останні 30 днів.</p><div className="org-candidate-grid">{page.items.map(c => <article key={c.id}><h2>{c.fullName}</h2><strong>{c.headline}</strong><p>{c.programme} · {c.faculty}</p><p>{c.year ? `${c.year} курс` : ''} · {c.city} · {c.format}</p><p>{c.about}</p><div className="org-tags">{c.skills.map(s => <span key={s}>{s}</span>)}</div><button className="org-button org-button-outline" disabled={busy || page.invitesRemaining < 1} onClick={() => { setCandidate(c); setMessage(''); setListingId(''); setError('') }}>Запросити до розмови</button></article>)}</div>{!page.items.length && <p>За цими умовами нікого не знайдено. Спробуйте ширший пошук.</p>}{page.nextCursor && <button className="org-button org-button-outline" disabled={busy} onClick={() => void search(true)}>Показати ще</button>}</>}{candidate && <CareerModal title={`Запросити: ${candidate.fullName}`} onClose={() => { if (!busy) setCandidate(null) }}><form onSubmit={e => { e.preventDefault(); void invite() }}><Field label="Пропозиція"><select value={listingId} onChange={e => setListingId(e.target.value)}><option value="">Знайомство без конкретної пропозиції</option>{offers.filter(o => o.status === 'approved').map(o => <option key={o.id} value={o.id}>{o.title}</option>)}</select></Field><Field label="Що пропонуєте"><textarea required rows={5} maxLength={2000} value={message} onChange={e => setMessage(e.target.value)} /></Field><p>Одне запрошення на студента від компанії. Подальше листування відкриється після його згоди.</p>{error && <p role="alert">{error}</p>}<button className="org-button" disabled={busy || !message.trim()}>{busy ? 'Надсилаємо…' : 'Надіслати запрошення'}</button></form></CareerModal>}</section>
}
