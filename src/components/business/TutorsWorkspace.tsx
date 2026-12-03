import { HighlightedListing, listingHighlight } from './HighlightedListing'
import {useServerPromotionCampaigns,usePromotionRecorder} from './ServerPromotions'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, CalendarDays, Check, ChevronRight, Clock3, GraduationCap, Search, ShieldCheck, Sparkles, Star, X } from 'lucide-react'
import type { TutoringAsyncRepository } from '../../lib/business/supabaseRepository'
import { createLocalTutoringRepository } from '../../lib/business/tutoringRepository'
import { tutorCatalogue, tutorMoney, tutorSettlement, tutorTime, type TutorActor, type TutorBooking, type TutorCommand, type TutorSlot, type TutorProfile, type TutoringState } from '../../lib/business/tutoring'
import { TutorDashboard } from './TutorDashboard'
import { TutorUrgentRequests } from './TutorUrgentRequests'
import { TutorCalendarActions } from './TutorCalendarActions'
import { TutorBookingMessages } from './TutorBookingMessages'
import { BusinessPromotionShelf } from './BusinessPromotions'
import { campaignStatus, promotionLastBump, rankPromotedTargets, readLocalPromotionStore, recordLocalPromotionEvent, type PromotionTarget } from '../../lib/business/promotions'
import './TutorsWorkspace.css'

