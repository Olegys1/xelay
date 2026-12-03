import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'

const load = teacherModuleLoader({ crypto: { randomUUID } })
const { applyOrganizerCommand: apply, createOrganizerSeed, organizerSnapshot, organizerMetrics, newOrganizerEvent, fromKyivInput, kyivInput, organizerEventIssues, organizerPublicProfile, ORGANIZER_DEMO_OWNER } = load('src/lib/business/organizers.ts')
const { createLocalOrganizerRepository, createLocalOrganizerDraftRepository } = load('src/lib/business/organizerRepository.ts')
const now = Date.parse('2026-12-02T10:00:00Z')
const owner = { id: ORGANIZER_DEMO_OWNER, role: 'organizer', name: 'Campus Events' }
const student = { id: 'student-test', role: 'student', name: 'Тестова студентка' }
const other = { ...student, id: 'student-other', name: 'Другий студент' }
const admin = { id: 'admin-test', role: 'admin', name: 'Адміністратор' }
const run = (state, actor, command, at = now) => apply(state, actor, command, { now: at, id: randomUUID })
const request = (state, actor = student) => run(state, actor, { type: 'registration.request', eventId: 'event-preview-career', contact: 'student@example.test', note: 'Хочу дізнатися про стажування.' })
const find = (state, id) => state.events.find(e => e.id === id)

test('owner draft needs administrator approval before publishing and placement ends with the event', () => {
  let state = createOrganizerSeed(now)
  let event = state.events[1]
  assert.throws(() => run(state, owner, { type: 'event.publish', id: event.id, revision: event.revision }), /схвалення/)
  state = run(state, owner, { type: 'event.submit', id: event.id, revision: event.revision })
  event = find(state, event.id)
  assert.throws(() => run(state, owner, { type: 'event.review', id: event.id, revision: event.revision, approved: true, note: '' }), /адміністратору/)
  state = run(state, admin, { type: 'event.review', id: event.id, revision: event.revision, approved: true, note: 'Програму перевірено.' })
  event = find(state, event.id)
  state = run(state, owner, { type: 'event.publish', id: event.id, revision: event.revision })
  event = find(state, event.id)
  assert.equal(event.status, 'published')
  assert.equal(event.publicationEndsAt, event.endsAt)
  assert.equal(organizerSnapshot(state, student, now).events.length, 2)
})

test('editing, stale revisions, cross-owner writes and invalid covers are bounded', () => {
  const original = createOrganizerSeed(now), event = original.events[1]
  assert.throws(() => run(original, { ...owner, id: 'intruder' }, { type: 'event.save', event, revision: event.revision }), /доступу/)
  assert.throws(() => run(original, owner, { type: 'event.save', event: { ...event, cover: 'data:image/svg+xml;base64,AAAA' }, revision: event.revision }), /зображення/)
  assert.throws(() => run(original, owner, { type: 'event.save', event: { ...event, capacity: 0 }, revision: event.revision }), /кількість/)
  const next = run(original, owner, { type: 'event.save', event: { ...event, title: 'Оновлена назва події', status: 'published' }, revision: event.revision })
  assert.equal(find(next, event.id).status, 'draft')
  assert.equal(find(original, event.id).title, event.title)
  assert.throws(() => run(next, owner, { type: 'event.save', event, revision: event.revision }), /змінилися/)
})

test('two pending applications cannot overbook the last place, cancellation preserves history', () => {
  let state = createOrganizerSeed(now)
  state.events[0].capacity = 2 // one existing accepted participant, one remaining place
  state = request(state)
  state = request(state, other)
  const first = state.registrations.find(r => r.studentId === student.id), second = state.registrations.find(r => r.studentId === other.id)
  state = run(state, owner, { type: 'registration.accept', id: first.id })
  assert.throws(() => run(state, owner, { type: 'registration.accept', id: second.id }), /місця.*зайняті/)
  state = run(state, student, { type: 'message.send', registrationId: first.id, body: 'Дякую за підтвердження.' })
  state = run(state, student, { type: 'registration.cancel', id: first.id })
  assert.equal(state.registrations.find(r => r.id === first.id).messages.length, 1)
  state = run(state, owner, { type: 'registration.accept', id: second.id })
  assert.equal(state.registrations.find(r => r.id === second.id).status, 'accepted')
  assert.throws(() => run(state, student, { type: 'message.send', registrationId: first.id, body: 'Ще повідомлення' }), /скасовано/)
})

