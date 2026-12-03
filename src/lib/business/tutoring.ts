import { hryvniasToMinor, serviceCommissionMinor } from './serviceAccounting'

export type TutorReview = 'draft' | 'pending' | 'approved' | 'changes'
export type TutorPriority = 'urgent' | 'planned' | 'any'
export interface TutorOffer { id: string; tutorId: string; title: string; subject: string; description: string; price: number; minutes: number; status: 'draft' | 'published' | 'paused'; revision: number; createdAt: string; updatedAt: string }
export interface TutorMessage { id: string; bookingId: string; authorId: string; authorRole: 'student' | 'tutor'; body: string; createdAt: string }
export interface TutorUrgentRequest { id: string; studentId: string; subject: string; topic: string; budget: number; startsAt: string; minutes: number; status: 'open' | 'matched' | 'cancelled' | 'expired'; bookingId: string | null; createdAt: string }
export interface TutorUrgentReply { commissionPolicy?: string; id: string; requestId: string; tutorId: string; offerId: string; price: number; message: string; status: 'pending' | 'accepted' | 'declined' | 'withdrawn'; createdAt: string }
export type BookingStatus = 'requested' | 'awaiting_payment' | 'confirmed' | 'paid' | 'completion_requested' | 'completed' | 'cancelled' | 'disputed' | 'expired'
export interface TutorActor { name?: string; id: string; role: 'student' | 'tutor' | 'admin' | 'demo-payment' }
export interface TutorProfile { id: string; ownerId: string; name: string; subject: string; topics: string; about: string; languages: string; price: number; minutes: number; review: TutorReview; reviewNote: string; revision: number; priority?: TutorPriority; acceptsUrgent?: boolean }
export interface TutorSlot { id: string; tutorId: string; startsAt: string; endsAt: string; offerId?: string; urgentRequestId?: string; reserved?: boolean }
export interface TutorBooking { commissionHistory?: { action: string; at: string; note?: string | null }[]; commissionBeforeReview?: string | null; commissionPolicy?: string | null; commissionState?: string | null; recentPairCancellations?: number; studentName?: string; id: string; tutorId: string; studentId: string; slotId: string; topic: string; startsAt: string; endsAt: string; status: BookingStatus; price: number; commissionBps: number; tutorName: string; subject: string; holdUntil: string | null; paymentReference: string | null; createdAt: string; review: { rating: number; text: string } | null; note: string; offerId?: string; offerTitle?: string }
export interface TutoringState { version: 1; profiles: TutorProfile[]; slots: TutorSlot[]; bookings: TutorBooking[]; audit: { id: string; actorId: string; action: string; entityId: string; at: string }[]; offers?: TutorOffer[]; messages?: TutorMessage[]; urgentRequests?: TutorUrgentRequest[]; urgentReplies?: TutorUrgentReply[] }
export type TutorCommand =
 | { type: 'profile.save'; profile: TutorProfile; expectedRevision: number }
 | { type: 'profile.submit'; id: string; expectedRevision: number }
 | { type: 'profile.review'; id: string; expectedRevision: number; status: 'approved' | 'changes'; note: string }
 | { type: 'profile.urgent'; id: string; enabled: boolean; expectedRevision: number }
 | { type: 'profile.priority'; id: string; priority: TutorPriority; expectedRevision: number }
 | { type: 'offer.save'; offer: TutorOffer; expectedRevision: number }
 | { type: 'offer.publish'; id: string; expectedRevision: number }
 | { type: 'offer.pause'; id: string; expectedRevision: number }
 | { type: 'slot.add'; tutorId: string; startsAt: string; offerId?: string }
 | { type: 'slot.remove'; id: string }
 | { type: 'booking.request'; slotId: string; topic: string }
 | { type: 'booking.confirm'; id: string }
 | { type: 'booking.demo-pay'; id: string; reference: string }
 | { type: 'booking.complete'; id: string }
 | { type: 'booking.accept'; id: string }
 | { type: 'booking.cancel'; id: string; note: string }
 | { type: 'booking.dispute'; id: string; note: string }
 | { type: 'booking.resolve'; id: string; outcome: 'completed' | 'cancelled'; note: string }
 | { type: 'booking.review'; id: string; rating: number; text: string }
 | { type: 'booking.message'; id: string; body: string; clientRequestId?: string }
 | { type: 'urgent.create'; subject: string; topic: string; budget: number; startsAt: string; minutes: number }
 | { type: 'urgent.cancel'; id: string }
 | { type: 'urgent.reply'; commissionPolicy?: 'urgent-confirmation-v1'; requestId: string; offerId: string; price: number; message: string }
 | { type: 'urgent.withdraw'; id: string }
 | { type: 'urgent.accept'; id: string }

