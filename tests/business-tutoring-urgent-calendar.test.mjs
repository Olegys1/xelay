import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const load = teacherModuleLoader({ crypto: { randomUUID }, URLSearchParams })
const { applyTutorCommand: apply, createTutoringSeed, normalizeTutoringState, tutorCatalogue, tutorUrgentShortlist, expireTutorHolds, isTutorSlotAvailable } = load('src/lib/business/tutoring.ts')
const { createLocalTutoringRepository } = load('src/lib/business/tutoringRepository.ts')
const { tutorGoogleCalendarUrl, tutorBookingIcs } = load('src/lib/business/tutorCalendar.ts')
const now = Date.parse('2026-12-02T08:00:00Z'), student = { id: 'student-demo', role: 'student' }, tutor = { id: 'tutor-demo', role: 'tutor' }
const run = (state, actor, command, time = now) => apply(state, actor, command, { now: time, id: randomUUID })
const request = { type: 'urgent.create', subject: 'Вища математика', topic: 'Потрібно пояснити інтегрування частинами', budget: 500, startsAt: '2026-12-02T09:00:00Z', minutes: 37 }
const create = () => run(createTutoringSeed(now), student, request)
const reply = state => run(state, tutor, { type: 'urgent.reply', requestId: state.urgentRequests[0].id, offerId: 'offer-tutor-math', price: 450, message: 'Розберемо два приклади інтегрування' })

test('urgent request validates actor, budget, time, arbitrary duration and topic', () => {
 const seed = createTutoringSeed(now)
 for (const override of [{ budget: 0 }, { budget: NaN }, { minutes: 2 }, { minutes: 37.5 }, { topic: 'а' }, { startsAt: 'nonsense' }, { startsAt: '2026-12-03T09:01:00Z' }]) assert.throws(() => run(seed, student, { ...request, ...override }))
 assert.throws(() => run(seed, tutor, request), /студент/)
 const state = create(); assert.equal(state.urgentRequests[0].minutes, 37)
 assert.throws(() => run(state, student, request), /уже є відкрита/)
 assert.equal(seed.urgentRequests, undefined)
})

test('only an eligible approved subject tutor may reply, within student budget', () => {
 const state = create(), id = state.urgentRequests[0].id
 assert.equal(tutorUrgentShortlist(state, state.urgentRequests[0], now).length, 1)
 assert.throws(() => run(state, { id: 'stranger', role: 'tutor' }, { type: 'urgent.reply', requestId: id, offerId: 'offer-tutor-math', price: 400, message: 'Сторонній викладач' }), /репетитору/)
 assert.throws(() => run(state, tutor, { type: 'urgent.reply', requestId: id, offerId: 'offer-tutor-math', price: 501, message: 'Завелика вартість' }), /бюджету/)
 const unapproved = structuredClone(state); unapproved.profiles[0].review = 'draft'; assert.throws(() => reply(unapproved), /перевірка профілю/)
 const foreignSubject = structuredClone(state); foreignSubject.urgentRequests[0].subject = 'Англійська мова'; assert.throws(() => reply(foreignSubject), /Предмет/)
 assert.throws(() => reply(reply(state)), /вже запропонували/)
})

test('acceptance snapshots negotiated price and custom duration, reserves once and never pays', () => {
 let state = reply(create()), id = state.urgentReplies[0].id
 assert.equal(state.bookings.length, 0)
 assert.throws(() => run(state, { id: 'other-student', role: 'student' }, { type: 'urgent.accept', id }), /іншого студента/)
 state = run(state, student, { type: 'urgent.accept', id })
 const b = state.bookings[0]
 assert.equal(b.price, 450); assert.equal(b.status, 'awaiting_payment'); assert.equal(b.paymentReference, null)
 assert.equal(Date.parse(b.endsAt) - Date.parse(b.startsAt), 37 * 60000)
 assert.equal(state.urgentRequests[0].bookingId, b.id); assert.equal(state.urgentReplies[0].status, 'accepted')
 assert.throws(() => run(state, student, { type: 'urgent.accept', id }), /вже оброблено/)
 assert.throws(() => run(state, { id: 'other-student', role: 'student' }, { type: 'booking.request', slotId: b.slotId, topic: 'Чужий приватний час' }), /окремої термінової/)
 assert.ok(!tutorCatalogue(state, { now }).flatMap(e => e.slots).some(s => s.id === b.slotId))
})

