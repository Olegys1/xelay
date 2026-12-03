import type { CareerResume, Opportunity } from '../opportunities/types'
import { compareWeek, type WeeklyLesson } from '../opportunities/studentDiscovery'

export interface RecommendationContext {
  resume: CareerResume | null
  directions: readonly string[]
  weeklyLessons?: readonly WeeklyLesson[]
  now: number
}
const normal = (value: string) => value.trim().toLocaleLowerCase('uk-UA')
/** Explainable local ranking. Call only after visibility, moderation and user filters. */
export function businessRecommendation(item: Opportunity, context: RecommendationContext) {
  const { resume, directions, now } = context
  const reasons: string[] = []
  let score = 0
  if (item.audienceMatch === true) { score += 20; reasons.push(item.audience?.programmeId ? 'Для твоєї освітньої програми' : 'Для твого факультету') }
  if (item.direction && directions.some(d => normal(d) === normal(item.direction))) {
    score += 25; reasons.push('Напрям із твоїх інтересів')
  }
  if (resume?.seeking.includes(item.kind)) { score += 10; reasons.push('Тип пропозиції, який ти шукаєш') }
  const text = normal([item.title, item.summary, item.description, item.direction].join(' '))
  const skills = [...new Set(resume?.skills.map(normal).filter(s => s.length >= 2) || [])].filter(skill => text.includes(skill))
  if (skills.length) { score += Math.min(12, skills.length * 4); reasons.push(`Згадано твої навички: ${skills.slice(0, 3).join(', ')}`) }
  if (resume?.city && normal(item.city) === normal(resume.city)) { score += 5; reasons.push('У твоєму місті') }
  const formatText = normal(resume?.format || '')
  const formatMatches = (item.format === 'remote' && /remote|дистанц|онлайн/.test(formatText)) || (item.format === 'hybrid' && /hybrid|гібрид/.test(formatText)) || (item.format === 'office' && /office|офіс|на місці/.test(formatText))
  if (formatMatches) { score += 6; reasons.push('Підходить за форматом') }
  const week = compareWeek(item.schedule, context.weeklyLessons)
  if (week?.clear) { score += 8; reasons.push(week.label) }
  else if (week) { score -= 18; reasons.push(`Увага: ${week.label}`) }
  const age = Math.max(0, now - Date.parse(item.createdAt)) / 86400000
  if (Number.isFinite(age) && age < 7) { score += 4 * (1 - age / 7); reasons.push('Нова пропозиція') }
  return { score, reasons: reasons.length ? reasons : ['Актуальна пропозиція з обраної категорії'], scheduleKnown: !!week }
}

/** Paid bumps are a small, explicit advantage; they never erase fit or filters. */
export function rankBusinessOpportunities(items: Opportunity[], context: RecommendationContext, activeBumps: ReadonlyMap<string, number> = new Map()) {
  const remaining = items.map(item => {
    const match = businessRecommendation(item, context)
    const bump = activeBumps.get(item.id)
    const bonus = bump !== undefined && bump <= context.now && context.now - bump < 86400000 ? 6 : 0
    return { item, ...match, paidBonus: bonus }
  })
  const result: typeof remaining = [], counts = new Map<string, number>()
  while (remaining.length) {
    remaining.sort((a, b) => {
      const score = (x: typeof a) => x.score + x.paidBonus - (result.length < 8 ? (counts.get(x.item.companyId) || 0) * 12 : 0)
      return score(b) - score(a) || b.item.createdAt.localeCompare(a.item.createdAt) || a.item.id.localeCompare(b.item.id)
    })
    const next = remaining.shift()!
    result.push(next); counts.set(next.item.companyId, (counts.get(next.item.companyId) || 0) + 1)
  }
  return result
}