test('duplicate registration, capacity reduction, deadline and closed event are rejected', () => {
  let state = request(createOrganizerSeed(now))
  assert.throws(() => request(state), /вже є/)
  const mine = state.registrations.find(r => r.studentId === student.id)
  state = run(state, owner, { type: 'registration.accept', id: mine.id })
  const event = state.events[0]
  assert.throws(() => run(state, owner, { type: 'event.save', event: { ...event, capacity: 1 }, revision: event.revision }), /підтверджених/)
  assert.throws(() => run(state, other, { type: 'registration.request', eventId: event.id, contact: 'other@example.test', note: '' }, Date.parse(event.registrationEndsAt) + 1), /закрито/)
  state = run(state, owner, { type: 'event.close', id: event.id, revision: event.revision })
  assert.throws(() => request(state, other), /закрито/)
  assert.equal(state.registrations.find(r => r.id === mine.id).status, 'accepted')
})

test('students can access only their own applications and messages', () => {
  let state = request(createOrganizerSeed(now))
  const mine = state.registrations.find(r => r.studentId === student.id)
  assert.throws(() => run(state, other, { type: 'message.send', registrationId: mine.id, body: 'Стороннє повідомлення' }), /доступу/)
  assert.throws(() => run(state, student, { type: 'registration.accept', id: mine.id }), /організатор/)
  const view = organizerSnapshot(state, student, now)
  assert.equal(view.registrations.length, 1)
  assert.equal(view.registrations[0].studentId, student.id)
  assert.equal(view.profiles[0].contact, '')
  assert.equal(view.events.some(e => e.id === 'event-preview-workshop'), false)
  state = run(state, owner, { type: 'message.send', registrationId: mine.id, body: 'Добрий день! Напишемо деталі напередодні.' })
  assert.equal(organizerSnapshot(state, student, now).registrations[0].messages.length, 1)
})

test('profile updates need another review without dropping events or applications', () => {
  let state = request(createOrganizerSeed(now)), p = state.profiles[0]
  state = run(state, owner, { type: 'profile.save', profile: { ...p, about: 'Оновлений опис організатора та його студентських подій.' }, revision: p.revision })
  assert.equal(state.profiles[0].status, 'draft')
  assert.equal(state.registrations.length, 3)
  assert.throws(() => request(state, other), /закрито/)
  p = state.profiles[0]
  state = run(state, owner, { type: 'profile.submit', id: p.id, revision: p.revision })
  p = state.profiles[0]
  state = run(state, admin, { type: 'profile.review', id: p.id, revision: p.revision, approved: true, note: '' })
  assert.equal(request(state, other).registrations.length, 4)
})

test('date conversion uses Kyiv in both seasons and detects missing spring hour', () => {
  assert.equal(fromKyivInput('2026-12-10T18:30'), '2026-12-10T16:30:00.000Z')
  assert.equal(fromKyivInput('2026-07-10T18:30'), '2026-07-10T15:30:00.000Z')
  assert.equal(kyivInput('2026-12-10T16:30:00.000Z'), '2026-12-10T18:30')
  assert.throws(() => fromKyivInput('2026-03-29T03:30'), /літній час/)
  const e = { ...newOrganizerEvent('organizer-preview', now), title: 'Зустріч студентів', description: 'Зустріч студентів із представниками різних компаній.', place: 'Київ, головний корпус', price: 19.99 }
  assert.equal(organizerEventIssues(e, now).length, 0)
})