test('acceptance rechecks tutor conflicts and student conflicts after replies were sent', () => {
 let state = reply(create())
 const second = { id: 'student-two', role: 'student' }
 state = run(state, second, request)
 state = run(state, tutor, { type: 'urgent.reply', requestId: state.urgentRequests[1].id, offerId: 'offer-tutor-math', price: 400, message: 'Поясню ваше завдання' })
 state = run(state, student, { type: 'urgent.accept', id: state.urgentReplies[0].id })
 assert.throws(() => run(state, second, { type: 'urgent.accept', id: state.urgentReplies[1].id }), /уже зайнятий/)
 assert.throws(() => run(state, tutor, { type: 'slot.add', tutorId: 'tutor-math', offerId: 'offer-tutor-math', startsAt: request.startsAt }), /перетинається/)
 let alternative = reply(create())
 alternative.bookings.push({ ...state.bookings[0], id: 'already-booked', tutorId: 'tutor-english', slotId: 'foreign-slot' })
 assert.throws(() => run(alternative, student, { type: 'urgent.accept', id: alternative.urgentReplies[0].id }), /У вас уже є/)
})

test('withdrawn, cancelled, expired and paused offers cannot become accepted bookings', () => {
 let state = reply(create()), id = state.urgentReplies[0].id
 const withdrawn = run(state, tutor, { type: 'urgent.withdraw', id }); assert.throws(() => run(withdrawn, student, { type: 'urgent.accept', id }), /оброблено/)
 const cancelled = run(state, student, { type: 'urgent.cancel', id: state.urgentRequests[0].id }); assert.equal(cancelled.urgentReplies[0].status, 'declined')
 assert.throws(() => run(cancelled, student, { type: 'urgent.accept', id }), /оброблено/)
 assert.throws(() => run(state, student, { type: 'urgent.accept', id }, Date.parse(request.startsAt)), /недоступна/)
 const o = state.offers[0]; state = run(state, tutor, { type: 'offer.pause', id: o.id, expectedRevision: o.revision }); assert.throws(() => run(state, student, { type: 'urgent.accept', id }), /недоступна/)
})

test('urgent and ordinary booking compete for the same tutor slot in either order', () => {
 let state = run(createTutoringSeed(now), student, { ...request, startsAt: '2026-12-02T10:00:00Z', minutes: 60 }); state = reply(state)
 const id = state.urgentReplies[0].id, otherStudent = { id: 'student-two', role: 'student' }
 const ordinaryFirst = run(state, otherStudent, { type: 'booking.request', slotId: 'slot-0-0', topic: 'Звичайний запис на інтеграли' })
 assert.throws(() => run(ordinaryFirst, student, { type: 'urgent.accept', id }), /уже зайнятий/)
 const urgentFirst = run(state, student, { type: 'urgent.accept', id })
 assert.equal(urgentFirst.bookings[0].slotId, 'slot-0-0')
 assert.throws(() => run(urgentFirst, otherStudent, { type: 'booking.request', slotId: 'slot-0-0', topic: 'Звичайний запис на інтеграли' }), /уже зайнято/)
})

