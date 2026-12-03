/** Local-preview observations. Production collection must authenticate viewers on the server. */
export type ListingEventKind = 'impression' | 'open'
export interface ListingMetricEvent {
  targetId: string; ownerId: string; visitorId: string; kind: ListingEventKind; at: string; day: string
}
export interface ListingMetricInput {
  targetId: string; ownerId: string; visitorId: string; ownerIds?: readonly string[];
  type: ListingEventKind; visibleMs?: number; visibleRatio?: number; eligible: boolean; now?: number
}
export const LISTING_METRICS_KEY = 'xelay-business-listing-metrics-v1'
export const LISTING_METRICS_CHANGED = 'xelay-business-listing-metrics-changed'
const RETENTION = 90 * 86_400_000
type StoragePort = Pick<Storage, 'getItem' | 'setItem'>
function storageOrNull(): StoragePort | null { try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null } }
export function readListingMetrics(storage: StoragePort | null = storageOrNull(), now = Date.now()): ListingMetricEvent[] {
  if (!storage) return []
  try {
    const stored: unknown = JSON.parse(storage.getItem(LISTING_METRICS_KEY) || '[]')
    if (!Array.isArray(stored)) return []
    return stored.filter((item): item is ListingMetricEvent => !!item && typeof item === 'object' &&
      typeof item.targetId === 'string' && typeof item.ownerId === 'string' && typeof item.visitorId === 'string' &&
      ['impression', 'open'].includes(item.kind) && typeof item.day === 'string' && typeof item.at === 'string' &&
      Number.isFinite(Date.parse(item.at)) && Date.parse(item.at) >= now - RETENTION && Date.parse(item.at) <= now)
  } catch { return [] }
}
export function recordLocalListingEvent(input: ListingMetricInput, storage: StoragePort | null = storageOrNull()): boolean {
  const now = input.now ?? Date.now()
  if (!storage || !Number.isFinite(now) || !input.eligible || !input.targetId || !input.ownerId || !input.visitorId ||
    input.ownerId === input.visitorId || input.ownerIds?.includes(input.ownerId) || !['impression', 'open'].includes(input.type)) return false
  if (input.type === 'impression' && (!(input.visibleMs! >= 1000) || !(input.visibleRatio! >= .5 && input.visibleRatio! <= 1))) return false
  const day = new Date(now).toLocaleDateString('en-CA', { timeZone: 'Europe/Kyiv' })
  const events = readListingMetrics(storage, now)
  if (events.some(item => item.ownerId === input.ownerId && item.targetId === input.targetId && item.visitorId === input.visitorId && item.kind === input.type && item.day === day)) return false
  events.push({ targetId: input.targetId, ownerId: input.ownerId, visitorId: input.visitorId, kind: input.type, at: new Date(now).toISOString(), day })
  try { storage.setItem(LISTING_METRICS_KEY, JSON.stringify(events)); if (typeof window !== 'undefined') window.dispatchEvent(new Event(LISTING_METRICS_CHANGED)); return true } catch { return false }
}
export function listingMetricTotals(events: readonly ListingMetricEvent[], ownerId: string, targetId?: string, since = -Infinity) {
  const own = events.filter(event => event.ownerId === ownerId && (!targetId || event.targetId === targetId) && Date.parse(event.at) >= since)
  return { impressions: own.filter(event => event.kind === 'impression').length, opens: own.filter(event => event.kind === 'open').length, visitors: new Set(own.filter(event => event.kind === 'open').map(event => event.visitorId)).size }
}
