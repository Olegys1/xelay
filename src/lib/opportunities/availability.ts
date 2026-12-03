import type { Company, Opportunity } from './types'

export type OpportunityAvailabilityAction = 'pause' | 'resume' | 'close'
/** Transition rules shared by local commands and their UI, never authorization. */
export function opportunityAvailabilityIssue(offer: Opportunity, company: Company, action: OpportunityAvailabilityAction, now = Date.now()): string | null {
  if (action === 'pause') return offer.status === 'approved' ? null : 'Призупинити можна лише опубліковану пропозицію.'
  if (action === 'close') return ['approved', 'paused'].includes(offer.status) ? null : 'Завершити можна опубліковану або призупинену пропозицію.'
  if (action !== 'resume') return 'Оберіть дію з публікацією.'
  if (offer.status !== 'paused' || offer.publisherPaused !== true) return 'Цю пропозицію не можна поновити без перевірки. Відкрийте її та перегляньте поточний статус.'
  if (company.status !== 'approved') return 'Поновлення стане доступним після схвалення профілю організації.'
  const today = new Date(now).toLocaleDateString('en-CA', { timeZone: 'Europe/Kyiv' })
  if (offer.deadline && (!/^\d{4}-\d{2}-\d{2}$/.test(offer.deadline) || !Number.isFinite(Date.parse(offer.deadline)) || offer.deadline < today)) return 'Строк прийому заявок минув. Оновіть дату та надішліть зміни на перевірку.'
  return null
}