const LABELS: Record<TutorBooking['status'], string> = { requested: 'Очікує репетитора', awaiting_payment: 'Очікує оплати', confirmed: 'Час підтверджено', paid: 'Заняття підтверджено', completion_requested: 'Підтвердіть проведення', completed: 'Проведено', cancelled: 'Скасовано', disputed: 'На розгляді', expired: 'Час очікування минув' }
const ACTORS: Record<string, TutorActor> = { student: { id: 'student-demo', name: 'Олександра Коваль', role: 'student' }, tutor: { id: 'tutor-demo', role: 'tutor' }, admin: { id: 'admin-demo', role: 'admin' } }
function Initials({ name }: { name: string }) { return <span className="tw-avatar" aria-hidden="true">{name.split(' ').map(n => n[0]).slice(0, 2).join('')}</span> }
function TutorCatalogueCard({ campaignId, targets, visitorId, children }: { campaignId?: string; targets: PromotionTarget[]; visitorId: string; children: ReactNode }) {
 const recordPromotion=usePromotionRecorder()
 const ref = useRef<HTMLElement>(null)
 useEffect(() => {
  if (!campaignId || !ref.current || typeof IntersectionObserver === 'undefined') return
  let timer: ReturnType<typeof setTimeout> | undefined
  let visible = false
  const updateTimer = () => {
   if (timer) clearTimeout(timer)
   timer = undefined
   if (visible && document.visibilityState === 'visible') timer = setTimeout(() => {
    if (visible && document.visibilityState === 'visible') recordPromotion(localStorage, campaignId, visitorId, 'impression', targets)
   }, 1000)
  }
  const observer = new IntersectionObserver(entries => { visible = !!entries[0]?.isIntersecting && entries[0].intersectionRatio >= .5; updateTimer() }, { threshold: [.5] })
  observer.observe(ref.current)
  document.addEventListener('visibilitychange', updateTimer)
  return () => { observer.disconnect(); document.removeEventListener('visibilitychange', updateTimer); if (timer) clearTimeout(timer) }
 }, [campaignId, targets, visitorId])
 return <article className="tw-tutor" ref={ref} onClickCapture={event => { if (campaignId && event.target instanceof Element && event.target.closest('button')) recordPromotion(localStorage, campaignId, visitorId, 'click', targets) }}>{campaignId && <span className="tw-promotion-mark">Реклама · піднято</span>}{children}</article>
}
function BookingCard({ booking: b, mode, busy, run, serverMode = false, onCheckout }: { booking: TutorBooking; mode: 'student' | 'tutor' | 'admin'; busy: boolean; run: (command: TutorCommand, demo?: boolean) => Promise<void>; serverMode?: boolean; onCheckout?: (bookingId:string) => void }) {
 const [note, setNote] = useState(''), [rating, setRating] = useState(5), [showNote, setShowNote] = useState<'cancel' | 'dispute' | 'review' | null>(null)
 const urgent = b.commissionPolicy === 'urgent-confirmation-v1'
 const [now, setNow] = useState(Date.now)
 useEffect(() => { const refresh = () => setNow(Date.now()); const timer = setTimeout(refresh, Math.max(0, Math.min(2147483647, Date.parse(b.startsAt) - Date.now() + 50))); window.addEventListener('focus', refresh); return () => { clearTimeout(timer); window.removeEventListener('focus', refresh) } }, [b.startsAt])
 const paid = !!b.paymentReference
 const action = async (command: TutorCommand, demo = false) => { try { await run(command, demo) } catch { /* parent displays the error */ } }
 return <article className="tw-booking">
  <div className="tw-booking-top"><span className={`tw-status tw-status-${b.status}`}>{LABELS[b.status]}</span><span>{tutorTime(b.startsAt)}</span></div>
  <h3>{b.offerTitle || b.subject}</h3><p>{mode === 'tutor' ? 'Заявка студента' : b.tutorName} <span aria-hidden="true">·</span> {Math.round((Date.parse(b.endsAt) - Date.parse(b.startsAt)) / 60000)} хв</p><p className="tw-booking-topic">{b.topic}</p>
  <div className="tw-booking-price"><strong>{tutorMoney(b.price)}</strong>{mode === 'tutor' && <span>Після комісії {b.commissionBps / 100}%: {tutorMoney(tutorSettlement(b).tutor)}</span>}</div>
  {b.status === 'confirmed' && <p className="tw-small">{mode === 'student' ? 'Оплатіть заняття безпосередньо репетитору за домовленістю в повідомленнях.' : 'Студент оплачує заняття вам напряму за домовленістю в повідомленнях.'} Xelay не приймає оплату уроку. Після заняття обидві сторони підтверджують проведення.</p>}
  {b.holdUntil && ['requested', 'awaiting_payment'].includes(b.status) && <p className="tw-small">{b.status === 'requested' ? 'Очікуємо відповідь' : 'Оплатити потрібно'} до {new Date(b.holdUntil).toLocaleTimeString('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit' })} за Києвом.</p>}
  {urgent && b.status === 'requested' && <p className="tw-small">{mode === 'tutor' ? 'Студент обрав вас. Підтвердьте заняття: після цього нарахується комісія 15%.' : 'Очікуємо остаточне підтвердження репетитора. До цього оплачувати заняття не потрібно.'}</p>}
  {urgent && mode === 'tutor' && <div className="tw-fee-summary"><span>Комісія Xelay · 15%</span><strong>{tutorMoney(tutorSettlement(b).commission)}</strong><span>{b.commissionState === 'due' ? 'До оплати' : b.commissionState === 'void' ? 'Скасовано' : b.commissionState === 'review' || b.commissionState === 'credit_due' ? 'На розгляді' : b.commissionState === 'paid' ? 'Оплачено' : 'Ще не нараховано'}</span></div>}
  {urgent && <p className="tw-small">Термінове заняття. {mode === "tutor" && <>Комісія Xelay: {tutorMoney(tutorSettlement(b).commission)}. </>}{b.status === "cancelled" ? "Заняття скасовано. Неоплачену комісію анульовано; вже оплачену розгляне адміністрація." : b.status === "disputed" ? "Комісія на розгляді. До рішення її не потрібно оплачувати." : "Скасувати можна до початку. Після початку питання скасування та комісії вирішує адміністрація."}</p>}
  {mode === "admin" && (b.recentPairCancellations || 0) >= 3 && <p className="tw-note">Потребує уваги: {b.recentPairCancellations} скасування між цим студентом і репетитором за 30 днів. Перевірте історію домовленостей; це не доказ порушення.</p>}
  {mode === "admin" && !!b.commissionHistory?.length && <details className="tw-small"><summary>Історія комісії та звернень</summary>{b.commissionHistory.map((h, i) => <p key={i}>{tutorTime(h.at)} · {h.action === "urgent.commission.accrued" ? "Комісію нараховано" : h.action === "booking.cancel" ? "Скасування" : h.action === "booking.dispute" ? "Звернення" : "Рішення адміністратора"}{h.note ? `: ${h.note}` : ""}</p>)}</details>}
  {b.note && <p className="tw-note">{b.note}</p>}
  {!serverMode && b.status === 'cancelled' && paid && <p className="tw-small">Демонстраційне скасування. Реального повернення коштів не було.</p>}
  {serverMode && mode === 'student' && b.status === 'awaiting_payment' && (onCheckout ? <button className="tw-primary" disabled={busy} onClick={() => onCheckout(b.id)}>Перейти до оплати {tutorMoney(b.price)}</button> : <p className="tw-small">Оплата ще не підключена. Запис очікує підтвердження платіжного сервісу.</p>)}
  <div className="tw-actions">
   {mode === 'tutor' && b.status === 'requested' && <button disabled={busy} className="tw-primary" onClick={() => void action({ type: 'booking.confirm', id: b.id })}>{urgent ? 'Підтвердити заняття та комісію' : 'Підтвердити час'} <Check size={16} /></button>}
   {!serverMode && mode === 'student' && b.status === 'awaiting_payment' && <button disabled={busy} className="tw-primary" onClick={() => void action({ type: 'booking.demo-pay', id: b.id, reference: `demo-${b.id}` }, true)}>Імітувати оплату {tutorMoney(b.price)}</button>}
   {mode === 'tutor' && ['confirmed', 'paid'].includes(b.status) && <button disabled={busy || Date.parse(b.endsAt) > Date.now()} className="tw-primary" onClick={() => void action({ type: 'booking.complete', id: b.id })}>Заняття проведено</button>}
   {mode === 'student' && b.status === 'completion_requested' && <button disabled={busy} className="tw-primary" onClick={() => void action({ type: 'booking.accept', id: b.id })}>Підтвердити проведення</button>}
   {mode !== 'admin' && (!urgent || Date.parse(b.startsAt) > now) && ['requested', 'awaiting_payment', 'confirmed', 'paid'].includes(b.status) && <button disabled={busy} onClick={() => setShowNote('cancel')}>Скасувати</button>}
   {mode !== 'admin' && ['confirmed', 'paid', 'completion_requested', ...(urgent ? ['completed'] : [])].includes(b.status) && <button disabled={busy} onClick={() => setShowNote('dispute')}>Повідомити про проблему</button>}
   {mode === 'student' && b.status === 'completed' && !b.review && <button disabled={busy} onClick={() => setShowNote('review')}>Залишити відгук <Star size={15} /></button>}
  </div>
  {!serverMode && mode === 'student' && b.status === 'awaiting_payment' && <p className="tw-small">Локальна демонстрація. Гроші не списуються, WayForPay не викликається.</p>}
  {mode === 'tutor' && ['confirmed', 'paid'].includes(b.status) && Date.parse(b.endsAt) > Date.now() && <p className="tw-small">Підтвердити проведення можна після завершення заняття.</p>}
  {showNote && <form className="tw-inline-form" onSubmit={e => { e.preventDefault(); const command: TutorCommand = showNote === 'review' ? { type: 'booking.review', id: b.id, rating, text: note } : { type: showNote === 'cancel' ? 'booking.cancel' : 'booking.dispute', id: b.id, note }; void run(command).then(() => setShowNote(null)).catch(() => {}) }}>
   {showNote === 'review' && <label>Оцінка<select value={rating} onChange={e => setRating(Number(e.target.value))}>{[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{n} з 5</option>)}</select></label>}
   <label>{showNote === 'review' ? 'Ваш відгук' : 'Що сталося?'}<textarea required minLength={5} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></label><div className="tw-actions"><button className="tw-primary" disabled={busy}>Надіслати</button><button type="button" onClick={() => setShowNote(null)}>Назад</button></div>
  </form>}
  {mode === 'admin' && b.status === 'disputed' && <form className="tw-inline-form" onSubmit={e => { e.preventDefault() }}><label>Рішення адміністратора<textarea required minLength={5} value={note} onChange={e => setNote(e.target.value)} /></label><div className="tw-actions"><button disabled={busy || note.trim().length < 5 || Date.parse(b.endsAt) > Date.now()} onClick={() => void action({ type: 'booking.resolve', id: b.id, outcome: 'completed', note })}>Підтвердити проведення</button><button disabled={busy || note.trim().length < 5} onClick={() => void action({ type: 'booking.resolve', id: b.id, outcome: 'cancelled', note })}>Скасувати запис</button></div></form>}
  {mode !== 'admin' && <TutorCalendarActions booking={b} />}
  {b.review && <blockquote className="tw-review"><span><Star size={14} /> {b.review.rating}/5</span>{b.review.text}</blockquote>}
 </article>
}

