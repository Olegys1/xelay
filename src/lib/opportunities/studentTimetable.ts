import { homeKyivClock, homeShiftDate } from '../homeDashboardModel'
import { supabaseHomeLearningSource, type HomeLearningDataSource } from '../homeDashboardRepository'
import { projectStudentElectiveTimetable, studentElectiveSetupState } from '../studentElectiveTimetable'
import type { WeeklyLesson } from './studentDiscovery'

export type OpportunityTimetable = { lessons?: WeeklyLesson[]; note: string }
/** Only the student's published calendar is used. No grades, names or draft plans. */
export async function loadOpportunityTimetable(userId: string, signal?: AbortSignal, source: HomeLearningDataSource = supabaseHomeLearningSource, now = new Date().toISOString()): Promise<OpportunityTimetable> {
  const current = () => !signal?.aborted
  const check = () => { if (!current()) throw new DOMException('Aborted', 'AbortError') }
  await source.assertActor(userId, signal)
  const access = await source.access(userId, signal)
  check()
  const groups = [...new Map(access.groups.filter(group => group.representative_id === userId || access.memberships.some(member => member.user_id === userId && member.group_id === group.id && member.status === 'accepted')).map(group => [group.id, group])).values()]
  if (!groups.length) return { note: 'Додайте свою навчальну групу, щоб зіставити графік із парами.' }
  if (groups.length > 100) throw new Error('SCHEDULE_TOO_LARGE')
  const from = homeKyivClock(now).date, until = homeShiftDate(from, 27)
  const lessons: WeeklyLesson[] = []
  let incomplete = false, next = 0
  await Promise.all(Array.from({ length: Math.min(3, groups.length) }, async () => {
    while (next < groups.length) {
      check()
      const group = groups[next++]
      const rows = await source.schedule(group.id, current)
      if (rows.some(row => row.group_id !== group.id)) throw new Error('SCHEDULE_INVALID')
      const plans = rows.some(row => row.is_elective_block) ? await source.electivePlans?.(userId, group.id, signal) ?? [] : []
      if (plans.some(plan => plan.user_id !== userId || plan.group_id !== group.id)) throw new Error('SCHEDULE_INVALID')
      if (!rows.length) incomplete = true
      for (let date = from; date <= until; date = homeShiftDate(date, 1)) {
        if (studentElectiveSetupState(rows, plans, userId, group.id, date).needsSetup) incomplete = true
        for (const row of projectStudentElectiveTimetable(rows, plans, userId, group.id, date)) {
          if (!row.is_elective_block) lessons.push({ day: new Date(date + 'T12:00:00Z').getUTCDay() || 7, start: row.starts_at.slice(0, 5), end: row.ends_at.slice(0, 5), date, from, until })
        }
      }
    }
  }))
  await source.assertActor(userId, signal)
  check()
  if (incomplete || !lessons.length) return { note: 'Розклад ще неповний. Перевірте пари та особисті вибіркові предмети у своїй групі.' }
  return { lessons, note: `Зіставляємо з вашими парами з ${from.split('-').reverse().join('.')} до ${until.split('-').reverse().join('.')}. Час за Києвом.` }
}
