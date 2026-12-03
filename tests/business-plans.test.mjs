import test from 'node:test'
import assert from 'node:assert/strict'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'

const load = teacherModuleLoader({ crypto: globalThis.crypto })
const { BUSINESS_PLANS, plansForKind, planExpiry, canPublishWithPlan, lessonRevenue } = load('src/lib/business/plans.ts')
const { createLocalPackageRepository } = load('src/lib/business/customOffers.ts')
function fixture() {
  const map = new Map(), storage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) }
  let now = Date.parse('2026-12-02T12:00:00Z'), id = 0
  const make = (identity, admin = false) => createLocalPackageRepository(storage, { id: identity, admin }, () => now, () => `package-${++id}`)
  return { alice: make('org-a'), bob: make('org-b'), admin: make('admin', true), reopen: () => make('org-a'), advance: milliseconds => { now += milliseconds } }
}
const terms = () => ({ title: 'Набір для двох відділів', amountMinor: 300000, days: 30, activeOffers: 10, seats: 5, candidateSearch: true, commissionBps: 0, details: 'Десять одночасних вакансій і доступ до добровільно відкритих резюме.', expiresAt: '2026-12-09T12:00:00Z' })

test('promotion quote purpose persists through admin review and accepted order without activating an ad', () => {
  const f = fixture()
  const request = f.alice.request('company', 'Просування курсу: ТОП на 10 днів, бюджет до 500 грн.', 'promotion')
  assert.equal(f.reopen().load().requests[0].purpose, 'promotion')
  assert.equal(f.admin.load().requests.find(r => r.id === request.id).purpose, 'promotion')
  const quote = f.admin.draft(request.id, { ...terms(), title: 'Просування курсу', details: 'ТОП для курсу на 10 днів після підтвердження оплати.', candidateSearch: false })
  f.admin.send(quote.id, quote.revision)
  const sent = f.alice.load().packages[0]
  f.alice.respond(sent.id, sent.revision, true)
  assert.equal(f.reopen().load().orders[0].status, 'awaiting_payment')
  assert.equal(f.bob.load().orders.length, 0)
})