const HOLD_MS = 10 * 60 * 1000
const RESERVED: BookingStatus[] = ['requested', 'awaiting_payment', 'confirmed', 'paid', 'completion_requested', 'completed', 'disputed']
function ensure(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
const trimmed = (value: string, max: number) => value.trim().slice(0, max)
export const tutorMoney = (value: number) => new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 }).format(value) + ' грн'
export const tutorDay = (value: string | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value))
export function tutorTime(value: string) { return new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) }
export function tutorSettlement(booking: Pick<TutorBooking, 'price' | 'commissionBps'>) {
 const grossMinor = hryvniasToMinor(booking.price)
 const commissionMinor = serviceCommissionMinor(grossMinor, booking.commissionBps)
 return { commission: commissionMinor / 100, tutor: (grossMinor - commissionMinor) / 100 }
}
export function expireTutorHolds(state: TutoringState, now: number): TutoringState {
 return { ...state, urgentRequests: state.urgentRequests?.map(r => r.status === 'open' && Date.parse(r.startsAt) <= now ? { ...r, status: 'expired' } : r), bookings: state.bookings.map(b => (b.status === 'requested' || b.status === 'awaiting_payment') && (Date.parse(b.holdUntil || '') <= now || Date.parse(b.startsAt) <= now) ? { ...b, status: 'expired', holdUntil: null } : b) }
}
export function isTutorSlotAvailable(state: TutoringState, slot: TutorSlot, now: number) {
 return !slot.reserved && Date.parse(slot.startsAt) > now && !expireTutorHolds(state, now).bookings.some(b => b.tutorId === slot.tutorId && RESERVED.includes(b.status) && overlaps(b, slot))
}
function overlaps(a: { startsAt: string; endsAt: string }, b: { startsAt: string; endsAt: string }) { return Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt) }

export function normalizeTutoringState(input: TutoringState): TutoringState & { offers: TutorOffer[]; messages: TutorMessage[]; urgentRequests: TutorUrgentRequest[]; urgentReplies: TutorUrgentReply[] } {
 const state = structuredClone(input)
 // Existing demo profiles were themselves the only offer. Keep them and every booking intact.
 state.offers ??= state.profiles.map(p => ({ id: `offer-${p.id}`, tutorId: p.id, title: p.subject, subject: p.subject, description: p.about, price: p.price, minutes: p.minutes, status: p.review === 'approved' ? 'published' : 'draft', revision: 1, createdAt: '2026-12-02T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z' }))
 state.messages ??= []
 state.urgentRequests ??= []
 state.urgentReplies ??= []
 state.profiles = state.profiles.map(p => ({ ...p, priority: p.priority || 'any' }))
 return state as TutoringState & { offers: TutorOffer[]; messages: TutorMessage[]; urgentRequests: TutorUrgentRequest[]; urgentReplies: TutorUrgentReply[] }
}

const subjectKey = (subject: string) => subject.trim().toLocaleLowerCase('uk')
export function urgentRequestMatchesOffer(request: TutorUrgentRequest, offer: TutorOffer) { return subjectKey(request.subject) === subjectKey(offer.subject) }
export function tutorUrgentShortlist(input: TutoringState, request: TutorUrgentRequest, now = Date.now()) {
 const state = normalizeTutoringState(expireTutorHolds(input, now)), interval = { startsAt: request.startsAt, endsAt: new Date(Date.parse(request.startsAt) + request.minutes * 60000).toISOString() }
 if (request.status !== 'open' || Date.parse(request.startsAt) <= now) return []
 return state.offers.filter(o => o.status === 'published' && urgentRequestMatchesOffer(request, o)).flatMap(offer => {
  const profile = state.profiles.find(p => p.id === offer.tutorId && p.review === 'approved' && p.ownerId !== request.studentId)
  if (!profile || profile.acceptsUrgent === false || state.bookings.some(b => b.tutorId === profile.id && RESERVED.includes(b.status) && overlaps(b, interval))) return []
  // Published slots advertise availability. Only an actual reservation occupies time;
  // an urgent lesson may use part of a larger free slot at terms the tutor confirms.
  return [{ profile, offer }]
 }).sort((a, b) => Number(b.profile.priority === 'urgent') - Number(a.profile.priority === 'urgent') || a.offer.price - b.offer.price)
}

