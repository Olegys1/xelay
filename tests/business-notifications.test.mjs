import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'

const load = teacherModuleLoader({ crypto: { randomUUID } })
const { collectBusinessNotifications: collect, createBusinessNotificationStore: storeFor, notificationIsRead: isRead, filterBusinessNotifications: filter } = load('src/lib/business/notifications.ts')
const { createOrganizerSeed, ORGANIZER_DEMO_OWNER } = load('src/lib/business/organizers.ts')
const { createTutoringSeed } = load('src/lib/business/tutoring.ts')
const now = Date.parse('2026-12-02T12:00:00Z'), iso = minutes => new Date(now + minutes * 60000).toISOString()
const memory = () => { const map = new Map(); return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) } }
const actor = (role = 'company', id = 'owner') => ({ id, role })
const snapshot = (role = 'company', id = 'owner') => ({ actor: { id, role }, companies: [{ id: 'company', ownerId: 'owner', name: 'Команда', status: 'approved', revision: 1 }], members: [], opportunities: [{ id: 'offer', companyId: 'company', title: 'Аналітик', status: 'approved', revision: 1 }], applications: [], reports: [] })
const msg = (id, authorId = 'student', at = -1) => ({ id, authorId, authorName: authorId, body: 'Текст ' + id, createdAt: iso(at) })
const application = (id = 'app', studentId = 'student', companyId = 'company') => ({ id, studentId, studentName: studentId, companyId, opportunityId: 'offer', status: 'sent', createdAt: iso(-10), messages: [msg('m1', studentId)] })
const notifications = (a, opportunities) => collect(a, { opportunities }, now)

test('company sees only owned or recruiter applications, never other companies or editor conversations', () => {
  const s = snapshot(); s.applications = [application(), application('other', 'secret', 'other-company')]
  assert.equal(notifications(actor(), s).filter(n => n.category === 'messages').map(n => n.target.entityId).join(','), 'app')
  s.companies[0].ownerId = 'different'; s.members = [{ id: 'membership', userId: 'owner', companyId: 'company', status: 'accepted', role: 'editor' }]
  assert.equal(notifications(actor(), s).filter(n => ['applications', 'messages'].includes(n.category)).length, 0)
  s.members[0].role = 'recruiter'
  assert.equal(notifications(actor(), s).filter(n => n.category === 'messages').length, 1)
})

test('source actor mismatch fails closed rather than revealing another preview', () => {
  assert.throws(() => notifications(actor(), snapshot('company', 'other')), /іншого акаунта/)
  assert.throws(() => notifications(actor(), snapshot('student', 'owner')), /іншого акаунта/)
})

test('student scope excludes company ownership notices and other students messages', () => {
  const s = snapshot('student', 'student'); s.companies[0].ownerId = 'student'
  s.applications = [application(), application('other', 'someone')]
  s.applications[0].messages = [msg('reply', 'owner')]
  const result = notifications(actor('student', 'student'), s)
  assert.equal(result.length, 1); assert.equal(result[0].target.entityId, 'app'); assert.equal(result[0].revision, 'reply')
})

test('thread notification uses latest incoming watermark, own reply does not reset read state', () => {
  const s = snapshot(); s.applications = [application()]
  const storage = memory(), marks = storeFor(actor(), storage)
  let message = notifications(actor(), s).find(n => n.category === 'messages')
  assert.equal(storage.map.size, 0, 'collecting must not mark anything read')
  marks.markRead([message]); s.applications[0].messages.push(msg('own', 'owner', 0))
  message = notifications(actor(), s).find(n => n.category === 'messages')
  assert.equal(message.needsAction, false); assert.equal(isRead(message, marks.load()), true)
  s.applications[0].messages.push(msg('new', 'student', 1))
  const items = notifications(actor(), s).filter(n => n.category === 'messages')
  assert.equal(items.length, 1); assert.equal(items[0].revision, 'new'); assert.equal(isRead(items[0], marks.load()), false)
  assert.equal(items[0].target.parentId, undefined)
})

test('publisher pause is informational, moderation pause remains actionable and critical', () => {
  const s = snapshot(); s.opportunities[0].status = 'paused'; s.opportunities[0].publisherPaused = true
  let item = notifications(actor(), s).find(n => n.id.includes('review-offer'))
  assert.equal(item.title, 'Прийом призупинено'); assert.equal(item.needsAction, false); assert.equal(item.critical, false)
  s.opportunities[0].publisherPaused = false
  item = notifications(actor(), s).find(n => n.id.includes('review-offer'))
  assert.equal(item.needsAction, true); assert.equal(item.critical, true)
})

test('status without authoritative change time is labeled current, not fabricated now', () => {
  const s = snapshot('student', 'student'); s.applications = [application()]; s.applications[0].status = 'invited'; s.applications[0].messages = []
  const [item] = notifications(actor('student', 'student'), s)
  assert.equal(item.occurredAt, null); assert.equal(item.timeLabel, 'Поточний стан'); assert.equal(item.needsAction, true)
})