export function TutorsWorkspace({ mode = 'student', promotionContent, plansContent, onOpenRegular, openOfferId, onOpenHandled, promotionVisitorId = ACTORS.student.id, advertisingEnabled = true, onPromoteOffer, notificationTarget, notificationContent, repository: serverRepository, actor: serverActor, onCheckoutBooking }: { repository?: TutoringAsyncRepository; actor?: TutorActor; onCheckoutBooking?: (bookingId: string) => void; mode?: 'student' | 'tutor' | 'admin'; promotionContent?: ReactNode; plansContent?: ReactNode; onOpenRegular?: (section: 'lessons' | 'finance') => void; openOfferId?: string; onOpenHandled?: () => void; promotionVisitorId?: string; advertisingEnabled?: boolean; onPromoteOffer?: (offerId: string) => void; notificationTarget?: { section: string; entityId?: string; token: number }; notificationContent?: ReactNode }) {
 const localRepo = useMemo(() => createLocalTutoringRepository(), [])
 const actor = serverActor || ACTORS[mode]
 const serverMode = !!serverRepository
 const repo = useMemo(() => serverRepository || { load: async () => localRepo.load(), execute: (command: TutorCommand, demo = false) => localRepo.execute(demo ? { id: 'demo-payment', role: 'demo-payment' } : actor, command) }, [serverRepository, localRepo, actor])
 const operation = useRef({epoch:0,busy:false})
 const [data, setData] = useState<TutoringState | null>(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
 const [tab, setTab] = useState<'find' | 'bookings' | 'profile' | 'messages'>('find'), [query, setQuery] = useState(''), [when, setWhen] = useState<'all' | 'urgent' | 'planned'>('all'), [maxPrice, setMaxPrice] = useState(''), [chosen, setChosen] = useState<TutorSlot | null>(null), [topic, setTopic] = useState(''), [reviewNotes, setReviewNotes] = useState<Record<string, string>>({})
 useEffect(() => { setTab(mode === 'tutor' ? 'bookings' : 'find'); setChosen(null) }, [mode])
 useEffect(() => {
  let alive = true, pending = false
  setData(null)
  const reload = async () => { if (pending || operation.current.busy) return; pending = true; const epoch=operation.current.epoch; try { const next = await repo.load(); if (alive && epoch === operation.current.epoch) setData(next) } catch (e) { if (alive) setError((e as Error).message) } finally { pending = false } }
  void reload()
  const refresh = () => { if (document.visibilityState === 'visible') void reload() }
  const handle = (e: StorageEvent) => { if (!serverMode && e.key === localRepo.storageKey) void reload() }
  const interval = setInterval(refresh, 15000)
  window.addEventListener('storage', handle); window.addEventListener('xelay-tutoring-preview-change', refresh)
  return () => { alive = false; clearInterval(interval); window.removeEventListener('storage', handle); window.removeEventListener('xelay-tutoring-preview-change', refresh) }
 }, [repo, localRepo, serverMode])
 const [conversationId, setConversationId] = useState(''), [notificationFocus, setNotificationFocus] = useState('')
 const handledNotification = useRef<number | null>(null), notificationRef = useRef<HTMLDivElement>(null)
 useEffect(() => {
  if (!notificationTarget || mode !== 'student' || !data || handledNotification.current === notificationTarget.token) return
  const { section, entityId } = notificationTarget
  if (!['bookings', 'messages', 'urgent'].includes(section)) return
  handledNotification.current = notificationTarget.token
  setChosen(null); setNotificationFocus(''); setError(''); setNotice('')
  if (section === 'urgent') { setTab('find'); return }
  setTab(section as 'bookings' | 'messages')
  const target = data.bookings.find(b => b.id === entityId && b.studentId === actor.id)
  if (target) { setConversationId(target.id); setNotificationFocus(target.id) }
  else if (entityId) { setConversationId(''); setNotice('Цей запис уже недоступний. Перегляньте поточний список занять.') }
 }, [notificationTarget, mode, data, actor.id])
 useEffect(() => {
  if (!notificationFocus || tab !== 'bookings') return
  const frame = requestAnimationFrame(() => { notificationRef.current?.scrollIntoView({ block: 'center', behavior: 'auto' }); notificationRef.current?.focus({ preventScroll: true }) })
  return () => cancelAnimationFrame(frame)
 }, [notificationFocus, tab, notificationTarget?.token])
 const handledOffer = useRef<string | null>(null)
 useEffect(() => {
  if (!openOfferId) { handledOffer.current = null; return }
  if (mode !== 'student' || !data || handledOffer.current === openOfferId) return
  handledOffer.current = openOfferId
  const entry = tutorCatalogue(data, { now: Date.now() }).find(item => item.offer.id === openOfferId)
  setTab('find'); setQuery(''); setWhen('all'); setMaxPrice(''); setTopic(''); setNotice('')
  setChosen(entry?.slots[0] || null)
  setError(entry?.slots[0] ? '' : 'Ця пропозиція вже недоступна або в ній не залишилося вільного часу. Оберіть інше заняття.')
  onOpenHandled?.()
 }, [openOfferId, onOpenHandled, mode, data])
 async function run(command: TutorCommand, demo = false) {
  if(operation.current.busy) throw new Error('Зачекайте завершення попередньої дії.')
  operation.current.busy=true; operation.current.epoch++
  setBusy(true); setError(''); setNotice('')
  try { setData(await repo.execute(command, demo)); setNotice(command.type === 'booking.request' ? 'Запит надіслано. Репетитор має підтвердити час.' : command.type === 'booking.demo-pay' ? 'Демонстраційну оплату підтверджено. Гроші не списувались.' : 'Зміни збережено.'); }
  catch (e) { setError((e as Error).message); throw e }
  finally { operation.current.epoch++; operation.current.busy=false; setBusy(false) }
 }
 // React event handlers consume failures after the message has been shown.
 const safeRun = async (command: TutorCommand, demo = false) => { try { await run(command, demo) } catch { /* visible alert */ } }
 const serverPromotions=useServerPromotionCampaigns(data?.offers?.map(o=>o.id)||[],advertisingEnabled&&mode==='student')
 if (!data) return <section className="tw"><p role={error ? 'alert' : 'status'}>{error || 'Завантажуємо репетиторів…'}</p></section>
 const now = Date.now(), ownProfile = data.profiles.find(p => p.ownerId === actor.id)
 const catalogue = tutorCatalogue(data, { query, when, maxPrice: maxPrice ? Number(maxPrice) : undefined, now })
 const promotedTargets: PromotionTarget[] = catalogue.map(({ offer: o, profile: p, slots }) => ({ id: o.id, ownerId: p.ownerId, kind: 'tutor', category: 'tutor', title: o.title, byline: p.name, description: o.description, verified: p.review === 'approved', published: o.status === 'published' && slots.length > 0, closesAt: null, createdAt: o.createdAt }))
 const campaigns = advertisingEnabled ? serverPromotions??readLocalPromotionStore(localStorage).campaigns : []
 const bumps = campaigns.filter(c => promotionLastBump(c, now) !== null && campaignStatus(c, promotedTargets.find(t => t.id === c.target.id), now) === 'active')
 const orderedCatalogue = bumps.length ? rankPromotedTargets(promotedTargets, campaigns, now).flatMap(target => catalogue.filter(entry => entry.offer.id === target.id)) : catalogue
 const bookings = data.bookings.filter(b => mode === 'admin' || (mode === 'student' ? b.studentId === actor.id : b.tutorId === ownProfile?.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
 const selectedProfile = chosen ? data.profiles.find(p => p.id === chosen.tutorId) : null
 const selectedOffer = chosen ? (data.offers || []).find(o => o.id === (chosen.offerId || `offer-${chosen.tutorId}`)) : null
 if (mode === 'tutor' && !ownProfile) return <NewTutorProfile actor={actor} busy={busy} run={run} error={error} />
 if (mode === 'tutor' && ownProfile) return <TutorDashboard loadRegular={serverRepository?.loadRegular} serverMode={serverMode} data={data} profile={ownProfile} actor={actor} busy={busy} error={error} notice={notice} run={run} renderBooking={b => <BookingCard booking={b} mode="tutor" busy={busy} run={run} serverMode={serverMode} onCheckout={onCheckoutBooking} />} promotionContent={promotionContent} plansContent={plansContent} onOpenRegular={onOpenRegular} onPromoteOffer={onPromoteOffer} notificationTarget={notificationTarget} notificationContent={notificationContent} />
 return <section className="tw">
  <header className="tw-heading"><div><span className="tw-eyebrow">{mode === 'student' ? 'Індивідуальні заняття' : 'Перевірка та підтримка'}</span><h1>Репетитори</h1><p>{mode === 'student' ? 'Оберіть тему, викладача й зручний час.' : 'Перевіряйте профілі та звернення щодо занять.'}</p></div>{notificationContent}<span className="tw-hero-icon"><GraduationCap size={38} strokeWidth={1.25} /></span></header>
  {!serverMode && <div className="tw-demo-note"><ShieldCheck size={16} /><span>Службові приклади. Зміни зберігаються лише в цьому браузері.</span></div>}
  {error && <p className="tw-alert" role="alert">{error}</p>}{notice && <p className="tw-notice" role="status">{notice}</p>}
  {mode !== 'admin' && <nav className="tw-tabs" aria-label="Репетитори"><button className={tab === 'find' ? 'is-active' : ''} aria-current={tab === 'find' ? 'page' : undefined} onClick={() => setTab('find')}>Знайти викладача</button><button className={tab === 'bookings' ? 'is-active' : ''} aria-current={tab === 'bookings' ? 'page' : undefined} onClick={() => setTab('bookings')}>Мої заняття <span>{bookings.length}</span></button><button className={tab === 'messages' ? 'is-active' : ''} aria-current={tab === 'messages' ? 'page' : undefined} onClick={() => setTab('messages')}>Повідомлення</button></nav>}
  {mode === 'student' && tab === 'messages' && <TutorBookingMessages initialBookingId={conversationId} bookings={bookings} messages={data.messages || []} actor={actor} busy={busy} run={run} />}
  {mode === 'student' && tab === 'find' && <><TutorUrgentRequests data={data} actor={actor} busy={busy} run={run} onBooking={() => setTab('bookings')} /><div className="tw-filters"><label className="tw-search"><Search size={18} /><input aria-label="Предмет, тема або ім’я репетитора" placeholder="Предмет, тема або ім’я" value={query} onChange={e => setQuery(e.target.value)} /></label><div className="tw-segment"><button aria-pressed={when === 'all'} className={when === 'all' ? 'is-active' : ''} onClick={() => setWhen('all')}>Будь-коли</button><button aria-pressed={when === 'urgent'} className={when === 'urgent' ? 'is-active' : ''} onClick={() => setWhen('urgent')}><Sparkles size={14} /> До 24 годин</button><button aria-pressed={when === 'planned'} className={when === 'planned' ? 'is-active' : ''} onClick={() => setWhen('planned')}>Запланувати</button></div><label className="tw-price-filter"><span>До</span><input type="number" min={0} aria-label="Максимальна ціна заняття" placeholder="будь-якої суми" value={maxPrice} onChange={e => setMaxPrice(e.target.value)} /><span>грн</span></label></div>
   {advertisingEnabled && <BusinessPromotionShelf targets={promotedTargets} visitorId={promotionVisitorId} category="tutor" onOpen={id => { const item = catalogue.find(entry => entry.offer.id === id); if (item?.slots[0]) { setChosen(item.slots[0]); setTopic(''); setError('') } }} />}
   <div className="tw-catalog">{orderedCatalogue.map(({ profile: p, offer: o, slots: times }) => <HighlightedListing key={o.id} campaign={listingHighlight(campaigns,promotedTargets,o.id)} targets={promotedTargets} visitorId={promotionVisitorId}><TutorCatalogueCard visitorId={promotionVisitorId} campaignId={bumps.find(c => c.target.id === o.id)?.id} targets={promotedTargets}><div className="tw-tutor-heading"><Initials name={p.name} /><div><span className="tw-verified"><ShieldCheck size={13} /> Перевірений профіль</span><h2>{p.name}</h2><p>{o.subject}</p></div></div><h3 className="tw-catalog-offer-title">{o.title}</h3><p className="tw-about">{o.description}</p><div className="tw-topic-tags">{p.topics.split(',').slice(0, 3).map(t => <span key={t}>{t.trim()}</span>)}</div><div className="tw-tutor-meta"><span><Clock3 size={15} /> {o.minutes} хв</span><span>{p.languages}</span>{p.priority === 'urgent' && <span>Бере термінові заняття</span>}</div><div className="tw-rate"><strong>{tutorMoney(o.price)}</strong><span>за заняття</span></div><div className="tw-time-choices">{times.slice(0, 3).map(s => <button key={s.id} disabled={busy} onClick={() => { setChosen(s); setTopic(''); setError('') }}>{tutorTime(s.startsAt)}<ChevronRight size={15} /></button>)}{!times.length && <p className="tw-small">Наразі немає відкритих годин.</p>}</div></TutorCatalogueCard></HighlightedListing>)}</div>
   {!catalogue.length && <div className="tw-empty"><Search size={28} /><h2>Поки немає відповідного часу</h2><p>Спробуйте інший день, тему або бюджет.</p><button onClick={() => { setQuery(''); setWhen('all'); setMaxPrice('') }}>Скинути фільтри</button></div>}
   {chosen && selectedProfile && selectedOffer && <div className="tw-reserve" role="region" aria-label="Запис на заняття"><div className="tw-panel-heading"><div><span className="tw-eyebrow">Ваше заняття</span><h2>{selectedOffer.title}</h2></div><button aria-label="Закрити запис" onClick={() => setChosen(null)}><X size={20} /></button></div><p>{selectedProfile.name} · {tutorTime(chosen.startsAt)} · {tutorMoney(selectedOffer.price)}</p><form className="tw-form" onSubmit={e => { e.preventDefault(); void run({ type: 'booking.request', slotId: chosen.id, topic }).then(() => { setChosen(null); setTab('bookings') }).catch(() => {}) }}><label>Що хочете розібрати?<textarea autoFocus required minLength={5} maxLength={1000} placeholder="Наприклад, інтеграли методом підстановки. Знаю основи, але плутаюсь із заміною змінної." value={topic} onChange={e => setTopic(e.target.value)} /></label><p className="tw-small">Спочатку репетитор підтвердить час. До цього оплата не потрібна. Запит діє 10 хвилин.</p><button className="tw-primary" disabled={busy}>Надіслати запит <ArrowRight size={17} /></button></form></div>}
  </>}
  {((mode !== 'admin' && tab === 'bookings') || mode === 'admin') && <>
   {mode === 'admin' && <section className="tw-panel tw-moderation"><h2>Профілі на перевірці</h2>{!data.profiles.some(p => p.review === 'pending') && <p className="tw-muted">Нових заявок немає. Репетитор може надіслати профіль зі свого кабінету.</p>}{data.profiles.filter(p => p.review === 'pending').map(p => <article key={p.id}><h3>{p.name} · {p.subject}</h3><p>{p.about}</p><p>{p.topics} · {tutorMoney(p.price)} / {p.minutes} хв</p><label>Коментар до перевірки<textarea value={reviewNotes[p.id] || ''} onChange={e => setReviewNotes(n => ({ ...n, [p.id]: e.target.value }))} /></label><div className="tw-actions"><button className="tw-primary" disabled={busy} onClick={() => void safeRun({ type: 'profile.review', id: p.id, expectedRevision: p.revision, status: 'approved', note: reviewNotes[p.id] || '' })}>Схвалити</button><button disabled={busy || (reviewNotes[p.id] || '').trim().length < 5} onClick={() => void safeRun({ type: 'profile.review', id: p.id, expectedRevision: p.revision, status: 'changes', note: reviewNotes[p.id] || '' })}>Повернути на уточнення</button></div></article>)}</section>}
   <div className="tw-bookings">{bookings.map(b => <div key={b.id} ref={notificationFocus === b.id ? notificationRef : undefined} tabIndex={-1} style={notificationFocus === b.id ? { outline: '2px solid var(--tw-accent)', outlineOffset: 4, borderRadius: 16 } : undefined}><BookingCard booking={b} mode={mode} busy={busy} run={run} serverMode={serverMode} onCheckout={onCheckoutBooking} /></div>)}</div>{!bookings.length && <div className="tw-empty"><CalendarDays size={30} /><h2>Тут будуть заняття</h2><p>{mode === 'student' ? 'Оберіть викладача й надішліть запит на зручний час.' : 'Нові записи з’являться, коли студент обере вільний час.'}</p>{mode === 'student' && <button className="tw-primary" onClick={() => setTab('find')}>Знайти викладача <ArrowRight size={16} /></button>}</div>}
  </>}
 </section>
}

function NewTutorProfile({actor,busy,run,error}:{actor:TutorActor;busy:boolean;run:(command:TutorCommand)=>Promise<void>;error:string}) {
 const [draft,setDraft]=useState<TutorProfile>({id:'',ownerId:actor.id,name:'',subject:'',topics:'',about:'',languages:'Українська',price:400,minutes:60,review:'draft',reviewNote:'',revision:0,priority:'any'})
 return <section className="tw tw-panel"><h1>Профіль репетитора</h1><p>Розкажіть про себе. Після збереження можна надіслати профіль на перевірку й підготувати пропозиції занять.</p>{error&&<p role="alert" className="tw-alert">{error}</p>}<form className="tw-form" onSubmit={e=>{e.preventDefault();void run({type:'profile.save',profile:draft,expectedRevision:0}).catch(()=>{})}}>{([{key:'name',label:'Ім’я та прізвище'},{key:'subject',label:'Основний предмет'},{key:'topics',label:'Теми, які пояснюєте'},{key:'languages',label:'Мови занять'}] as const).map(f=><label key={f.key}>{f.label}<input required maxLength={150} value={draft[f.key]} onChange={e=>setDraft(d=>({...d,[f.key]:e.target.value}))}/></label>)}<label>Про вас і досвід<textarea required minLength={40} maxLength={2000} value={draft.about} onChange={e=>setDraft(d=>({...d,about:e.target.value}))}/></label><button className="tw-primary" disabled={busy}>Зберегти профіль</button></form></section>
}
