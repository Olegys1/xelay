import test from 'node:test'
import assert from 'node:assert/strict'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const load = teacherModuleLoader()
const { recordLocalListingEvent: record, readListingMetrics: read, listingMetricTotals: totals, LISTING_METRICS_KEY } = load('src/lib/business/listingMetrics.ts')
const { organizationAnalytics } = load('src/lib/business/organizationAnalytics.ts')
const store = () => { const map = new Map(); return { getItem: key => map.get(key) || null, setItem: (key, value) => map.set(key, value) } }
const now = Date.parse('2026-12-02T12:00:00Z'), day = 86400000
const input = { targetId: 'offer-1', ownerId: 'company-1', visitorId: 'student-1', type: 'impression', eligible: true, visibleMs: 1000, visibleRatio: .5, now }
test('listing metrics require genuine visibility, eligibility and exclude all owner memberships', () => {
 const storage = store()
 for (const extra of [{ visibleMs: 999 }, { visibleRatio: .49 }, { visibleRatio: NaN }, { visibleRatio: 1.1 }, { eligible: false }, { ownerIds: ['company-1'] }, { visitorId: 'company-1' }, { visitorId: '' }]) assert.equal(record({ ...input, ...extra }, storage), false)
 assert.equal(read(storage, now).length, 0)
 assert.equal(record(input, storage), true)
 assert.equal(record(input, storage), false)
 assert.equal(record({ ...input, type: 'open', visibleMs: undefined, visibleRatio: undefined }, storage), true)
 assert.equal(record({ ...input, type: 'open' }, storage), false)
 assert.deepEqual({ ...totals(read(storage, now), 'company-1') }, { impressions: 1, opens: 1, visitors: 1 })
})
test('daily dedup uses Kyiv date and retains 90 days without mixing owners or targets', () => {
 const storage = store(), beforeMidnight = Date.parse('2026-12-02T21:59:59Z')
 assert.equal(record({ ...input, now: beforeMidnight }, storage), true)
 assert.equal(record({ ...input, now: beforeMidnight + 2000 }, storage), true)
 assert.equal(record({ ...input, targetId: 'offer-2', now: beforeMidnight + 2000 }, storage), true)
 assert.equal(record({ ...input, ownerId: 'company-2', now: beforeMidnight + 2000 }, storage), true)
 assert.equal(totals(read(storage, beforeMidnight + 2000), 'company-1', 'offer-1').impressions, 2)
 assert.equal(read(storage, beforeMidnight + 91 * day).length, 0)
 storage.setItem(LISTING_METRICS_KEY, '{bad JSON')
 assert.equal(read(storage, now).length, 0)
 assert.equal(record(input, { getItem: () => null, setItem: () => { throw Error('blocked') } }), false)
})
test('per-offer analytics join real observations to applications and keep date/owner isolation', () => {
 const storage = store()
 record({ ...input, visitorId: 'other', type: 'open', now: now - 8 * day }, storage)
 record({ ...input, now: now - day }, storage)
 record({ ...input, type: 'open', now: now - day }, storage)
 record({ ...input, ownerId: 'company-2', type: 'open' }, storage)
 const report = organizationAnalytics({ companyId: 'company-1', period: 7, now, offers: [{ id: 'offer-1', companyId: 'company-1', title: 'Курс', status: 'approved', deadline: '' }], applications: [{ id: 'a', companyId: 'company-1', opportunityId: 'offer-1', studentId: 'student-1', messages: [], status: 'sent', createdAt: new Date(now - day).toISOString() }], listingEvents: read(storage, now) })
 assert.equal(report.distribution[0].impressions, 1)
 assert.equal(report.distribution[0].opens, 1)
 assert.equal(report.distribution[0].applications, 1)
 assert.deepEqual({ ...report.listingTotals }, { impressions: 1, opens: 1, visitors: 1 })
})
