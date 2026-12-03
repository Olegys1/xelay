import type { ApplicationStatus, CareerApplication, Opportunity } from '../opportunities/types'
import { listingMetricTotals, type ListingMetricEvent } from './listingMetrics'

export type AnalyticsPeriod = 7 | 30 | 90 | 'all'
const DAY = 86_400_000
const time = (value: string) => Date.parse(value)
export function organizationReportCsv(rows: (string | number)[][]): string {
  const cell = (value: string | number) => {
    const text = String(value)
    const safe = typeof value === 'string' && /^[\s]*[=+@-]/.test(text) ? `'${text}` : text
    return `"${safe.replace(/"/g, '""')}"`
  }
  return '\ufeff' + rows.map(row => row.map(cell).join(';')).join('\r\n')
}
export function applicationNeedsReply(application: CareerApplication): boolean {
  if (application.status === 'completed' || application.status === 'withdrawn') return false
  const last = [...application.messages].sort((a, b) => time(a.createdAt) - time(b.createdAt)).slice(-1)[0]
  return !last || last.authorId === application.studentId
}
export function applicationActivity(application: CareerApplication): number {
  return Math.max(time(application.createdAt) || 0, ...application.messages.map(message => time(message.createdAt) || 0))
}
export function firstResponseMinutes(application: CareerApplication): number | null {
  const started = time(application.createdAt)
  const responses = application.messages.filter(message => message.authorId !== application.studentId && time(message.createdAt) >= started)
  if (!Number.isFinite(started) || !responses.length) return null
  return (Math.min(...responses.map(message => time(message.createdAt))) - started) / 60_000
}
export function organizationAnalytics({ companyId, offers, applications, period = 30, now = Date.now(), listingEvents = [] }: {
  companyId: string; offers: readonly Opportunity[]; applications: readonly CareerApplication[]; period?: AnalyticsPeriod; now?: number; listingEvents?: readonly ListingMetricEvent[]
}) {
  const ownOffers = offers.filter(offer => offer.companyId === companyId)
  const today = new Date(now).toLocaleDateString('en-CA', { timeZone: 'Europe/Kyiv' })
  const own = applications.filter(application => application.companyId === companyId && Number.isFinite(time(application.createdAt)) && time(application.createdAt) <= now)
  const cutoff = period === 'all' ? -Infinity : now - period * DAY
  const cohort = own.filter(application => time(application.createdAt) >= cutoff)
  const previous = period === 'all' ? null : own.filter(application => time(application.createdAt) >= cutoff - period * DAY && time(application.createdAt) < cutoff).length
  const statusCounts: Record<ApplicationStatus, number> = { sent: 0, reviewing: 0, invited: 0, completed: 0, withdrawn: 0 }
  const responseTimes: number[] = []
  for (const application of cohort) {
    statusCounts[application.status] += 1
    const response = firstResponseMinutes(application)
    if (response !== null) responseTimes.push(response)
  }
  responseTimes.sort((a, b) => a - b)
  const middle = Math.floor(responseTimes.length / 2)
  const medianResponseMinutes = !responseTimes.length ? null : responseTimes.length % 2 ? responseTimes[middle] : (responseTimes[middle - 1] + responseTimes[middle]) / 2
  const start = period === 'all' ? Math.min(now - 6 * DAY, ...cohort.map(application => time(application.createdAt))) : cutoff
  const bucketCount = Math.min(14, Math.max(1, Math.ceil((now - start) / DAY)))
  const bucketWidth = Math.max(DAY, (now - start) / bucketCount)
  const timeline = Array.from({ length: bucketCount }, (_, index) => ({ start: start + index * bucketWidth, end: index === bucketCount - 1 ? now : start + (index + 1) * bucketWidth, count: 0 }))
  for (const application of cohort) {
    const index = Math.min(bucketCount - 1, Math.max(0, Math.floor((time(application.createdAt) - start) / bucketWidth)))
    timeline[index].count += 1
  }
  const offerMap = new Map(ownOffers.map(offer => [offer.id, offer]))
  const distribution = new Map<string, { id: string; title: string; applications: number; invited: number; completed: number }>()
  for (const offer of ownOffers) distribution.set(offer.id, { id: offer.id, title: offer.title, applications: 0, invited: 0, completed: 0 })
  for (const application of cohort) {
    let row = distribution.get(application.opportunityId)
    if (!row) { row = { id: application.opportunityId, title: 'Архівна публікація', applications: 0, invited: 0, completed: 0 }; distribution.set(application.opportunityId, row) }
    row.applications += 1
    if (application.status === 'invited') row.invited += 1
    if (application.status === 'completed') row.completed += 1
  }
  return {
    total: cohort.length, uniqueStudents: new Set(cohort.map(application => application.studentId)).size, previous,
    responseCount: responseTimes.length, medianResponseMinutes, statusCounts, timeline,
    awaitingReply: cohort.filter(applicationNeedsReply).length,
    awaitingReplyAll: own.filter(applicationNeedsReply).length,
    activeOffers: ownOffers.filter(offer => offer.status === 'approved' && (!offer.deadline || offer.deadline.slice(0, 10) >= today)).length,
    distribution: [...distribution.values()].map(row => ({ ...row, ...listingMetricTotals(listingEvents, companyId, row.id, cutoff) })).sort((a, b) => b.applications - a.applications || a.title.localeCompare(b.title, 'uk')),
    listingTotals: listingMetricTotals(listingEvents, companyId, undefined, cutoff),
    applications: cohort, offerMap,
  }
}