test('student ordinary lesson with a different tutor prevents a later urgent acceptance', () => {
 let state = run(createTutoringSeed(now), student, { ...request, startsAt: '2026-12-02T11:00:00Z' }); state = reply(state)
 state = run(state, student, { type: 'booking.request', slotId: 'slot-1-0', topic: 'Консультація з економіки' })
 assert.throws(() => run(state, student, { type: 'urgent.accept', id: state.urgentReplies[0].id }), /У вас уже є/)
 assert.throws(() => run(state, student, { ...request, subject: 'Англійська мова', startsAt: '2026-12-02T11:15:00Z' }), /У вас уже є/)
})

function partialWindowRequest() {
 const seed = createTutoringSeed(now)
 // In Kyiv in December this is the published 20:00–21:00 free window.
 seed.slots[0].startsAt = '2026-12-02T18:00:00.000Z'; seed.slots[0].endsAt = '2026-12-02T19:00:00.000Z'
 return run(seed, student, { ...request, startsAt: '2026-12-02T18:10:00Z', minutes: 30 })
}

test('urgent 20:10–20:40 uses part of free 20:00–21:00 without changing either time', () => {
 let state = partialWindowRequest()
 assert.equal(tutorUrgentShortlist(state, state.urgentRequests[0], now).length, 1)
 state = reply(state); state = run(state, student, { type: 'urgent.accept', id: state.urgentReplies[0].id })
 const b = state.bookings[0], original = state.slots.find(s => s.id === 'slot-0-0')
 assert.equal(b.startsAt, '2026-12-02T18:10:00.000Z'); assert.equal(b.endsAt, '2026-12-02T18:40:00.000Z')
 assert.equal(b.price, 450); assert.notEqual(b.slotId, original.id)
 assert.equal(original.startsAt, '2026-12-02T18:00:00.000Z'); assert.equal(original.endsAt, '2026-12-02T19:00:00.000Z')
 assert.equal(isTutorSlotAvailable(state, original, now), false)
 assert.ok(!tutorCatalogue(state, { now }).flatMap(e => e.slots).some(s => s.id === original.id))
})

test('partial urgent reservation competes with the containing ordinary slot in both orders', () => {
 const state = reply(partialWindowRequest()), id = state.urgentReplies[0].id, otherStudent = { id: 'student-two', role: 'student' }
 const ordinaryFirst = run(state, otherStudent, { type: 'booking.request', slotId: 'slot-0-0', topic: 'Повне заняття з математики' })
 assert.throws(() => run(ordinaryFirst, student, { type: 'urgent.accept', id }), /уже зайнятий/)
 const urgentFirst = run(state, student, { type: 'urgent.accept', id })
 assert.throws(() => run(urgentFirst, otherStudent, { type: 'booking.request', slotId: 'slot-0-0', topic: 'Повне заняття з математики' }), /уже зайнято/)
 assert.equal(urgentFirst.bookings.length, 1); assert.equal(ordinaryFirst.bookings.length, 1)
})

test('containing free window reopens after partial urgent hold expires or unpaid booking is cancelled', () => {
 let state = reply(partialWindowRequest()); state = run(state, student, { type: 'urgent.accept', id: state.urgentReplies[0].id })
 const original = state.slots.find(s => s.id === 'slot-0-0'), otherStudent = { id: 'student-two', role: 'student' }
 const expiredAt = now + 11 * 60000
 assert.equal(isTutorSlotAvailable(state, original, expiredAt), true)
 const afterExpiry = run(state, otherStudent, { type: 'booking.request', slotId: original.id, topic: 'Заняття після звільнення часу' }, expiredAt)
 assert.equal(afterExpiry.bookings[0].status, 'expired'); assert.equal(afterExpiry.bookings[1].status, 'requested')
 const cancelled = run(state, student, { type: 'booking.cancel', id: state.bookings[0].id, note: 'Більше не потрібно заняття' })
 assert.equal(isTutorSlotAvailable(cancelled, original, now), true)
 assert.equal(run(cancelled, otherStudent, { type: 'booking.request', slotId: original.id, topic: 'Заняття після скасування' }).bookings[1].status, 'requested')
})