export function tutorCatalogue(input: TutoringState, options: { query?: string; maxPrice?: number; when?: 'all' | 'urgent' | 'planned'; now?: number } = {}) {
 const state = normalizeTutoringState(input), now = options.now ?? Date.now(), query = (options.query || '').trim().toLocaleLowerCase('uk')
 const entries = state.offers.flatMap(offer => {
  const profile = state.profiles.find(p => p.id === offer.tutorId)
  if (!profile || profile.review !== 'approved' || offer.status !== 'published' || (options.maxPrice !== undefined && offer.price > options.maxPrice)) return []
  if (!`${offer.title} ${offer.subject} ${offer.description} ${profile.name} ${profile.topics}`.toLocaleLowerCase('uk').includes(query)) return []
  const slots = state.slots.filter(s => !s.urgentRequestId && s.tutorId === profile.id && (s.offerId ? s.offerId === offer.id : offer.id === `offer-${profile.id}`) && isTutorSlotAvailable(state, s, now) && (options.when === 'urgent' ? Date.parse(s.startsAt) <= now + 86400000 : options.when === 'planned' ? Date.parse(s.startsAt) > now + 86400000 : true)).sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  if (options.when && options.when !== 'all' && !slots.length) return []
  return [{ offer, profile, slots }]
 })
 return entries.sort((a, b) => {
  const match = (p: TutorProfile) => options.when && options.when !== 'all' && p.priority === options.when ? 1 : 0
  return match(b.profile) - match(a.profile) || (a.slots[0]?.startsAt || 'z').localeCompare(b.slots[0]?.startsAt || 'z') || a.offer.title.localeCompare(b.offer.title)
 })
}

export function tutorAnalytics(state: TutoringState, tutorId: string, days: number | null = 30, now = Date.now()) {
 const since = days === null ? 0 : now - days * 86400000
 const all = state.bookings.filter(b => b.tutorId === tutorId)
 const requests = all.filter(b => Date.parse(b.createdAt) >= since && Date.parse(b.createdAt) <= now)
 const completed = all.filter(b => b.status === 'completed' && Date.parse(b.endsAt) >= since && Date.parse(b.endsAt) <= now)
 const pending = all.filter(b => ['confirmed', 'paid', 'completion_requested', 'disputed'].includes(b.status))
 const gross = completed.reduce((sum, b) => sum + b.price, 0), commission = completed.reduce((sum, b) => sum + tutorSettlement(b).commission, 0)
 const buckets = Array.from({ length: 7 }, (_, index) => {
  const end = now - (6 - index) * (days || 30) / 7 * 86400000, start = end - (days || 30) / 7 * 86400000
  const items = all.filter(b => Date.parse(b.createdAt) > start && Date.parse(b.createdAt) <= end)
  return { at: new Date(end).toISOString(), count: items.length }
 })
 return { requests, completed, pending, gross, commission, net: Math.round((gross - commission) * 100) / 100, pendingGross: pending.reduce((sum, b) => sum + b.price, 0), newRequests: all.filter(b => b.status === 'requested').length, upcoming: all.filter(b => ['confirmed', 'paid', 'awaiting_payment'].includes(b.status) && Date.parse(b.endsAt) > now).length, students: new Set(completed.map(b => b.studentId)).size, buckets }
}

