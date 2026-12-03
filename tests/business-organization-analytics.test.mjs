import test from 'node:test'
import assert from 'node:assert/strict'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const load = teacherModuleLoader()
const { organizationAnalytics, firstResponseMinutes, applicationNeedsReply, applicationActivity, organizationReportCsv } = load('src/lib/business/organizationAnalytics.ts')
const day = 86400000, now = Date.parse('2026-12-10T12:00:00Z')
const iso = offset => new Date(now + offset).toISOString()
const offer = (id, extra = {}) => ({ id, companyId: 'company-a', title: `Пропозиція ${id}`, status: 'approved', deadline: '', ...extra })
const application = (id, extra = {}) => ({ id, opportunityId: 'offer-a', companyId: 'company-a', studentId: 'student-a', studentName: 'Тестова студентка', status: 'sent', messages: [], message: 'Хочу дізнатися більше.', createdAt: iso(-day), updatedAt: iso(-day), ...extra })
const message = (authorId, at) => ({ id: `${authorId}-${at}`, authorId, createdAt: iso(at), body: 'Тестове повідомлення' })

test('report scopes company, dates and students without counting future or invalid submissions', () => {
  const report = organizationAnalytics({ companyId: 'company-a', now, period: 7, offers: [offer('offer-a'), offer('other', { companyId: 'company-b' })], applications: [
    application('a'), application('b', { opportunityId: 'archived', status: 'invited' }),
    application('previous', { createdAt: iso(-8 * day) }), application('older', { createdAt: iso(-20 * day) }),
    application('foreign', { companyId: 'company-b' }), application('future', { createdAt: iso(day) }), application('bad', { createdAt: 'invalid' }),
  ] })
  assert.equal(report.total, 2)
  assert.equal(report.uniqueStudents, 1)
  assert.equal(report.previous, 1)
  assert.equal(report.statusCounts.invited, 1)
  assert.equal(report.timeline.reduce((sum, item) => sum + item.count, 0), 2)
  assert.equal(report.distribution.find(item => item.id === 'archived').title, 'Архівна публікація')
  assert.equal(report.distribution.some(item => item.id === 'other'), false)
  assert.equal(report.awaitingReplyAll, 4)
})

test('reply-needed follows actual message chronology and excludes closed conversations', () => {
  assert.equal(applicationNeedsReply(application('new')), true)
  const answered = application('answered', { messages: [message('company-member', -30 * 60000)] })
  assert.equal(applicationNeedsReply(answered), false)
  const replied = application('replied', { messages: [message('student-a', -10 * 60000), message('company-member', -30 * 60000)] })
  assert.equal(applicationNeedsReply(replied), true)
  assert.equal(applicationActivity(replied), now - 10 * 60000)
  assert.equal(applicationNeedsReply({ ...replied, status: 'completed' }), false)
  assert.equal(applicationNeedsReply({ ...replied, status: 'withdrawn' }), false)
})

test('first response uses first company member message after submission; median is not an average', () => {
  const a = application('a', { createdAt: iso(-120 * 60000), messages: [message('student-a', -115 * 60000), message('staff-2', -110 * 60000), message('owner', -10 * 60000)] })
  const b = application('b', { createdAt: iso(-120 * 60000), messages: [message('owner', -90 * 60000)] })
  const c = application('c', { createdAt: iso(-500 * 60000), messages: [message('staff-1', -100 * 60000)] })
  assert.equal(firstResponseMinutes(a), 10)
  assert.equal(firstResponseMinutes(application('none')), null)
  assert.equal(firstResponseMinutes(application('bad', { createdAt: iso(-60 * 60000), messages: [message('owner', -90 * 60000)] })), null)
  const report = organizationAnalytics({ companyId: 'company-a', now, period: 7, offers: [], applications: [a, b, c, application('no-answer')] })
  assert.equal(report.responseCount, 3)
  assert.equal(report.medianResponseMinutes, 30)
})

test('empty and all-time reports remain finite, use current states and respect Kyiv deadline day', () => {
  const report = organizationAnalytics({ companyId: 'company-a', now: Date.parse('2026-07-10T21:30:00Z'), period: 'all', offers: [offer('expired', { deadline: '2026-07-10' }), offer('active', { deadline: '2026-07-11' })], applications: [] })
  assert.equal(report.total, 0)
  assert.equal(report.previous, null)
  assert.equal(report.medianResponseMinutes, null)
  assert.equal(report.activeOffers, 1)
  assert.ok(report.timeline.every(item => Number.isFinite(item.start) && Number.isFinite(item.end) && item.count === 0))
})

test('spreadsheet export escapes quotes and neutralizes formula-like titles', () => {
  const csv = organizationReportCsv([['Публікація', 'Заявки'], ['=HYPERLINK("https://example.test")', 2], ['  +SUM(1,2)', 1], ['Курс "Дані"', 3]])
  assert.ok(csv.startsWith('\ufeff'))
  assert.ok(csv.includes('"\'=HYPERLINK(""https://example.test"")"'))
  assert.ok(csv.includes('"\'  +SUM(1,2)"'))
  assert.ok(csv.includes('"Курс ""Дані""";"3"'))
})
