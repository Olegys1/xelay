import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'

const load = teacherModuleLoader({ crypto: { randomUUID } })
const { applyTutorCommand: apply, createTutoringSeed, tutorSettlement, expireTutorHolds } = load('src/lib/business/tutoring.ts')
const { createLocalTutoringRepository } = load('src/lib/business/tutoringRepository.ts')
const now = Date.parse('2026-12-02T08:00:00Z')
const student = { id: 'student-demo', role: 'student' }, tutor = { id: 'tutor-demo', role: 'tutor' }, admin = { id: 'admin-demo', role: 'admin' }, payment = { id: 'demo-payment', role: 'demo-payment' }
const execute = (state, actor, command, at = now, extra = {}) => apply(state, actor, command, { now: at, id: randomUUID, ...extra })
function request(state = createTutoringSeed(now)) { return execute(state, student, { type: 'booking.request', slotId: 'slot-0-0', topic: 'Інтеграли методом підстановки' }) }
function paid() {
 let state = request(), id = state.bookings[0].id
 state = execute(state, tutor, { type: 'booking.confirm', id })
 state = execute(state, payment, { type: 'booking.demo-pay', id, reference: `demo-${id}` }, now, { allowDemoPayments: true })
 return state
}

test('request reserves slot and blocks another student without altering original state', () => {
 const original = createTutoringSeed(now), state = request(original)
 assert.equal(original.bookings.length, 0)
 assert.equal(state.bookings[0].status, 'requested')
 assert.throws(() => execute(state, { ...student, id: 'second-student' }, { type: 'booking.request', slotId: 'slot-0-0', topic: 'Теорія інтегралів' }), /зайнято/)
 assert.equal(state.audit.length, 1)
})

test('request expires and cannot be paid or confirmed after expiry; another student can reserve', () => {
 let state = request(); const id = state.bookings[0].id
 assert.throws(() => execute(state, tutor, { type: 'booking.confirm', id }, now + 600001), /минув/)
 state = execute(state, { ...student, id: 'second-student' }, { type: 'booking.request', slotId: 'slot-0-0', topic: 'Теорія інтегралів' }, now + 600001)
 assert.equal(state.bookings[0].status, 'expired')
 assert.equal(state.bookings[1].status, 'requested')
 assert.throws(() => execute(state, payment, { type: 'booking.demo-pay', id, reference: `demo-${id}` }, now + 600001, { allowDemoPayments: true }), /минув/)
})

test('overlapping slots and overlapping student bookings are rejected across tutors', () => {
 let state = request()
 assert.throws(() => execute(state, tutor, { type: 'slot.add', tutorId: 'tutor-math', startsAt: '2026-12-02T10:30:00Z' }), /перетинається/)
 state = execute(state, { id: 'tutor-economics-owner', role: 'tutor' }, { type: 'slot.add', tutorId: 'tutor-economics', startsAt: '2026-12-02T10:00:00Z' })
 const slot = state.slots.at(-1)
 assert.throws(() => execute(state, student, { type: 'booking.request', slotId: slot.id, topic: 'Рівновага на ринку' }), /уже є запис/)
})

test('another tutor and student cannot mutate a booking and clients cannot mark payment', () => {
 const state = request(), id = state.bookings[0].id
 assert.throws(() => execute(state, { id: 'other-tutor', role: 'tutor' }, { type: 'booking.confirm', id }), /репетитору/)
 assert.throws(() => execute(state, { id: 'other-student', role: 'student' }, { type: 'booking.cancel', id, note: 'Не підходить час' }), /доступу/)
 assert.throws(() => execute(state, student, { type: 'booking.demo-pay', id, reference: `demo-${id}` }, now, { allowDemoPayments: true }), /платіжний сервіс/)
 assert.throws(() => execute(state, payment, { type: 'booking.demo-pay', id, reference: `demo-${id}` }), /платіжний сервіс/)
})

test('verified profiles are required and editing cannot self-approve or change owner', () => {
 let state = createTutoringSeed(now), p = state.profiles[0]
 state = execute(state, tutor, { type: 'profile.save', profile: { ...p, ownerId: 'attacker', review: 'approved', price: 500 }, expectedRevision: p.revision })
 assert.equal(state.profiles[0].review, 'draft')
 assert.equal(state.profiles[0].ownerId, tutor.id)
 assert.throws(() => request(state), /не перевірено/)
 assert.throws(() => execute(state, tutor, { type: 'profile.review', id: p.id, expectedRevision: p.revision, status: 'approved', note: '' }), /адміністратора/)
 assert.throws(() => execute(state, tutor, { type: 'profile.save', profile: p, expectedRevision: p.revision }), /змінився/)
 state = execute(state, tutor, { type: 'profile.submit', id: p.id, expectedRevision: state.profiles[0].revision })
 state = execute(state, admin, { type: 'profile.review', id: p.id, expectedRevision: state.profiles[0].revision, status: 'approved', note: 'Перевірено для демонстрації' })
 assert.equal(request(state).bookings[0].status, 'requested')
})

test('booking retains original price, commission, subject and duration after profile edit', () => {
 let state = paid(), b = state.bookings[0], p = state.profiles[0]
 state = execute(state, tutor, { type: 'profile.save', profile: { ...p, name: 'Інше ім’я', subject: 'Інший предмет', price: 800, minutes: 60 }, expectedRevision: p.revision })
 assert.equal(state.bookings[0].price, 400)
 assert.equal(state.bookings[0].tutorName, 'Олена Коваль')
 assert.equal(state.bookings[0].subject, 'Вища математика')
 assert.equal(Date.parse(b.endsAt) - Date.parse(b.startsAt), 3600000)
 assert.equal(tutorSettlement(b).commission, 60)
 assert.equal(tutorSettlement(b).tutor, 340)
})

