import type { BusinessKind } from './plans'

export type PromotionPlacement = 'bump' | 'top' | 'showcase' | 'highlight'
export type PromotionProduct = PromotionPlacement | 'start' | 'week' | 'month'
export type PromotionStatus = 'draft' | 'awaiting_quote' | 'awaiting_payment' | 'scheduled' | 'active' | 'paused' | 'expired' | 'cancelled' | 'blocked'
export interface PromotionTarget {
  id: string; ownerId: string; kind: BusinessKind; category: string; title: string; byline: string;
  description: string; verified: boolean; published: boolean; closesAt: string | null; createdAt: string;
  recommendationWeight?: number;
}
export interface PromotionCampaign {
  id: string; ownerId: string; target: PromotionTarget; product: PromotionProduct; status: PromotionStatus;
  startsAt: string; endsAt: string | null; estimateMinor: number | null; demoActivatedAt: string | null;
  createdAt: string; updatedAt: string; revision: number; requestId: string;
}
export interface PromotionEvent { campaignId: string; visitorId: string; type: 'impression' | 'click'; day: string; at: string }
export interface PromotionStore { version: 1; campaigns: PromotionCampaign[]; events: PromotionEvent[] }
export const PROMOTION_KEY = 'xelay-business-promotions-preview-v1'
export const PROMOTION_CHANGED = 'xelay-promotion-changed'
export const PROMOTION_PRODUCTS: Record<PromotionProduct, { title: string; days: number; description: string; place: string }> = {
  highlight: { title: 'Виділення картки', days: 0, description: 'Кольоровий фон і помітна рамка до закриття пропозиції. Місце у списку не змінюється. Можна поєднати з ТОП або підняттям.', place: 'Картка у своєму каталозі' },
  bump: { title: 'Підняття', days: 1, description: 'Один раз оновлює позицію серед пропозицій вашої категорії. Нові оголошення поступово з’являтимуться вище.', place: 'Загальний список' },
  top: { title: 'ТОП у категорії', days: 7, description: 'Показує пропозицію у двох рекламних місцях над списком. Якщо пропозицій більше, вони чергуються.', place: 'Над списком своєї категорії' },
  showcase: { title: 'Вітрина Можливостей', days: 7, description: 'Одне помітне рекламне місце на огляді Можливостей. Чергується з іншими відповідними пропозиціями.', place: 'Огляд Можливостей' },
  start: { title: 'Перший крок', days: 3, description: 'Три дні в ТОП своєї категорії та одне підняття в день запуску. Щоб спробувати просування одного оголошення.', place: 'ТОП 3 дні · 1 підняття' },
  week: { title: 'Активний тиждень', days: 7, description: 'Сім днів у ТОП та три підняття: у перший, третій і п’ятий день. Для набору, який уже відкрито.', place: 'ТОП 7 днів · 3 підняття' },
  month: { title: 'Тривалий набір', days: 30, description: 'Тридцять днів у ТОП, дев’ять піднять і перші сім днів на вітрині. Для тривалого набору чи кількох дат занять.', place: 'ТОП 30 днів · 9 піднять · вітрина 7 днів' },
}
export const PROMOTION_PACKAGES: PromotionProduct[] = ['start', 'week', 'month']
const bumpDays: Record<PromotionProduct, number[]> = { highlight: [], bump: [0], top: [], showcase: [], start: [0], week: [0, 2, 4], month: [0, 3, 6, 9, 12, 15, 18, 21, 24] }
export const PROMOTION_PRICES: Record<PromotionProduct, number> = { bump: 1900, highlight: 4900, top: 6900, showcase: 11900, start: 3900, week: 9900, month: 29900 }
export const promotionEnd = (value: string | null) => value === null ? Infinity : Date.parse(value)
export const promotionDuration = (product: PromotionProduct) => product === 'highlight' ? 'До закриття пропозиції' : `${PROMOTION_PRODUCTS[product].days} дн.`
export function promotionSchedule(product: PromotionProduct) {
  return { bumpDays: bumpDays[product], topDays: product === 'top' ? 7 : ['start','week','month'].includes(product) ? PROMOTION_PRODUCTS[product].days : 0, showcaseDays: product === 'showcase' || product === 'month' ? 7 : 0 }
}
export function promotionHasPlacement(c: PromotionCampaign, placement: PromotionPlacement, now: number): boolean {
  const elapsed = (now - Date.parse(c.startsAt)) / 86400000, schedule = promotionSchedule(c.product)
  if (elapsed < 0 || now >= promotionEnd(c.endsAt)) return false
  if (placement === 'highlight') return c.product === 'highlight'
  return placement === 'bump' ? schedule.bumpDays.some(day => elapsed >= day && elapsed < day + 1) : elapsed < schedule[placement === 'top' ? 'topDays' : 'showcaseDays']
}
export function promotionLastBump(c: PromotionCampaign, now: number): number | null {
  if (!promotionHasPlacement(c, 'bump', now)) return null
  return Math.max(...promotionSchedule(c.product).bumpDays.map(day => Date.parse(c.startsAt) + day * 86400000).filter(at => at <= now))
}
function sharesPlacement(a: PromotionProduct, b: PromotionProduct): boolean {
  if (a === 'highlight' || b === 'highlight') return a === b
  const x = promotionSchedule(a), y = promotionSchedule(b)
  return !!((x.bumpDays.length && y.bumpDays.length) || (x.topDays && y.topDays) || (x.showcaseDays && y.showcaseDays))
}
export const PROMOTION_STATUS: Record<PromotionStatus, string> = { draft: 'Чернетка', awaiting_quote: 'Очікує розрахунку', awaiting_payment: 'Очікує оплати', scheduled: 'Заплановано', active: 'Демонстраційний показ', paused: 'Показ призупинено', expired: 'Період завершено', cancelled: 'Скасовано', blocked: 'Пропозиція недоступна' }
const dayMs = 86400000
const fail = (message: string): never => { throw new Error(message) }
export function promotionEstimate(_kind: BusinessKind, product: PromotionProduct): number {
  return PROMOTION_PRICES[product]
}
export function promotionEligibility(target: PromotionTarget, now: number): string | null {
  if (!target.verified) return 'Спочатку підтвердьте профіль.'
  if (!target.published) return 'Спочатку опублікуйте пропозицію.'
  if (target.closesAt && (!Number.isFinite(Date.parse(target.closesAt)) || Date.parse(target.closesAt) <= now)) return 'Прийом заявок уже завершено.'
  return null
}
export function campaignStatus(campaign: PromotionCampaign, target: PromotionTarget | undefined, now: number): PromotionStatus {
  if (campaign.status === 'cancelled') return 'cancelled'
  if (promotionEnd(campaign.endsAt) <= now) return 'expired'
  if (!target || promotionEligibility(target, now)) return 'blocked'
  if (!campaign.demoActivatedAt) return campaign.status
  if (campaign.status === 'paused') return 'paused'
  return Date.parse(campaign.startsAt) > now ? 'scheduled' : 'active'
}
export function createLocalPromotionRepository(storage: Pick<Storage, 'getItem' | 'setItem'>, ownerId: string, clock = Date.now, makeId = () => crypto.randomUUID()) {
  const read = (): PromotionStore => { const raw = storage.getItem(PROMOTION_KEY); if (!raw) return { version: 1, campaigns: [], events: [] }; const s = JSON.parse(raw) as PromotionStore; if (s.version !== 1 || !Array.isArray(s.campaigns) || !Array.isArray(s.events)) return fail('Не вдалося відкрити локальні кампанії.'); return s }
  const write = (s: PromotionStore) => { storage.setItem(PROMOTION_KEY, JSON.stringify(s)); if (typeof window !== 'undefined') window.dispatchEvent(new Event(PROMOTION_CHANGED)) }
  const owned = (s: PromotionStore, id: string) => s.campaigns.find(c => c.id === id && c.ownerId === ownerId) || fail('Кампанію не знайдено.')
  return {
    load() { const s = read(); const campaigns = s.campaigns.filter(c => c.ownerId === ownerId); const ids = new Set(campaigns.map(c => c.id)); return { ...s, campaigns, events: s.events.filter(e => ids.has(e.campaignId)) } },
    create(target: PromotionTarget, product: PromotionProduct, startsAt: string, requestId: string) {
      if (target.ownerId !== ownerId) fail('Це пропозиція іншого кабінету.')
      const error = promotionEligibility(target, clock()); if (error) fail(error)
      if (!(product in PROMOTION_PRODUCTS) || !requestId.trim()) fail('Оберіть спосіб просування.')
      const start = Date.parse(startsAt); if (!Number.isFinite(start) || start < clock() - 60000 || start > clock() + 30 * dayMs) fail('Оберіть початок у найближчі 30 днів.')
      const end = product === 'highlight' ? Infinity : start + PROMOTION_PRODUCTS[product].days * dayMs
      if (product !== 'highlight' && target.closesAt && Date.parse(target.closesAt) < end) fail('Пропозиція завершується раніше за просування. Подовжте прийом заявок або оберіть коротший формат.')
      const s = read(); const replay = s.campaigns.find(c => c.ownerId === ownerId && c.requestId === requestId)
      if (replay) { if (replay.target.id !== target.id || replay.product !== product || replay.startsAt !== new Date(start).toISOString()) fail('Цей запит уже використано з іншими умовами.'); return replay }
      if (s.campaigns.some(c => c.ownerId === ownerId && c.target.id === target.id && sharesPlacement(c.product, product) && !['cancelled','expired'].includes(campaignStatus(c,target,clock())) && Date.parse(c.startsAt) < end && promotionEnd(c.endsAt) > start)) fail('На цей період уже є просування з таким розміщенням. Зупиніть попередню кампанію або оберіть іншу дату.')
      const now = new Date(clock()).toISOString()
      const c: PromotionCampaign = { id: makeId(), ownerId, target: structuredClone(target), product, status: 'draft', startsAt: new Date(start).toISOString(), endsAt: Number.isFinite(end) ? new Date(end).toISOString() : null, estimateMinor: promotionEstimate(target.kind,product), demoActivatedAt: null, createdAt: now, updatedAt: now, revision: 1, requestId }
      s.campaigns.push(c); write(s); return c
    },
    change(id: string, expectedRevision: number, action: 'submit' | 'activate_demo' | 'pause' | 'resume' | 'cancel', currentTarget: PromotionTarget) {
      const s = read(), c = owned(s,id); if (c.revision !== expectedRevision) fail('Кампанія змінилася. Оновіть сторінку.')
      if (currentTarget.id !== c.target.id || currentTarget.ownerId !== ownerId) fail('Пропозиція не відповідає кампанії.')
      const status = campaignStatus(c,currentTarget,clock())
      if (['cancelled','expired'].includes(status)) fail('Ця кампанія вже завершена.')
      if (action === 'cancel') c.status = 'cancelled'
      else {
        const issue = promotionEligibility(currentTarget,clock()); if (issue) fail(issue)
        if (action === 'submit' && status === 'draft') c.status = c.estimateMinor === null ? 'awaiting_quote' : 'awaiting_payment'
        else if (action === 'activate_demo' && ['awaiting_quote','awaiting_payment'].includes(status)) {
          const start=Math.max(Date.parse(c.startsAt),clock()),end=c.product==='highlight'?Infinity:start+PROMOTION_PRODUCTS[c.product].days*dayMs
          if(c.product!=='highlight'&&currentTarget.closesAt&&Date.parse(currentTarget.closesAt)<end)fail('Строк пропозиції вже не покриває повний показ. Подовжте його перед запуском.')
          if (s.campaigns.some(other => other.id !== c.id && other.ownerId === ownerId && other.target.id === currentTarget.id && sharesPlacement(other.product, c.product) && !['cancelled','expired'].includes(campaignStatus(other,currentTarget,clock())) && Date.parse(other.startsAt) < end && promotionEnd(other.endsAt) > start)) fail('Початок змістився і перетинається з наступною кампанією. Узгодьте дати перед запуском.')
          c.startsAt=new Date(start).toISOString();c.endsAt=Number.isFinite(end)?new Date(end).toISOString():null
          c.demoActivatedAt = new Date(clock()).toISOString(); c.status = start>clock() ? 'scheduled' : 'active'
        }
        else if (action === 'pause' && ['active','scheduled'].includes(status)) c.status = 'paused'
        else if (action === 'resume' && status === 'paused') c.status = Date.parse(c.startsAt)>clock() ? 'scheduled' : 'active'
        else fail('Ця дія зараз недоступна.')
      }
      c.updatedAt = new Date(clock()).toISOString(); c.revision++; write(s); return c
    },
  }
}
export function readLocalPromotionStore(storage: Pick<Storage,'getItem'>): PromotionStore {
  try { const s = JSON.parse(storage.getItem(PROMOTION_KEY) || 'null'); return s?.version === 1 && Array.isArray(s.campaigns) && Array.isArray(s.events) ? s : { version: 1, campaigns: [], events: [] } } catch { return { version: 1, campaigns: [], events: [] } }
}
export function closeLocalHighlights(storage: Pick<Storage,'getItem'|'setItem'>, targetIds: string[], now=Date.now()) {
  const store=readLocalPromotionStore(storage)
  let changed=false
  for(const c of store.campaigns) if(c.product==='highlight'&&targetIds.includes(c.target.id)&&c.status!=='cancelled'){
    c.status='cancelled';c.endsAt=new Date(now).toISOString();c.updatedAt=c.endsAt;c.revision++;changed=true
  }
  if(changed){storage.setItem(PROMOTION_KEY,JSON.stringify(store));if(typeof window!=='undefined')window.dispatchEvent(new Event(PROMOTION_CHANGED))}
}
export function selectPromotionSlots(campaigns: PromotionCampaign[], targets: PromotionTarget[], product: PromotionPlacement, category: string | null, now: number, visitorId: string, events: PromotionEvent[] = []): PromotionCampaign[] {
  const day = new Date(now).toLocaleDateString('en-CA',{timeZone:'Europe/Kyiv'})
  const targetMap = new Map(targets.map(t=>[t.id,t]))
  const eligible = campaigns.filter(c=> promotionHasPlacement(c, product, now) && (!category || targetMap.get(c.target.id)?.category === category) && campaignStatus(c,targetMap.get(c.target.id),now) === 'active' && c.ownerId !== visitorId)
  // A deterministic half-hour rotation is reproducible across reloads. Impressions
  // don't reorder the list mid-scroll; each campaign is counted once per day.
  const seed = [...`${visitorId}:${day}`].reduce((sum,ch)=>(sum*31+ch.charCodeAt(0))>>>0,0)
  // One to three rotation tickets from explicit relevance; price never buys a
  // higher score. All eligible campaigns retain a ticket, including new ones.
  const ordered = [...eligible].sort((a,b)=>a.id.localeCompare(b.id)).flatMap(c => Array.from({ length: Math.max(1, Math.min(3, Math.floor(targetMap.get(c.target.id)?.recommendationWeight || 1))) }, () => c)); if (!ordered.length) return []
  const offset = (seed + Math.floor(now/1800000)) % ordered.length
  const rotated = [...ordered.slice(offset),...ordered.slice(0,offset)]
  const result: PromotionCampaign[] = [], owners = new Set<string>(), ids = new Set<string>()
  for (const c of rotated) { if (owners.has(c.ownerId) || ids.has(c.target.id)) continue; result.push(c);owners.add(c.ownerId);ids.add(c.target.id);if(result.length >= (product==='top'?2:1)) break }
  void events
  return result
}
export function rankPromotedTargets(targets: PromotionTarget[], campaigns: PromotionCampaign[], now: number): PromotionTarget[] {
  const score = (t: PromotionTarget) => Math.max(Date.parse(t.createdAt)||0,...campaigns.filter(c=>c.target.id===t.id&&campaignStatus(c,t,now)==='active').map(c=>promotionLastBump(c,now) || 0))
  return [...targets].sort((a,b)=>score(b)-score(a)||a.id.localeCompare(b.id))
}
export function recordLocalPromotionEvent(storage: Pick<Storage,'getItem'|'setItem'>, campaignId: string, visitorId: string, type: 'impression'|'click', targets: PromotionTarget[], now = Date.now()): boolean {
  if (!visitorId) return false
  const s = readLocalPromotionStore(storage), c = s.campaigns.find(x=>x.id===campaignId)
  if (!c || c.ownerId===visitorId || campaignStatus(c,targets.find(t=>t.id===c.target.id),now)!=='active') return false
  const day = new Date(now).toLocaleDateString('en-CA',{timeZone:'Europe/Kyiv'})
  if (s.events.some(e=>e.campaignId===campaignId&&e.visitorId===visitorId&&e.type===type&&e.day===day)) return false
  s.events = s.events.filter(e=>Date.parse(e.at)>now-90*dayMs)
  s.events.push({campaignId,visitorId,type,day,at:new Date(now).toISOString()});storage.setItem(PROMOTION_KEY,JSON.stringify(s))
  if(typeof window!=='undefined')window.dispatchEvent(new Event(PROMOTION_CHANGED));return true
}
export function promotionMetrics(events: PromotionEvent[], campaignId: string) {
  const rows = events.filter(e=>e.campaignId===campaignId), impressions=rows.filter(e=>e.type==='impression').length,clicks=rows.filter(e=>e.type==='click').length
  return {impressions,clicks,clickRate:impressions?Math.round(clicks/impressions*1000)/10:null}
}
