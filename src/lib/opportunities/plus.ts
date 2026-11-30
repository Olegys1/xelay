import type { Opportunity } from './types'
export const OPPORTUNITIES_PLUS_PRICE = 99
export const OPPORTUNITIES_PLUS_LIMIT = 1_000_000
export const OPPORTUNITIES_PLUS_REFERENCE = /^xelay_opp_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export type PlusPreferences = { priority: 'classes' | 'remote' | 'pay'; unknownTerms: boolean; wishes: string }
export type PlusRecommendation = { summary: string; choices: { id: string; reason: string; tradeoff: string; questions: string[] }[] }
export type PlusState = { model?: 'real' | 'synthetic'; qaTest?: boolean; active: boolean; endsAt: string | null; remainingMicros: number; price: number; history: { id: string; createdAt: string; result: PlusRecommendation }[]; orders: { reference: string; status: string; createdAt: string }[] }
export function formatPlusRecommendation(value: PlusRecommendation, items: readonly Pick<Opportunity, 'id' | 'title'>[]): PlusRecommendation {
  const uuid = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
  const titles = new Map(items.map(item => [item.id.toLowerCase(), item.title.replace(uuid, '').trim().slice(0, 180)]))
  // Only prose changes; choice IDs still identify the selected offers internally.
  // Old history can outlive a catalogue entry, so never guess a missing title.
  const prose = (text: string) => text.replace(uuid, id => {
    const title = titles.get(id.toLowerCase())
    return title ? `«${title}»` : 'пропозиція'
  })
  return { summary: prose(value.summary), choices: value.choices.map(choice => ({ ...choice, reason: prose(choice.reason), tradeoff: prose(choice.tradeoff), questions: choice.questions.map(prose) })) }
}
export function validatePlusRecommendation(value: unknown, items: Pick<Opportunity, 'id'>[]): PlusRecommendation {
  const v = value as PlusRecommendation
  const text = (s: unknown, n: number): s is string => typeof s === 'string' && s.trim().length > 0 && s.length <= n
  if (!v || !text(v.summary, 1200) || !Array.isArray(v.choices) || v.choices.length > items.length || new Set(v.choices.map(c => c.id)).size !== v.choices.length
    || v.choices.some(c => !items.some(i => i.id === c.id) || !text(c.reason, 900) || !text(c.tradeoff, 900) || !Array.isArray(c.questions) || c.questions.length > 3 || c.questions.some(q => !text(q, 300)))) throw new Error('Не вдалося перевірити відповідь помічника.')
  return { summary: v.summary, choices: v.choices.map(c => ({ id: c.id, reason: c.reason, tradeoff: c.tradeoff, questions: c.questions })) }
}