test('analytics derive from applications, exclude future records and never invent revenue', () => {
  let state = request(createOrganizerSeed(now))
  const before = organizerMetrics(state, 'organizer-preview', 7, now)
  assert.equal(before.total, 3)
  assert.equal(before.accepted, 1)
  assert.equal(before.requested, 2)
  assert.equal(before.awaitingReply, 1)
  assert.equal('revenue' in before, false)
  const mine = state.registrations.find(r => r.studentId === student.id)
  state = run(state, student, { type: 'registration.cancel', id: mine.id })
  assert.equal(organizerMetrics(state, 'organizer-preview', 7, now).cancelled, 1)
  state.registrations[0].createdAt = new Date(now + 1000).toISOString()
  assert.equal(organizerMetrics(state, 'organizer-preview', 7, now).total, 2)
})

test('repository preserves submissions and conversation across actors and reload', async () => {
  const rows = new Map(), storage = { getItem: k => rows.get(k) || null, setItem: (k, v) => rows.set(k,v) }
  const studentRepo = createLocalOrganizerRepository(student, storage), ownerRepo = createLocalOrganizerRepository(owner, storage)
  let state = await studentRepo.execute({ type: 'registration.request', eventId: 'event-preview-career', contact: 'student@example.test', note: 'Заявка для перевірки збереження.' })
  const mine = state.registrations[0]
  await ownerRepo.execute({ type: 'registration.accept', id: mine.id })
  await ownerRepo.execute({ type: 'message.send', registrationId: mine.id, body: 'Підтверджено. Чекаємо на події!' })
  state = createLocalOrganizerRepository(student, storage).load()
  assert.equal(state.registrations[0].status, 'accepted')
  assert.equal(state.registrations[0].messages[0].body, 'Підтверджено. Чекаємо на події!')
  assert.equal(state.registrations.length, 1)
})

test('public organizer projection exposes published events without private contacts or review notes', () => {
  const state = createOrganizerSeed(now)
  state.profiles[0].website = 'https://events.example.test'
  const publicProfile = organizerPublicProfile(state, 'organizer-preview', now)
  assert.equal(publicProfile.available, true)
  assert.equal(publicProfile.website, 'https://events.example.test')
  assert.equal(publicProfile.events.length, 1)
  assert.equal('contact' in publicProfile, false)
  assert.equal('ownerId' in publicProfile, false)
  assert.equal('reviewNote' in publicProfile, false)
  assert.equal('reviewNote' in publicProfile.events[0], false)
  assert.equal('registrations' in publicProfile, false)
  state.profiles[0].status = 'pending'
  assert.equal(organizerPublicProfile(state, 'organizer-preview', now).events.length, 0)
  state.profiles[0].website = 'javascript:alert(1)'
  assert.equal(organizerPublicProfile(state, 'organizer-preview', now).website, '')
  assert.equal(organizerPublicProfile(state, 'missing', now), null)
})

test('message retry is idempotent for an actor and cannot silently replace content', () => {
  let state = request(createOrganizerSeed(now))
  const registrationId = state.registrations.find(row => row.studentId === student.id).id
  const command = { type: 'message.send', registrationId, body: 'Чи можна прийти на 15 хвилин раніше?', clientRequestId: 'message-retry-001' }
  state = run(state, student, command)
  const auditCount = state.audit.length
  state = run(state, student, command)
  assert.equal(state.registrations.find(row => row.id === registrationId).messages.length, 1)
  assert.equal(state.audit.length, auditCount)
  assert.throws(() => run(state, student, { ...command, body: 'Змінений текст' }), /іншого повідомлення/)
  state = run(state, owner, { ...command, body: 'Так, можете прийти раніше.' })
  assert.equal(state.registrations.find(row => row.id === registrationId).messages.length, 2)
  assert.throws(() => run(state, other, command), /доступу/)
})

