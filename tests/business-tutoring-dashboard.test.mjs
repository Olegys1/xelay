import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const load = teacherModuleLoader({ crypto: { randomUUID } })
const { applyTutorCommand: apply, createTutoringSeed, normalizeTutoringState, tutorCatalogue, tutorAnalytics } = load('src/lib/business/tutoring.ts')
const { createLocalTutoringRepository } = load('src/lib/business/tutoringRepository.ts')
const now = Date.parse('2026-12-02T08:00:00Z')
const tutor = { id: 'tutor-demo', role: 'tutor' }, student = { id: 'student-demo', role: 'student' }, other = { id: 'other', role: 'tutor' }
const run = (state, actor, command, time = now) => apply(state, actor, command, { now: time, id: randomUUID, allowDemoPayments: true })
const draft = { id: '', tutorId: 'tutor-math', title: 'Розбір інтегралів', subject: 'Математика', description: 'Розберемо метод підстановки та інтегрування частинами. Наприкінці самостійно розв’яжете дві задачі.', price: 600, minutes: 45, status: 'published', revision: 0, createdAt: '', updatedAt: '' }

test('offer draft cannot self-publish; approved profile, content, owner and revision are required', () => {
 let state = run(createTutoringSeed(now), tutor, { type: 'offer.save', offer: draft, expectedRevision: 0 })
 let offer = state.offers.at(-1)
 assert.equal(offer.status, 'draft'); assert.notEqual(offer.id, '')
 assert.throws(() => run(state, other, { type: 'offer.publish', id: offer.id, expectedRevision: offer.revision }), /репетитору/)
 assert.throws(() => run(state, tutor, { type: 'offer.publish', id: offer.id, expectedRevision: 0 }), /змінено/)
 const unapproved = structuredClone(state); unapproved.profiles[0].review = 'pending'
 assert.throws(() => run(unapproved, tutor, { type: 'offer.publish', id: offer.id, expectedRevision: offer.revision }), /перевірки/)
 state = run(state, tutor, { type: 'offer.publish', id: offer.id, expectedRevision: offer.revision })
 assert.equal(state.offers.at(-1).status, 'published')
 assert.ok(tutorCatalogue(state, { query: 'підстановки', now }).some(entry => entry.offer.id === offer.id))
})

test('booking uses offer price and duration and preserves its terms after edit or pause', () => {
 let state = run(createTutoringSeed(now), tutor, { type: 'offer.save', offer: draft, expectedRevision: 0 })
 let offer = state.offers.at(-1)
 state = run(state, tutor, { type: 'offer.publish', id: offer.id, expectedRevision: offer.revision })
 state = run(state, tutor, { type: 'slot.add', tutorId: offer.tutorId, offerId: offer.id, startsAt: '2026-12-05T10:00:00Z' })
 const slot = state.slots.at(-1)
 state = run(state, student, { type: 'booking.request', slotId: slot.id, topic: 'Потрібна допомога з інтегралами' })
 const booking = state.bookings.at(-1)
 assert.equal(booking.price, 600); assert.equal(booking.offerTitle, draft.title)
 assert.equal(Date.parse(booking.endsAt) - Date.parse(booking.startsAt), 45 * 60000)
 offer = state.offers.at(-1)
 assert.throws(() => run(state, tutor, { type: 'offer.save', offer: { ...offer, minutes: 90 }, expectedRevision: offer.revision }), /майбутні години/)
 state = run(state, tutor, { type: 'offer.save', offer: { ...offer, price: 900 }, expectedRevision: offer.revision })
 assert.equal(state.bookings.at(-1).price, 600)
 assert.equal(state.bookings.at(-1).commissionBps, 1500)
 assert.ok(!tutorCatalogue(state, { now }).some(entry => entry.offer.id === offer.id))
 state = run(state, tutor, { type: 'booking.confirm', id: booking.id })
 assert.equal(state.bookings.at(-1).status, 'awaiting_payment')
})

test('pause closes new bookings without removing existing records; foreign tutors cannot attach slots', () => {
 let state = normalizeTutoringState(createTutoringSeed(now)), offer = state.offers[0]
 state = run(state, tutor, { type: 'offer.pause', id: offer.id, expectedRevision: offer.revision })
 assert.throws(() => run(state, student, { type: 'booking.request', slotId: 'slot-0-0', topic: 'Потрібна консультація' }), /призупинено/)
 assert.throws(() => run(state, other, { type: 'slot.add', tutorId: 'tutor-math', offerId: offer.id, startsAt: '2026-12-05T10:00:00Z' }), /репетитору/)
 assert.equal(state.slots.length, 9)
})