test('expired private urgent slot does not reappear in ordinary catalogue or block future availability', () => {
 let state = reply(create()); state = run(state, student, { type: 'urgent.accept', id: state.urgentReplies[0].id })
 const later = now + 11 * 60000; state = expireTutorHolds(state, later)
 assert.equal(state.bookings[0].status, 'expired')
 state = run(state, tutor, { type: 'slot.add', tutorId: 'tutor-math', offerId: 'offer-tutor-math', startsAt: request.startsAt }, later)
 assert.equal(tutorCatalogue(state, { now: later }).flatMap(e => e.slots).filter(s => Date.parse(s.startsAt) === Date.parse(request.startsAt)).length, 1)
})

test('custom 37-minute offer accepted, non-integer and unreasonable durations rejected', () => {
 const state = normalizeTutoringState(createTutoringSeed(now)), o = { ...state.offers[0], id: '', revision: 0, minutes: 37 }
 assert.equal(run(state, tutor, { type: 'offer.save', offer: o, expectedRevision: 0 }).offers.at(-1).minutes, 37)
 for (const minutes of [0, 15.5, 241, NaN]) assert.throws(() => run(state, tutor, { type: 'offer.save', offer: { ...o, minutes }, expectedRevision: 0 }), /тривалість/)
})

test('urgent requests and replies survive repository reload and preserve original bookings', async () => {
 const map = new Map(), storage = { getItem: k => map.get(k) || null, setItem: (k, v) => map.set(k, v) }, repo = createLocalTutoringRepository(storage)
 const starts = new Date(Date.now() + 60 * 60000).toISOString()
 let state = await repo.execute(student, { ...request, startsAt: starts })
 state = await repo.execute(tutor, { type: 'urgent.reply', requestId: state.urgentRequests[0].id, offerId: 'offer-tutor-math', price: 400, message: 'Можу провести заняття' })
 state = createLocalTutoringRepository(storage).load(); assert.equal(state.urgentRequests.length, 1); assert.equal(state.urgentReplies.length, 1)
 state = await repo.execute(student, { type: 'urgent.accept', id: state.urgentReplies[0].id })
 const reloaded = createLocalTutoringRepository(storage).load(); assert.equal(reloaded.bookings[0].id, state.bookings[0].id); assert.equal(reloaded.urgentRequests[0].status, 'matched')
})

test('calendar exports exact UTC time and stable UID, strips private topic and rejects unpaid records', () => {
 let state = reply(create()); state = run(state, student, { type: 'urgent.accept', id: state.urgentReplies[0].id }); const b = state.bookings[0]
 assert.throws(() => tutorGoogleCalendarUrl(b), /підтверджене/)
 const paid = { ...b, status: 'paid', offerTitle: 'Інтеграли; та, рівняння\nBEGIN:VEVENT', tutorName: 'Ім’я '.repeat(20) }
 const url = new URL(tutorGoogleCalendarUrl(paid)), ics = tutorBookingIcs(paid)
 assert.equal(url.protocol, 'https:'); assert.equal(url.hostname, 'calendar.google.com'); assert.equal(url.searchParams.get('dates'), '20261202T090000Z/20261202T093700Z'); assert.equal(url.searchParams.get('ctz'), 'Europe/Kyiv')
 assert.ok(!url.toString().includes(encodeURIComponent(b.topic)))
 assert.match(ics, /DTSTART:20261202T090000Z/); assert.match(ics, /DTEND:20261202T093700Z/)
 assert.equal(ics.match(/\r\nBEGIN:VEVENT\r\n/g).length, 1)
 assert.ok(ics.split('\r\n').every(line => Buffer.byteLength(line, 'utf8') <= 75))
 assert.equal(ics.match(/UID:[^\r]+/)[0], tutorBookingIcs(paid).match(/UID:[^\r]+/)[0])
 assert.throws(() => tutorBookingIcs({ ...paid, endsAt: paid.startsAt }), /пізніше/)
})