test('duration cannot invalidate future slots and stale moderation cannot approve a newer profile', () => {
 let state = createTutoringSeed(now), p = state.profiles[0]
 assert.throws(() => execute(state, tutor, { type: 'profile.save', profile: { ...p, minutes: 45 }, expectedRevision: p.revision }), /майбутні години/)
 state = execute(state, tutor, { type: 'profile.save', profile: { ...p, price: 450 }, expectedRevision: p.revision })
 assert.throws(() => execute(state, tutor, { type: 'profile.submit', id: p.id, expectedRevision: p.revision }), /змінився/)
 state = execute(state, tutor, { type: 'profile.submit', id: p.id, expectedRevision: state.profiles[0].revision })
 assert.throws(() => execute(state, admin, { type: 'profile.review', id: p.id, expectedRevision: p.revision, status: 'approved', note: '' }), /змінився/)
})

test('payment replay is idempotent, paid bookings do not expire, completion needs end and both parties', () => {
 let state = paid(), b = state.bookings[0], count = state.audit.length
 state = execute(state, payment, { type: 'booking.demo-pay', id: b.id, reference: b.paymentReference }, now, { allowDemoPayments: true })
 assert.equal(state.audit.length, count)
 assert.equal(expireTutorHolds(state, now + 86400000).bookings[0].status, 'paid')
 assert.throws(() => execute(state, tutor, { type: 'booking.complete', id: b.id }), /не закінчилося/)
 assert.throws(() => execute(state, student, { type: 'booking.accept', id: b.id }), /ще не підтвердив/)
 state = execute(state, tutor, { type: 'booking.complete', id: b.id }, Date.parse(b.endsAt) + 1)
 assert.equal(state.bookings[0].status, 'completion_requested')
 state = execute(state, student, { type: 'booking.accept', id: b.id }, Date.parse(b.endsAt) + 1)
 assert.equal(state.bookings[0].status, 'completed')
 state = execute(state, student, { type: 'booking.review', id: b.id, rating: 5, text: 'Дуже зрозуміле пояснення' }, Date.parse(b.endsAt) + 1)
 assert.throws(() => execute(state, student, { type: 'booking.review', id: b.id, rating: 5, text: 'Ще один відгук' }), /один раз/)
})

test('paid cancellation requires review, cannot silently release money and blocks early completion', () => {
 let state = paid(), b = state.bookings[0]
 state = execute(state, student, { type: 'booking.cancel', id: b.id, note: 'Потрібно перенести заняття' })
 assert.equal(state.bookings[0].status, 'disputed')
 assert.throws(() => execute(state, tutor, { type: 'booking.complete', id: b.id }, Date.parse(b.endsAt) + 1), /підтвердьте час/)
 assert.throws(() => execute(state, student, { type: 'booking.resolve', id: b.id, outcome: 'completed', note: 'Проведено' }), /адміністратора/)
 assert.throws(() => execute(state, admin, { type: 'booking.resolve', id: b.id, outcome: 'completed', note: 'Проведено' }), /не закінчилося/)
 state = execute(state, admin, { type: 'booking.resolve', id: b.id, outcome: 'cancelled', note: 'Підтверджуємо скасування демонстраційного запису' })
 assert.equal(state.bookings[0].status, 'cancelled')
})

test('reserved slot cannot be removed and reviews need a completed booking', () => {
 const state = request(), b = state.bookings[0]
 assert.throws(() => execute(state, tutor, { type: 'slot.remove', id: b.slotId }), /врегулюйте/)
 assert.throws(() => execute(state, student, { type: 'booking.review', id: b.id, rating: 5, text: 'Неправдивий відгук' }), /проведеного/)
})

test('local repository persists across instances and reports corrupt storage without deleting it', async () => {
 const map = new Map(), storage = { getItem: key => map.get(key) || null, setItem: (key, value) => map.set(key, value) }
 const first = createLocalTutoringRepository(storage)
 const slot = first.load().slots[0]
 await first.execute(student, { type: 'booking.request', slotId: slot.id, topic: 'Перевірка збереження запису' })
 const second = createLocalTutoringRepository(storage)
 assert.equal(second.load().bookings.length, 1)
 assert.equal(second.load().bookings[0].topic, 'Перевірка збереження запису')
 map.set(first.storageKey, '{invalid')
 assert.throws(() => second.load(), /не перезаписано/)
 assert.equal(map.get(first.storageKey), '{invalid')
})

test('saved tutor draft, submission and admin decision persist across reloads',async()=>{
 const map=new Map(),storage={getItem:key=>map.get(key)||null,setItem:(key,value)=>map.set(key,value)}
 const repository=()=>createLocalTutoringRepository(storage)
 const profile=repository().load().profiles[0]
 await repository().execute(tutor,{type:'profile.save',profile:{...profile,about:'Пояснюю інтеграли та похідні на практичних прикладах. Після заняття студент самостійно розв’язує схожі задачі.',price:550},expectedRevision:profile.revision})
 let saved=repository().load().profiles[0]
 assert.equal(saved.review,'draft');assert.equal(saved.price,550);assert.match(saved.about,/Пояснюю інтеграли/)
 await repository().execute(tutor,{type:'profile.submit',id:saved.id,expectedRevision:saved.revision})
 saved=repository().load().profiles[0]
 assert.equal(saved.review,'pending')
 await repository().execute(admin,{type:'profile.review',id:saved.id,expectedRevision:saved.revision,status:'changes',note:'Уточніть досвід викладання.'})
 saved=repository().load().profiles[0]
 assert.equal(saved.review,'changes');assert.equal(saved.reviewNote,'Уточніть досвід викладання.');assert.equal(saved.price,550)
})