test('urgent preference affects matching catalogue order but never hides planned availability or changes price', () => {
 let state = normalizeTutoringState(createTutoringSeed(now)), p = state.profiles[1]
 state = run(state, { id: p.ownerId, role: 'tutor' }, { type: 'profile.priority', id: p.id, priority: 'urgent', expectedRevision: p.revision })
 assert.equal(state.profiles[1].review, 'approved')
 assert.equal(tutorCatalogue(state, { when: 'urgent', now })[0].profile.id, p.id)
 assert.equal(tutorCatalogue(state, { when: 'planned', now }).length, 3)
 assert.equal(tutorCatalogue(state, { when: 'urgent', now })[0].offer.price, 350)
 assert.throws(() => run(state, tutor, { type: 'profile.priority', id: p.id, priority: 'any', expectedRevision: p.revision }), /репетитору/)
 assert.throws(() => run(state, { id: p.ownerId, role: 'tutor' }, { type: 'profile.priority', id: p.id, priority: 'any', expectedRevision: p.revision }), /змінився/)
})

test('booking chat belongs to participants and closed histories cannot receive new messages', () => {
 let state = run(createTutoringSeed(now), student, { type: 'booking.request', slotId: 'slot-0-0', topic: 'Потрібна консультація' }), b = state.bookings[0]
 state = run(state, student, { type: 'booking.message', id: b.id, body: 'Чи розглянемо інтегрування частинами?' })
 state = run(state, tutor, { type: 'booking.message', id: b.id, body: 'Так, почнемо з цього методу.' })
 assert.equal(state.messages.length, 2)
 assert.throws(() => run(state, other, { type: 'booking.message', id: b.id, body: 'Сторонній відправник' }), /доступу/)
 state = run(state, student, { type: 'booking.cancel', id: b.id, note: 'Потрібно інший день' })
 assert.throws(() => run(state, tutor, { type: 'booking.message', id: b.id, body: 'Повторне повідомлення' }), /завершено/)
 assert.equal(state.messages.length, 2)
})

test('analytics excludes cancelled, disputed and future lessons from earned income', () => {
 let state = run(createTutoringSeed(now), student, { type: 'booking.request', slotId: 'slot-0-0', topic: 'Потрібна консультація' })
 const base = state.bookings[0], end = now + 86400000
 state.bookings = [
  { ...base, id: 'done', status: 'completed', endsAt: new Date(now - 1000).toISOString(), price: 400 },
  { ...base, id: 'disputed', status: 'disputed', price: 500 },
  { ...base, id: 'cancelled', status: 'cancelled', price: 600 },
  { ...base, id: 'future', status: 'paid', price: 700, endsAt: new Date(end).toISOString() }
 ]
 const a = tutorAnalytics(state, 'tutor-math', 30, now)
 assert.equal(a.requests.length, 4); assert.equal(a.completed.length, 1)
 assert.equal(a.gross, 400); assert.equal(a.commission, 60); assert.equal(a.net, 340); assert.equal(a.pendingGross, 1200)
})

test('legacy stored records migrate once without losing bookings; offers, priority and messages persist', async () => {
 const map = new Map(), storage = { getItem: key => map.get(key) || null, setItem: (key, value) => map.set(key, value) }
 const repo = () => createLocalTutoringRepository(storage), first = repo(), seed = createTutoringSeed(Date.now())
 map.set(first.storageKey, JSON.stringify(seed))
 let state = first.load()
 assert.equal(state.offers.length, 3); assert.equal(JSON.stringify(state.bookings), JSON.stringify(seed.bookings))
 await first.execute(tutor, { type: 'profile.priority', id: 'tutor-math', priority: 'planned', expectedRevision: state.profiles[0].revision })
 state = await first.execute(student, { type: 'booking.request', slotId: state.slots[0].id, topic: 'Перевірка збереження розмови' })
 await first.execute(student, { type: 'booking.message', id: state.bookings[0].id, body: 'Поясніть, будь ласка, тему.' })
 state = repo().load()
 assert.equal(state.profiles[0].priority, 'planned'); assert.equal(state.messages.length, 1); assert.equal(state.offers.length, 3); assert.equal(state.bookings.length, 1)
})