test('organizer registration opens registrations and student messages remain private', () => {
  const organizers = createOrganizerSeed(now)
  const a = { id: 'local-organizer', role: 'organizer', sourceActorIds: { organizers: ORGANIZER_DEMO_OWNER } }
  const result = collect(a, { organizers }, now)
  assert.equal(result.find(n => n.id.startsWith('organizer:registration:')).target.view, 'registrations')
  const first = organizers.registrations[0]; first.messages.push(msg('owner-response', ORGANIZER_DEMO_OWNER))
  const student = collect({ id: first.studentId, role: 'student' }, { organizers }, now)
  assert.ok(student.some(n => n.target.entityId === first.id && n.revision === 'owner-response'))
  assert.equal(student.some(n => n.target.entityId === organizers.registrations[1].id), false)
  const admin = collect({ id: 'admin', role: 'admin' }, { organizers }, now)
  assert.equal(admin.some(n => n.category === 'messages'), false)
})

function tutorState() {
  const state = createTutoringSeed(now)
  state.bookings = [
    { id: 'booking', tutorId: 'tutor-math', studentId: 'student', subject: 'Вища математика', tutorName: 'Олена', status: 'requested', startsAt: iso(120), endsAt: iso(180), holdUntil: iso(10), createdAt: iso(-2) },
    { id: 'other-booking', tutorId: 'tutor-economics', studentId: 'someone', subject: 'Економіка', tutorName: 'Андрій', status: 'disputed', startsAt: iso(240), endsAt: iso(300), holdUntil: null, createdAt: iso(-1) },
  ]
  state.messages = [{ ...msg('tutor-message', 'student'), bookingId: 'booking' }, { ...msg('other-message', 'someone'), bookingId: 'other-booking' }]
  return state
}

test('tutor bookings and messages isolate owner; admin sees disputes without private chat', () => {
  const tutoring = tutorState(), before = JSON.stringify(tutoring)
  const result = collect({ id: 'tutor-demo', role: 'tutor' }, { tutoring }, now)
  assert.equal(result.filter(n => n.category === 'bookings').length, 1)
  assert.equal(result.find(n => n.category === 'messages').target.entityId, 'booking')
  const admin = collect({ id: 'admin', role: 'admin' }, { tutoring }, now)
  assert.equal(admin.filter(n => n.category === 'bookings').length, 1)
  assert.equal(admin.some(n => n.category === 'messages'), false)
  assert.equal(JSON.stringify(tutoring), before, 'notification projection must not change source state')
})

test('expired hold is derived without writing or inventing completion time', () => {
  const tutoring = tutorState(); tutoring.bookings[0].holdUntil = iso(-1)
  const item = collect({ id: 'student', role: 'student' }, { tutoring }, now).find(n => n.category === 'bookings')
  assert.equal(item.title, 'Строк очікування минув'); assert.equal(item.occurredAt, null)
  assert.equal(tutoring.bookings[0].status, 'requested')
})

test('urgent tutor notifications require eligible subject, free time, and no outstanding reply', () => {
  const tutoring = createTutoringSeed(now)
  tutoring.urgentRequests = [{ id: 'urgent', studentId: 'student', subject: 'Вища математика', topic: 'Інтеграли', budget: 500, startsAt: iso(120), minutes: 60, status: 'open', createdAt: iso(-1) }]
  const a = { id: 'tutor-demo', role: 'tutor' }
  assert.equal(collect(a, { tutoring }, now).filter(n => n.category === 'urgent').length, 1)
  tutoring.urgentReplies = [{ id: 'reply', requestId: 'urgent', tutorId: 'tutor-math', status: 'pending', price: 400, message: 'Готова', createdAt: iso(0) }]
  assert.equal(collect(a, { tutoring }, now).filter(n => n.category === 'urgent').length, 0)
  const own = collect({ id: 'student', role: 'student' }, { tutoring }, now).filter(n => n.category === 'urgent')
  assert.equal(own.length, 1); assert.equal(own[0].target.entityId, 'urgent')
  assert.equal(collect({ id: 'other-student', role: 'student' }, { tutoring }, now).length, 0)
  tutoring.urgentReplies = []; tutoring.urgentRequests[0].subject = 'Хімія'
  assert.equal(collect(a, { tutoring }, now).filter(n => n.category === 'urgent').length, 0)
})