test('catalog has agreed prices and no paid tutor profile', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(plansForKind('company').map(p => [p.price, p.activeOffers, p.seats]))), [[800,1,1],[1450,3,3],[2350,7,5]])
  assert.equal(plansForKind('school')[0].price, 550)
  assert.equal(plansForKind('organizer')[0].price, 550)
  assert.equal(plansForKind('tutor')[0].price, 0)
  assert.equal(plansForKind('tutor')[0].commissionBps, 1500)
  assert.deepEqual(JSON.parse(JSON.stringify(lessonRevenue(40000))), { priceMinor:40000, feeMinor:6000, tutorMinor:34000, commissionBps:1500 })
  assert.throws(() => lessonRevenue(-1))
  assert.throws(() => lessonRevenue(100,10001))
})
test('event placement ends with event, other placements last 30 days and expired entitlements deny publication', () => {
  const event = plansForKind('organizer')[0], plan = plansForKind('company')[0], start = '2026-12-02T12:00:00Z'
  assert.equal(planExpiry(event,start,'2026-12-10T15:00:00Z'),'2026-12-10T15:00:00.000Z')
  assert.equal(planExpiry(event,start,'2027-02-10T15:00:00Z'),'2027-01-01T12:00:00.000Z')
  assert.throws(() => planExpiry(event,start,'2026-12-01T15:00:00Z'))
  assert.equal(planExpiry(plan,start),'2027-01-01T12:00:00.000Z')
  assert.equal(planExpiry(plansForKind('tutor')[0],start),null)
  assert.equal(canPublishWithPlan(plan,0,'2026-12-30T00:00:00Z',Date.parse(start)),true)
  assert.equal(canPublishWithPlan(plan,1,'2026-12-30T00:00:00Z',Date.parse(start)),false)
  assert.equal(canPublishWithPlan(plan,0,start,Date.parse(start)),false)
  assert.equal(canPublishWithPlan(plan,-1,'2026-12-30T00:00:00Z',Date.parse(start)),false)
})
test('custom package request, admin draft, send, accept, order survive reload without activating access', () => {
  const f = fixture(), request = f.alice.request('company','Потрібно десять вакансій для двох різних відділів.')
  assert.equal(f.reopen().load().requests[0].id,request.id)
  assert.equal(f.bob.load().requests.length,0)
  const pkg = f.admin.draft(request.id,terms())
  assert.equal(f.admin.draft(request.id,terms()).id,pkg.id)
  assert.throws(() => f.admin.draft(request.id,{...terms(),amountMinor:400000}),/чернетка/)
  assert.equal(f.admin.load().packages.length,1)
  assert.equal(f.alice.load().packages.length,0)
  f.admin.send(pkg.id,pkg.revision)
  const sent = f.reopen().load().packages[0]
  assert.equal(sent.status,'sent')
  f.alice.respond(sent.id,sent.revision,true)
  const result = f.reopen().load()
  assert.equal(result.packages[0].status,'accepted')
  assert.deepEqual(result.packages[0].acceptedTerms,terms())
  assert.equal(result.orders.length,1)
  assert.equal(result.orders[0].status,'awaiting_payment')
  assert.equal('paidAt' in result.orders[0],false)
  result.packages[0].acceptedTerms.amountMinor = 1
  assert.equal(f.reopen().load().packages[0].acceptedTerms.amountMinor,300000)
  assert.throws(() => f.alice.respond(sent.id,sent.revision,true),/змінилися/)
  assert.throws(() => f.admin.update(sent.id,result.packages[0].revision,terms()),/переписати/)
})
test('owner isolation and admin approval boundaries', () => {
  const f = fixture(), request = f.alice.request('school','Потрібно розмістити десять курсів із різними датами.')
  assert.throws(() => f.alice.draft(request.id,terms()),/адміністратору/)
  const pkg = f.admin.draft(request.id,terms())
  assert.throws(() => f.bob.send(pkg.id,pkg.revision),/адміністратору/)
  f.admin.send(pkg.id,pkg.revision)
  const sent = f.alice.load().packages[0]
  assert.equal(f.bob.load().packages.length,0)
  assert.throws(() => f.bob.respond(sent.id,sent.revision,true),/недоступна/)
  assert.throws(() => f.admin.respond(sent.id,sent.revision,true),/власник/)
  f.alice.respond(sent.id,sent.revision,false)
  assert.equal(f.alice.load().orders.length,0)
  assert.equal(f.alice.load().packages[0].status,'declined')
})
test('stale drafts and expired offers cannot be accepted', () => {
  const f = fixture(), request = f.alice.request('organizer','Потрібно розмістити серію подій для студентів.')
  const pkg = f.admin.draft(request.id,terms()), changed = f.admin.update(pkg.id,pkg.revision,{...terms(),amountMinor:400000})
  assert.throws(() => f.admin.send(pkg.id,pkg.revision),/змінилися/)
  f.admin.send(pkg.id,changed.revision)
  const sent = f.alice.load().packages[0]
  f.advance(8*86400000)
  assert.throws(() => f.alice.respond(sent.id,sent.revision,true),/Строк/)
  assert.equal(f.alice.load().orders.length,0)
})
test('invalid numbers, expiry, content rejected and ordinary plan requests are idempotent', () => {
  const f = fixture()
  assert.throws(() => f.alice.request('company','коротко'))
  const request = f.alice.request('tutor','Потрібні індивідуальні умови для проведення занять.')
  for (const patch of [{amountMinor:-1},{amountMinor:Infinity},{days:0},{seats:0},{activeOffers:-1},{commissionBps:10001},{expiresAt:'invalid'},{details:'x'}]) assert.throws(() => f.admin.draft(request.id,{...terms(),...patch}))
  const order = f.alice.selectPlan('company-start')
  assert.equal(f.alice.selectPlan('company-start').id,order.id)
  assert.equal(f.alice.load().orders.length,1)
  assert.equal(f.bob.load().orders.length,0)
  assert.throws(() => f.alice.selectPlan('tutor-free'),/не потрібна/)
  assert.equal(BUSINESS_PLANS.every(plan => Number.isInteger(plan.price)),true)
})
