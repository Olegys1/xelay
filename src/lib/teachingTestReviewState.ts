import type { TeachingTest, TeachingTestAttempt, TeachingTestAttemptHistory } from './teachingTests'

/** History stays separate from grading, bonuses and bulk publication of this test. */
export function teachingReviewRelatedAttempts(attempts: TeachingTestAttempt[], history: TeachingTestAttemptHistory[], testId: string) {
  const seen = new Set(attempts.map(attempt => attempt.id))
  return history.filter(attempt => {
    if (attempt.test_id === testId || seen.has(attempt.id)) return false
    seen.add(attempt.id)
    return true
  })
}

/** Advance only from a received server clock; local wall time is elapsed time. */
export function teachingReviewServerNow(serverNow: string | undefined, receivedAt: number, localNow: number): number {
  const server = Date.parse(serverNow || '')
  return Number.isFinite(server) ? server + Math.max(0, localNow - receivedAt) : NaN
}

export function teachingReviewReadyAt(test: TeachingTest): number {
  if (test.closed_early_at) return Date.parse(test.closed_early_at)
  const dates = [test.closes_at, test.results_ready_at, ...(test.overrides || []).map(item => item.closes_at)]
    .filter((value): value is string => Boolean(value)).map(value => Date.parse(value)).filter(Number.isFinite)
  return dates.length ? Math.max(...dates) : NaN
}

export function teachingReviewActiveAttempts(attempts: TeachingTestAttempt[], serverNow: number): number {
  return attempts.filter(attempt => attempt.status === 'in_progress'
    && (!Number.isFinite(serverNow) || !Number.isFinite(Date.parse(attempt.expires_at)) || Date.parse(attempt.expires_at) > serverNow)).length
}