/** Pure local domain. Production must run these rules on the server with authenticated actors and row locks. */
export function applyTutorCommand(input: TutoringState, actor: TutorActor, command: TutorCommand, options: { now?: number; id?: () => string; allowDemoPayments?: boolean; directPayments?: boolean } = {}): TutoringState {
 const now = options.now ?? Date.now(), id = options.id ?? (() => crypto.randomUUID()), at = new Date(now).toISOString()
 const state = normalizeTutoringState(expireTutorHolds(input, now))
 let entityId = ''
 const profile = (key: string) => { const p = state.profiles.find(p => p.id === key); ensure(p, 'Репетитора не знайдено.'); return p }
 const own = (p: TutorProfile) => ensure(actor.role === 'tutor' && p.ownerId === actor.id, 'Ця дія доступна репетитору цього заняття.')
 const booking = (key: string) => { const b = state.bookings.find(b => b.id === key); ensure(b, 'Запис не знайдено.'); entityId = b.id; return b }
 const participant = (b: TutorBooking) => ensure((actor.role === 'student' && b.studentId === actor.id) || (actor.role === 'tutor' && profile(b.tutorId).ownerId === actor.id), 'Немає доступу до цього запису.')
 const offer = (key: string) => { const o = state.offers.find(o => o.id === key); ensure(o, 'Пропозицію не знайдено.'); own(profile(o.tutorId)); entityId = o.id; return o }
 switch (command.type) {
 case 'profile.urgent': {
  const p = state.profiles.find(p => p.id === command.id)
  ensure(p && p.ownerId === actor.id, 'Немає доступу до цього репетитора.')
  ensure(p.revision === command.expectedRevision, 'Дані змінено. Оновіть сторінку.')
  ensure(typeof command.enabled === 'boolean', 'Оберіть доступність.')
  p.acceptsUrgent = command.enabled; p.revision++; entityId = p.id; break
 }
 case 'profile.priority': {
  const p = profile(command.id); own(p)
  ensure(p.revision === command.expectedRevision, 'Профіль змінився. Оновіть сторінку.')
  ensure(['urgent', 'planned', 'any'].includes(command.priority), 'Оберіть пріоритет занять.')
  p.priority = command.priority; p.revision++; entityId = p.id; break
 }
 case 'offer.save': {
  const next = command.offer, p = profile(next.tutorId); own(p)
  const existing = state.offers.find(o => o.id === next.id)
  ensure(!existing || existing.tutorId === p.id, 'Немає доступу до цієї пропозиції.')
  ensure(existing ? existing.revision === command.expectedRevision : command.expectedRevision === 0, 'Пропозицію вже змінено. Оновіть сторінку.')
  ensure(Number.isInteger(next.price) && next.price >= 50 && next.price <= 10000, 'Вкажіть ціну від 50 до 10 000 грн.')
  ensure(Number.isInteger(next.minutes) && next.minutes >= 15 && next.minutes <= 240, 'Вкажіть тривалість від 15 до 240 хвилин.')
  ensure(!existing || existing.minutes === next.minutes || !state.slots.some(s => s.tutorId === p.id && (s.offerId === existing.id || (!s.offerId && existing.id === `offer-${p.id}`)) && Date.parse(s.endsAt) > now), 'Спочатку приберіть майбутні години цієї пропозиції, перш ніж змінювати тривалість.')
  const saved: TutorOffer = { id: existing?.id || id(), tutorId: p.id, title: trimmed(next.title, 120), subject: trimmed(next.subject, 100), description: trimmed(next.description, 2000), price: next.price, minutes: next.minutes, status: 'draft', revision: (existing?.revision || 0) + 1, createdAt: existing?.createdAt || at, updatedAt: at }
  if (existing) Object.assign(existing, saved); else state.offers.push(saved)
  entityId = saved.id; break
 }
 case 'offer.publish': {
  const o = offer(command.id), p = profile(o.tutorId)
  ensure(o.revision === command.expectedRevision, 'Пропозицію вже змінено. Оновіть сторінку.')
  ensure(p.review === 'approved', 'Спочатку дочекайтеся перевірки профілю репетитора.')
  ensure(o.title.length >= 5 && o.subject.length >= 3 && o.description.length >= 40, 'Заповніть назву, предмет і опис заняття щонайменше 40 символів.')
  ensure(o.status !== 'published', 'Цю пропозицію вже опубліковано.')
  o.status = 'published'; o.revision++; o.updatedAt = at; break
 }
 case 'offer.pause': {
  const o = offer(command.id); ensure(o.revision === command.expectedRevision, 'Пропозицію вже змінено. Оновіть сторінку.')
  ensure(o.status === 'published', 'Призупинити можна опубліковану пропозицію.')
  o.status = 'paused'; o.revision++; o.updatedAt = at; break
 }
 case 'profile.save': {
  const p = profile(command.profile.id); own(p)
  ensure(p.revision === command.expectedRevision, 'Профіль змінився. Оновіть сторінку перед збереженням.')
  const next = command.profile
  ensure(Number.isInteger(next.price) && next.price >= 50 && next.price <= 10000, 'Вкажіть ціну від 50 до 10 000 грн.')
  ensure(Number.isInteger(next.minutes) && next.minutes >= 15 && next.minutes <= 240, 'Вкажіть тривалість від 15 до 240 хвилин.')
  ensure(next.minutes === p.minutes || !state.slots.some(s => s.tutorId === p.id && Date.parse(s.endsAt) > now), 'Спочатку приберіть майбутні години, перш ніж змінювати тривалість заняття.')
  Object.assign(p, { name: trimmed(next.name, 100), subject: trimmed(next.subject, 100), topics: trimmed(next.topics, 500), about: trimmed(next.about, 2000), languages: trimmed(next.languages, 100), price: next.price, minutes: next.minutes, review: 'draft', reviewNote: '', revision: p.revision + 1 })
  entityId = p.id; break
 }
 case 'profile.submit': {
  const p = profile(command.id); own(p)
  ensure(p.revision === command.expectedRevision, 'Профіль змінився. Оновіть сторінку.')
  ensure(p.name.length >= 3 && p.subject.length >= 3 && p.about.length >= 40 && p.topics.length >= 3 && p.languages.length >= 2, 'Заповніть ім’я, предмет, теми, мови та опис досвіду (щонайменше 40 символів).')
  ensure(p.review === 'draft' || p.review === 'changes', 'Профіль уже передано на перевірку.')
  p.review = 'pending'; p.revision++; entityId = p.id; break
 }
 case 'profile.review': {
  ensure(actor.role === 'admin', 'Потрібен доступ адміністратора.')
  const p = profile(command.id); ensure(p.review === 'pending', 'На перевірці немає цієї версії профілю.')
  ensure(p.revision === command.expectedRevision, 'Профіль змінився. Перевірте актуальну версію.')
  ensure(command.status === 'approved' || command.note.trim().length >= 5, 'Поясніть, що потрібно уточнити.')
  p.review = command.status; p.reviewNote = trimmed(command.note, 1000); p.revision++; entityId = p.id; break
 }
 case 'slot.add': {
  const p = profile(command.tutorId); own(p)
  const boundOffer = command.offerId ? offer(command.offerId) : null
  ensure(!boundOffer || boundOffer.tutorId === p.id, 'Пропозиція належить іншому репетитору.')
  ensure(!boundOffer || boundOffer.status === 'published', 'Спочатку опублікуйте пропозицію заняття.')
  const start = Date.parse(command.startsAt); ensure(Number.isFinite(start) && start > now && start < now + 180 * 86400000, 'Оберіть майбутній час у межах шести місяців.')
  const slot: TutorSlot = { id: id(), tutorId: p.id, startsAt: new Date(start).toISOString(), endsAt: new Date(start + (boundOffer?.minutes || p.minutes) * 60000).toISOString(), ...(boundOffer ? { offerId: boundOffer.id } : {}) }
  ensure(!state.slots.some(s => !s.urgentRequestId && s.tutorId === p.id && overlaps(s, slot)) && !state.bookings.some(b => b.tutorId === p.id && RESERVED.includes(b.status) && overlaps(b, slot)), 'Цей час перетинається з іншим заняттям.')
  state.slots.push(slot); entityId = slot.id; break
 }
 case 'slot.remove': {
  const slot = state.slots.find(s => s.id === command.id); ensure(slot, 'Час не знайдено.'); own(profile(slot.tutorId))
  ensure(isTutorSlotAvailable(state, slot, now), 'Спочатку врегулюйте запис на цей час.')
  state.slots = state.slots.filter(s => s.id !== slot.id); entityId = slot.id; break
 }
 case 'booking.request': {
  ensure(actor.role === 'student', 'Запис доступний студенту.')
  const slot = state.slots.find(s => s.id === command.slotId); ensure(slot, 'Час не знайдено.')
  ensure(!slot.urgentRequestId, 'Цей час призначений для окремої термінової заявки.')
  const p = profile(slot.tutorId); ensure(p.review === 'approved', 'Профіль ще не перевірено.')
  const chosenOffer = state.offers.find(o => o.id === (slot.offerId || `offer-${p.id}`))
  ensure(chosenOffer && chosenOffer.status === 'published', 'Цю пропозицію призупинено. Оберіть інше заняття.')
  ensure(p.ownerId !== actor.id, 'Не можна записатися до себе.')
  ensure(isTutorSlotAvailable(state, slot, now), 'Цей час уже зайнято. Оберіть інший.')
  ensure(!state.bookings.some(b => b.tutorId === p.id && RESERVED.includes(b.status) && overlaps(b, slot)), 'У репетитора вже є запис на цей час.')
  ensure(!state.bookings.some(b => b.studentId === actor.id && RESERVED.includes(b.status) && overlaps(b, slot)), 'У вас уже є запис на цей час.')
  ensure(command.topic.trim().length >= 5, 'Опишіть тему або завдання щонайменше п’ятьма символами.')
  entityId = id(); state.bookings.push({ id: entityId, tutorId: p.id, studentId: actor.id, studentName: actor.name, slotId: slot.id, topic: trimmed(command.topic, 1000), startsAt: slot.startsAt, endsAt: slot.endsAt, status: 'requested', price: chosenOffer.price, commissionBps: 1500, tutorName: p.name, subject: chosenOffer.subject, offerId: chosenOffer.id, offerTitle: chosenOffer.title, holdUntil: new Date(Math.min(now + HOLD_MS, Date.parse(slot.startsAt))).toISOString(), paymentReference: null, createdAt: at, review: null, note: '' }); break
 }
 case 'urgent.create': {
  ensure(actor.role === 'student', 'Заявку створює студент.')
  const start = Date.parse(command.startsAt)
  ensure(Number.isFinite(start) && start > now && start <= now + 86400000, 'Термінове заняття має початися протягом наступних 24 годин.')
  ensure(command.subject.trim().length >= 3 && command.subject.length <= 100 && command.topic.trim().length >= 5 && command.topic.length <= 1000, 'Оберіть предмет і поясніть, з чим потрібна допомога.')
  ensure(Number.isInteger(command.minutes) && command.minutes >= 15 && command.minutes <= 240, 'Вкажіть тривалість від 15 до 240 хвилин.')
  ensure(Number.isInteger(command.budget) && command.budget >= 50 && command.budget <= 10000, 'Вкажіть бюджет від 50 до 10 000 грн за все заняття.')
  const interval = { startsAt: new Date(start).toISOString(), endsAt: new Date(start + command.minutes * 60000).toISOString() }
  ensure(!state.bookings.some(b => b.studentId === actor.id && RESERVED.includes(b.status) && overlaps(b, interval)), 'У вас уже є запис на цей час.')
  ensure(!state.urgentRequests.some(r => r.studentId === actor.id && r.status === 'open' && r.startsAt === interval.startsAt && subjectKey(r.subject) === subjectKey(command.subject)), 'На цей предмет і час уже є відкрита заявка.')
  entityId = id(); state.urgentRequests.push({ id: entityId, studentId: actor.id, subject: command.subject.trim(), topic: command.topic.trim(), budget: command.budget, startsAt: interval.startsAt, minutes: command.minutes, status: 'open', bookingId: null, createdAt: at }); break
 }
 case 'urgent.cancel': {
  const request = state.urgentRequests.find(r => r.id === command.id); ensure(request, 'Заявку не знайдено.')
  ensure(actor.role === 'student' && request.studentId === actor.id, 'Це заявка іншого студента.')
  ensure(request.status === 'open', 'Заявку вже закрито. Для погодженого заняття відкрийте запис.')
  request.status = 'cancelled'; state.urgentReplies.filter(r => r.requestId === request.id && r.status === 'pending').forEach(r => { r.status = 'declined' }); entityId = request.id; break
 }
 case 'urgent.reply': {
  const request = state.urgentRequests.find(r => r.id === command.requestId); ensure(request?.status === 'open', 'Заявка вже недоступна.')
  const o = offer(command.offerId), p = profile(o.tutorId)
  ensure(tutorUrgentShortlist(state, request, now).some(entry => entry.offer.id === o.id), 'Предмет, перевірка профілю або вільний час не відповідає заявці.')
  ensure(Number.isInteger(command.price) && command.price >= 50 && command.price <= request.budget, 'Ціна має бути в межах бюджету студента.')
  ensure(command.message.trim().length >= 5 && command.message.length <= 1000, 'Напишіть, як ви допоможете, до 1000 символів.')
  ensure(!state.urgentReplies.some(r => r.requestId === request.id && r.tutorId === p.id && r.status === 'pending'), 'Ви вже запропонували заняття. Спочатку відкличте попередню пропозицію.')
  entityId = id(); state.urgentReplies.push({ commissionPolicy: options.directPayments ? 'urgent-confirmation-v1' : command.commissionPolicy, id: entityId, requestId: request.id, tutorId: p.id, offerId: o.id, price: command.price, message: command.message.trim(), status: 'pending', createdAt: at }); break
 }
 case 'urgent.withdraw': {
  const reply = state.urgentReplies.find(r => r.id === command.id); ensure(reply, 'Пропозицію не знайдено.'); own(profile(reply.tutorId))
  ensure(reply.status === 'pending', 'Цю пропозицію вже оброблено.'); reply.status = 'withdrawn'; entityId = reply.id; break
 }
 case 'urgent.accept': {
  const reply = state.urgentReplies.find(r => r.id === command.id); ensure(reply?.status === 'pending', 'Пропозицію вже оброблено.')
  const request = state.urgentRequests.find(r => r.id === reply.requestId); ensure(request?.status === 'open', 'Заявка вже недоступна.')
  ensure(actor.role === 'student' && request.studentId === actor.id, 'Це заявка іншого студента.')
  const entry = tutorUrgentShortlist(state, request, now).find(e => e.offer.id === reply.offerId); ensure(entry, 'Репетитор уже зайнятий або пропозиція недоступна. Оберіть іншу відповідь.')
  const interval = { startsAt: request.startsAt, endsAt: new Date(Date.parse(request.startsAt) + request.minutes * 60000).toISOString() }
  ensure(!state.bookings.some(b => b.studentId === actor.id && RESERVED.includes(b.status) && overlaps(b, interval)), 'У вас уже є запис на цей час.')
  let slot = state.slots.find(s => !s.urgentRequestId && s.tutorId === entry.profile.id && s.startsAt === interval.startsAt && s.endsAt === interval.endsAt && (s.offerId || `offer-${entry.profile.id}`) === entry.offer.id)
  if (!slot) { slot = { id: id(), tutorId: entry.profile.id, offerId: entry.offer.id, urgentRequestId: request.id, ...interval }; state.slots.push(slot) }
  entityId = id(); state.bookings.push({ id: entityId, tutorId: entry.profile.id, studentId: actor.id, studentName: actor.name, slotId: slot.id, topic: request.topic, ...interval, commissionPolicy: reply.commissionPolicy, commissionState: null, status: reply.commissionPolicy ? 'requested' : options.directPayments ? 'confirmed' : 'awaiting_payment', price: reply.price, commissionBps: 1500, tutorName: entry.profile.name, subject: request.subject, offerId: entry.offer.id, offerTitle: entry.offer.title, holdUntil: options.directPayments && !reply.commissionPolicy ? null : new Date(Math.min(now + HOLD_MS, Date.parse(request.startsAt))).toISOString(), paymentReference: null, createdAt: at, review: null, note: '' })
  request.status = 'matched'; request.bookingId = entityId
  state.urgentReplies.filter(r => r.requestId === request.id && r.status === 'pending').forEach(r => { r.status = r.id === reply.id ? 'accepted' : 'declined' }); break
 }
 case 'booking.confirm': {
  const b = booking(command.id); own(profile(b.tutorId)); ensure(b.status === 'requested', 'Запит уже оброблено або час очікування минув.')
  b.status = options.directPayments || b.commissionPolicy ? 'confirmed' : 'awaiting_payment'; b.holdUntil = options.directPayments || b.commissionPolicy ? null : new Date(Math.min(now + HOLD_MS, Date.parse(b.startsAt))).toISOString(); if (b.commissionPolicy) b.commissionState = 'due'; break
 }
 case 'booking.demo-pay': {
  ensure(actor.role === 'demo-payment' && options.allowDemoPayments === true, 'Оплату підтверджує платіжний сервіс.')
  const b = booking(command.id)
  ensure(/^demo-[a-zA-Z0-9-]+$/.test(command.reference), 'Демонстраційна оплата потребує окремого посилання.')
  if (b.paymentReference === command.reference && ['confirmed', 'paid', 'completion_requested', 'completed', 'disputed'].includes(b.status)) return state
  ensure(b.status === 'awaiting_payment', 'Час оплати минув або запис уже оплачено.')
  ensure(!state.bookings.some(other => other.id !== b.id && other.paymentReference === command.reference), 'Підтвердження оплати вже використано.')
  b.status = 'paid'; b.paymentReference = command.reference; b.holdUntil = null; break
 }
 case 'booking.complete': {
  const b = booking(command.id); own(profile(b.tutorId)); ensure(['confirmed', 'paid'].includes(b.status), 'Спочатку підтвердьте час заняття.')
  ensure(Date.parse(b.endsAt) <= now, 'Заняття ще не закінчилося.'); b.status = 'completion_requested'; break
 }
 case 'booking.accept': {
  const b = booking(command.id); ensure(actor.role === 'student' && b.studentId === actor.id, 'Підтвердження доступне студенту цього заняття.')
  ensure(b.status === 'completion_requested', 'Репетитор ще не підтвердив проведення.'); b.status = 'completed'; break
 }
 case 'booking.cancel': {
  const b = booking(command.id); participant(b)
  ensure(['requested', 'awaiting_payment', 'confirmed', 'paid'].includes(b.status), 'Цей запис уже не можна скасувати.')
  ensure(command.note.trim().length >= 5, 'Коротко поясніть причину скасування.')
  if (b.commissionPolicy === 'urgent-confirmation-v1') { ensure(Date.parse(b.startsAt) > now, 'Заняття вже почалося. Зверніться до адміністрації.'); b.status = 'cancelled'; b.commissionState = b.commissionState === 'paid' ? 'credit_due' : 'void' }
  else b.status = ['confirmed', 'paid'].includes(b.status) ? 'disputed' : 'cancelled'; b.note = trimmed(command.note, 1000); b.holdUntil = null; break
 }
 case 'booking.dispute': {
  const b = booking(command.id); participant(b)
  ensure(['confirmed', 'paid', 'completion_requested', ...(b.commissionPolicy === 'urgent-confirmation-v1' ? ['completed'] : [])].includes(b.status), 'Звернення доступне для підтвердженого заняття.')
  ensure(command.note.trim().length >= 5, 'Опишіть проблему.'); b.status = 'disputed'; if (b.commissionPolicy === 'urgent-confirmation-v1') { b.commissionBeforeReview = b.commissionState; b.commissionState = 'review' } b.note = trimmed(command.note, 1000); break
 }
 case 'booking.resolve': {
  ensure(actor.role === 'admin', 'Потрібен доступ адміністратора.'); const b = booking(command.id)
  ensure(b.status === 'disputed', 'Цей запис не потребує розгляду.'); ensure(command.note.trim().length >= 5, 'Вкажіть рішення та підставу.')
  ensure(command.outcome === 'cancelled' || Date.parse(b.endsAt) <= now, 'Заняття ще не закінчилося.')
  if (b.commissionPolicy === 'urgent-confirmation-v1') b.commissionState = command.outcome === 'cancelled' ? (b.commissionBeforeReview === 'paid' ? 'credit_due' : 'void') : b.commissionBeforeReview || 'due';
  b.status = command.outcome; b.note = trimmed(command.note, 1000); break
 }
 case 'booking.review': {
  const b = booking(command.id); ensure(actor.role === 'student' && b.studentId === actor.id, 'Відгук доступний студенту цього заняття.')
  ensure(b.status === 'completed' && !b.review, 'Відгук можна залишити один раз після проведеного заняття.')
  ensure(Number.isInteger(command.rating) && command.rating >= 1 && command.rating <= 5 && command.text.trim().length >= 5, 'Оберіть оцінку й напишіть короткий відгук.')
  b.review = { rating: command.rating, text: trimmed(command.text, 1000) }; break
 }
 case 'booking.message': {
  const b = booking(command.id); participant(b)
  ensure(!['completed', 'cancelled', 'expired'].includes(b.status), 'Заняття завершено. Історія листування доступна для перегляду.')
  ensure(command.body.trim().length > 0 && command.body.length <= 3000, 'Напишіть повідомлення до 3000 символів.')
  state.messages.push({ id: id(), bookingId: b.id, authorId: actor.id, authorRole: actor.role as 'student' | 'tutor', body: command.body.trim(), createdAt: at }); break
 }
 }
 state.audit.push({ id: id(), actorId: actor.id, action: command.type, entityId, at }); return state
}

