export type BusinessKind = 'company' | 'school' | 'organizer' | 'tutor'
export interface BusinessPlan {
  id: string; title: string; kind: BusinessKind; price: number; days: number;
  activeOffers: number; seats: number; candidateSearch: boolean; commissionBps: number; features: string[];
  pricePending?: boolean;
}
export const BUSINESS_KIND_LABELS: Record<BusinessKind, string> = { company: 'Компанія', school: 'Освітня школа', organizer: 'Організатор', tutor: 'Репетитор' }
export const BUSINESS_PLANS: readonly BusinessPlan[] = [
  { id: 'company-start', title: 'Перший набір', kind: 'company', price: 800, days: 30, activeOffers: 1, seats: 1, candidateSearch: false, commissionBps: 0, features: ['1 активна вакансія або стажування', 'Відгуки та переписка', 'Статистика публікації', '1 співробітник'] },
  { id: 'company-team', title: 'Команда', kind: 'company', price: 1450, days: 30, activeOffers: 3, seats: 3, candidateSearch: true, commissionBps: 0, features: ['3 активні вакансії або стажування', 'Пошук відкритих резюме', 'Порівняння результатів публікацій', '3 співробітники'] },
  { id: 'company-scale', title: 'Кілька напрямів', kind: 'company', price: 2350, days: 30, activeOffers: 7, seats: 5, candidateSearch: true, commissionBps: 0, features: ['7 активних вакансій або стажувань', 'Пошук відкритих резюме', 'Порівняння результатів публікацій', '5 співробітників'] },
  { id: 'school-course', title: 'Набір на курс', kind: 'school', price: 550, days: 30, activeOffers: 1, seats: 1, candidateSearch: false, commissionBps: 0, features: ['1 курс із датами набору', 'Заявки та переписка', 'Статистика переглядів', 'Без комісії із зовнішніх продажів'] },
  { id: 'school-team', title: 'Кілька програм', kind: 'school', price: 0, pricePending: true, days: 30, activeOffers: 3, seats: 3, candidateSearch: true, commissionBps: 0, features: ['3 активні набори', 'Аудиторія за освітньою програмою', 'Пошук відкритих резюме та запрошення', '3 співробітники'] },
  { id: 'school-scale', title: 'Освітній простір', kind: 'school', price: 0, pricePending: true, days: 30, activeOffers: 7, seats: 5, candidateSearch: true, commissionBps: 0, features: ['7 активних наборів', 'Курс, рівень навчання та інтереси', 'Пошук відкритих резюме та запрошення', '5 співробітників'] },
  { id: 'organizer-event', title: 'Ваша подія', kind: 'organizer', price: 550, days: 30, activeOffers: 1, seats: 1, candidateSearch: false, commissionBps: 0, features: ['1 подія з вашою афішею', 'Реєстрація або посилання на квитки', 'Статистика переглядів', 'До 30 днів, але не пізніше завершення події'] },
  { id: 'tutor-free', title: 'Викладайте з Xelay', kind: 'tutor', price: 0, days: 0, activeOffers: 0, seats: 1, candidateSearch: false, commissionBps: 1500, features: ['Безкоштовний профіль після перевірки', 'Календар і запити студентів', 'Запис на сьогодні та заздалегідь', '15% лише із проведеного заняття'] },
]
export const plansForKind = (kind: BusinessKind) => BUSINESS_PLANS.filter(plan => plan.kind === kind)
export type TargetingLevel = 'none' | 'faculty' | 'programme' | 'advanced'
export function planCapabilities(plan: BusinessPlan) {
  const level: TargetingLevel = /-scale$/.test(plan.id) ? 'advanced' : /-team$/.test(plan.id) ? 'programme' : ['company','school'].includes(plan.kind) ? 'faculty' : 'none'
  return { targetingLevel: level, candidateInvitesPer30Days: plan.candidateSearch ? (level === 'advanced' ? 100 : 30) : 0 }
}
export const TARGETING_LABELS: Record<TargetingLevel,string> = { none: 'Загальний каталог', faculty: 'Факультет', programme: 'Факультет та освітня програма', advanced: 'Факультет, ОП, курс, рівень навчання та інтереси' }
export function planExpiry(plan: BusinessPlan, startsAt: string, eventEndsAt?: string): string | null {
  const start = Date.parse(startsAt)
  if (!Number.isFinite(start)) throw new Error('Некоректна дата початку.')
  if (plan.days === 0) return null
  let end = start + plan.days * 86400000
  if (plan.kind === 'organizer') {
    const eventEnd = Date.parse(eventEndsAt || '')
    if (!Number.isFinite(eventEnd) || eventEnd <= start) throw new Error('Вкажіть майбутній час завершення події.')
    end = Math.min(end, eventEnd)
  }
  return new Date(end).toISOString()
}
export function canPublishWithPlan(plan: BusinessPlan, activeOffers: number, paidUntil: string | null, now: number): boolean {
  return Number.isInteger(activeOffers) && activeOffers >= 0 && activeOffers < plan.activeOffers && !!paidUntil && Date.parse(paidUntil) > now
}
export function lessonRevenue(priceMinor: number, commissionBps = 1500) {
  if (!Number.isSafeInteger(priceMinor) || priceMinor <= 0 || !Number.isInteger(commissionBps) || commissionBps < 0 || commissionBps > 10000) throw new Error('Некоректна вартість або комісія.')
  const feeMinor = Math.round(priceMinor * commissionBps / 10000)
  return { priceMinor, feeMinor, tutorMinor: priceMinor - feeMinor, commissionBps }
}