test('failed local persistence does not report or retain a sent message', async () => {
  const rows = new Map()
  let failWrite = false
  const storage = { getItem: key => rows.get(key) || null, setItem: (key, value) => { if (failWrite) throw new Error('Storage quota exceeded'); rows.set(key, value) } }
  const repo = createLocalOrganizerRepository(owner, storage)
  const before = repo.load()
  const registrationId = before.registrations[0].id, previousCount = before.registrations[0].messages.length
  failWrite = true
  await assert.rejects(repo.execute({ type: 'message.send', registrationId, body: 'Важлива адреса події', clientRequestId: 'storage-check-001' }), /quota/)
  assert.equal(repo.load().registrations.find(row => row.id === registrationId).messages.length, previousCount)
  failWrite = false
  await repo.execute({ type: 'message.send', registrationId, body: 'Важлива адреса події', clientRequestId: 'storage-check-001' })
  assert.equal(createLocalOrganizerRepository(owner, storage).load().registrations.find(row => row.id === registrationId).messages.length, previousCount + 1)
})

test('custom event minutes and lengths survive save and reload without rounding to slots', async () => {
  const rows = new Map(), storage = { getItem: key => rows.get(key) || null, setItem: (key, value) => rows.set(key, value) }
  const repo = createLocalOrganizerRepository(owner, storage)
  const event = repo.load().events[1]
  const future = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10)
  const startsAt = fromKyivInput(future + 'T15:17'), endsAt = fromKyivInput(future + 'T16:42'), registrationEndsAt = fromKyivInput(future + 'T14:53')
  await repo.execute({ type: 'event.save', event: { ...event, startsAt, endsAt, registrationEndsAt }, revision: event.revision })
  const saved = createLocalOrganizerRepository(owner, storage).load().events.find(row => row.id === event.id)
  assert.equal(kyivInput(saved.startsAt), future + 'T15:17')
  assert.equal(kyivInput(saved.endsAt), future + 'T16:42')
  assert.equal(kyivInput(saved.registrationEndsAt), future + 'T14:53')
  assert.equal((Date.parse(saved.endsAt) - Date.parse(saved.startsAt)) / 60000, 85)
})

test('composition drafts survive reload and are isolated by actor and registration', () => {
  const rows = new Map(), storage = { getItem: key => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value) }
  const ownerDrafts = createLocalOrganizerDraftRepository(owner.id, storage)
  ownerDrafts.save('registration-1', 'Почав відповідь щодо місця зустрічі')
  ownerDrafts.save('registration-2', 'Друга незалежна чернетка')
  const reloaded = createLocalOrganizerDraftRepository(owner.id, storage)
  assert.deepEqual({ ...reloaded.load(['registration-1', 'registration-2']) }, { 'registration-1': 'Почав відповідь щодо місця зустрічі', 'registration-2': 'Друга незалежна чернетка' })
  assert.deepEqual({ ...createLocalOrganizerDraftRepository(student.id, storage).load(['registration-1']) }, {})
  assert.deepEqual({ ...reloaded.load(['registration-3']) }, {})
  reloaded.save('registration-1', '')
  assert.deepEqual({ ...reloaded.load(['registration-1', 'registration-2']) }, { 'registration-2': 'Друга незалежна чернетка' })
})

test('composition storage errors surface to the UI while old draft stays intact', () => {
  const rows = new Map(), storage = { getItem: key => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value) }
  const drafts = createLocalOrganizerDraftRepository(owner.id, storage)
  drafts.save('registration-1', 'Збережений текст')
  const blocked = createLocalOrganizerDraftRepository(owner.id, { getItem: storage.getItem, setItem: () => { throw new Error('Storage blocked') } })
  assert.throws(() => blocked.save('registration-1', 'Нове повідомлення'), /blocked/)
  assert.equal(drafts.load(['registration-1'])['registration-1'], 'Збережений текст')
  assert.throws(() => drafts.save('registration-1', 'a'.repeat(3001)), /3000/)
})