export function createTutoringSeed(now = Date.now()): TutoringState {
 const profiles: TutorProfile[] = [
  { id: 'tutor-math', ownerId: 'tutor-demo', name: 'Олена Коваль', subject: 'Вища математика', topics: 'Похідні, інтеграли, матриці, теорія ймовірностей', about: 'Допомагаю зрозуміти логіку задачі й самостійно знайти розв’язок. На занятті розбираємо вашу тему та тренуємось на схожих прикладах.', languages: 'Українська', price: 400, minutes: 60, review: 'approved', reviewNote: '', revision: 1 },
  { id: 'tutor-economics', ownerId: 'tutor-economics-owner', name: 'Андрій Мельник', subject: 'Економічна теорія', topics: 'Попит і пропозиція, еластичність, макроекономіка', about: 'Пояснюю економічні моделі через зрозумілі приклади. Допомагаю підготуватися до семінару й розібрати складні теми курсу.', languages: 'Українська, англійська', price: 350, minutes: 60, review: 'approved', reviewNote: '', revision: 1 },
  { id: 'tutor-english', ownerId: 'tutor-english-owner', name: 'Марія Бондар', subject: 'Англійська мова', topics: 'Розмовна практика, презентації, професійна англійська', about: 'Практикуємо живе мовлення й готуємо презентації англійською. Програму заняття підбираю під ваш рівень та конкретне завдання.', languages: 'Українська, англійська', price: 450, minutes: 45, review: 'approved', reviewNote: '', revision: 1 }
 ]
 const hour = Math.ceil((now + 2 * 3600000) / 3600000) * 3600000
 const slots = profiles.flatMap((p, i) => [0, 1, 2].map(n => { const starts = hour + n * 86400000 + i * 3600000; return { id: `slot-${i}-${n}`, tutorId: p.id, startsAt: new Date(starts).toISOString(), endsAt: new Date(starts + p.minutes * 60000).toISOString() } }))
 return { version: 1, profiles, slots, bookings: [], audit: [] }
}