test('promotion notifications scope company owner and use actual end time', () => {
  const s = snapshot(), target = { id: 'offer', ownerId: 'company', title: 'Аналітик', verified: true, published: true, closesAt: iso(10000) }
  const c = { id: 'campaign', ownerId: 'company', target, status: 'active', startsAt: iso(-10), endsAt: iso(60), demoActivatedAt: iso(-10), revision: 1 }
  const sources = { opportunities: s, promotions: { campaigns: [c, { ...c, id: 'foreign', ownerId: 'foreign' }] }, promotionTargets: [target] }
  let items = collect(actor(), sources, now).filter(n => n.category === 'promotion')
  assert.equal(items.length, 1); assert.equal(items[0].occurredAt, iso(60)); assert.equal(items[0].target.parentId, 'offer')
  target.published = false
  items = collect(actor(), sources, now).filter(n => n.category === 'promotion')
  assert.equal(items[0].critical, true); assert.equal(items[0].occurredAt, null)
})

test('package drafts and other owners are hidden; accepted quote and pending payment remain critical', () => {
  const plans = { schema: 1, requests: [{ id: 'req', ownerId: 'billing-owner', createdAt: iso(-10) }, { id: 'other', ownerId: 'foreign', createdAt: iso(-10) }], packages: [], orders: [] }
  const base = { id: 'pkg', requestId: 'req', ownerId: 'billing-owner', revision: 1, terms: { title: 'Мій пакет', expiresAt: iso(60) }, status: 'draft', acceptedAt: null }
  plans.packages = [base, { ...base, id: 'foreign', requestId: 'other', ownerId: 'foreign', status: 'sent' }]
  const a = { id: 'tutor-demo', role: 'tutor', billingOwnerIds: ['billing-owner'] }
  assert.equal(collect(a, { plans }, now).length, 0)
  base.status = 'accepted'; base.acceptedAt = iso(-1)
  plans.orders.push({ id: 'order', ownerId: 'billing-owner', status: 'awaiting_payment', createdAt: iso(-1), terms: base.terms })
  const items = collect(a, { plans }, now), store = storeFor(a, memory())
  assert.equal(items.length, 2); assert.equal(items.every(n => n.critical), true)
  assert.equal(filter(items, store.setCategory('billing', false)).length, 2)
  assert.equal(collect({ id: 'tutor-demo', role: 'student', billingOwnerIds: ['billing-owner'] }, { plans }, now).length, 0)
})

test('read marks persist per role and actor; optional categories filter while access remains visible', () => {
  const storage = memory(), s = snapshot(); s.applications = [application()]
  s.members = [{ id: 'invite', userId: 'owner', companyId: 'company', status: 'pending' }]
  const items = notifications(actor(), s), mine = storeFor(actor(), storage)
  const state = mine.markRead(items)
  assert.equal(items.every(n => isRead(n, storeFor(actor(), storage).load())), true)
  assert.equal(filter(items, state, 'unread').length, 0)
  assert.equal(isRead(items[0], storeFor(actor('school'), storage).load()), false)
  assert.equal(isRead(items[0], storeFor(actor('company', 'other'), storage).load()), false)
  mine.setCategory('messages', false); const prefs = mine.setCategory('access', false)
  assert.equal(filter(items, prefs).some(n => n.category === 'messages'), false)
  assert.equal(filter(items, prefs).some(n => n.category === 'access'), true)
})

test('corrupt and failed local storage do not silently reset marks', () => {
  const storage = memory(), marks = storeFor(actor(), storage)
  storage.setItem(marks.storageKey, '{bad')
  assert.throws(() => marks.load(), /не перезаписано/)
  assert.throws(() => marks.markRead([]), /не перезаписано/)
  assert.equal(storage.getItem(marks.storageKey), '{bad')
  const unavailable = storeFor(actor(), { getItem: () => null, setItem: () => { throw new Error('Quota') } })
  assert.throws(() => unavailable.markRead([]), /Не вдалося зберегти/)
})

test('local successful transactions emit source change only after durable write', async () => {
  const events = [], storage = memory()
  const localLoad = teacherModuleLoader({ crypto: { randomUUID }, Event, window: { dispatchEvent: event => events.push(event.type) } })
  const { createLocalPackageRepository } = localLoad('src/lib/business/customOffers.ts')
  const repo = createLocalPackageRepository(storage, { id: 'owner', admin: false }, () => now)
  repo.request('company', 'Потрібні додаткові місця у команді компанії')
  assert.deepEqual(events, ['xelay-business-notifications-source-change'])
  const failed = createLocalPackageRepository({ getItem: () => null, setItem: () => { throw Error('Quota') } }, { id: 'owner', admin: false }, () => now)
  assert.throws(() => failed.request('company', 'Потрібні додаткові місця у команді компанії'), /Quota/)
  assert.equal(events.length, 1)
  const { createLocalOrganizerRepository } = localLoad('src/lib/business/organizerRepository.ts')
  const organizers = createLocalOrganizerRepository({ id: 'student-test', role: 'student', name: 'Студент' }, storage)
  await organizers.execute({ type: 'registration.request', eventId: 'event-preview-career', contact: 'student@example.test', note: 'Планую прийти' })
  assert.equal(events.length, 2)
})
