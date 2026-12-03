import type { WorkspaceSnapshot } from '../opportunities/types'
import type { OrganizerState } from './organizers'
import { expireTutorHolds, tutorUrgentShortlist, type TutoringState } from './tutoring'
import { promotionEnd, campaignStatus, type PromotionStore, type PromotionTarget } from './promotions'
import type { PackageStore } from './customOffers'

export type BusinessNotificationRole = 'company' | 'school' | 'tutor' | 'organizer' | 'student' | 'admin'
export type BusinessNotificationCategory = 'applications' | 'messages' | 'bookings' | 'urgent' | 'moderation' | 'promotion' | 'billing' | 'access'
export interface BusinessNotificationAudience {
  id: string
  role: BusinessNotificationRole
  /** Explicit identity mapping for the separate local preview repositories only. */
  sourceActorIds?: { opportunities?: string; tutoring?: string; organizers?: string; billing?: string }
  billingOwnerIds?: string[]
}
export interface BusinessNotificationSources {
  opportunities?: WorkspaceSnapshot
  tutoring?: TutoringState
  organizers?: OrganizerState
  promotions?: PromotionStore
  promotionTargets?: PromotionTarget[]
  plans?: PackageStore
}
export interface BusinessNotificationTarget {
  module: 'opportunities' | 'tutoring' | 'organizers' | 'promotions' | 'plans'
  view: string
  entityId?: string
  parentId?: string
}
export interface BusinessNotification {
  id: string
  revision: string
  category: BusinessNotificationCategory
  title: string
  body: string
  occurredAt: string | null
  timeLabel: string
  needsAction: boolean
  critical: boolean
  target: BusinessNotificationTarget
}
export interface BusinessNotificationState {
  version: 1
  read: Record<string, string>
  disabledCategories: BusinessNotificationCategory[]
}
export const BUSINESS_NOTIFICATION_CHANGED = 'xelay-business-notifications-changed'
export const BUSINESS_NOTIFICATION_SOURCE_CHANGED = 'xelay-business-notifications-source-change'
export const NOTIFICATION_CATEGORIES: Record<BusinessNotificationCategory, string> = {
  applications: 'Заявки', messages: 'Повідомлення', bookings: 'Записи на заняття', urgent: 'Термінові заняття',
  moderation: 'Перевірка', promotion: 'Просування', billing: 'Пакети й оплати', access: 'Доступ',
}
const emptyState = (): BusinessNotificationState => ({ version: 1, read: {}, disabledCategories: [] })
const date = (value?: string | null): string | null => value && Number.isFinite(Date.parse(value)) ? value : null
const excerpt = (value?: string) => (value || '').trim().slice(0, 220)
const sourceId = (a: BusinessNotificationAudience, key: keyof NonNullable<BusinessNotificationAudience['sourceActorIds']>) => a.sourceActorIds?.[key] || a.id
export const businessNotificationIdentity = (a: BusinessNotificationAudience) => JSON.stringify([a.role, a.id, a.sourceActorIds?.opportunities || a.id, a.sourceActorIds?.tutoring || a.id, a.sourceActorIds?.organizers || a.id, [...(a.billingOwnerIds || [])].sort(), a.sourceActorIds?.billing || a.id])

/** Projection of real local records. Never writes a business command or creates a made-up event time. */
export function collectBusinessNotifications(audience: BusinessNotificationAudience, sources: BusinessNotificationSources, now = Date.now()): BusinessNotification[] {
  const result = new Map<string, BusinessNotification>()
  const add = (item: BusinessNotification) => { result.set(item.id, item) }
  const target = (module: BusinessNotificationTarget['module'], view: string, entityId?: string, parentId?: string) => ({ module, view, entityId, parentId })
  const promotionOwners = new Set<string>()
  const admin = audience.role === 'admin'
  const opp = sources.opportunities, oppId = sourceId(audience, 'opportunities')
  const expectedOppRole = ['company', 'school', 'student', 'admin'].includes(audience.role) ? audience.role : null
  if (opp && expectedOppRole && (opp.actor.id !== oppId || opp.actor.role !== expectedOppRole)) throw new Error('Сповіщення отримали дані іншого акаунта. Оновіть локальний перегляд.')
  if (opp && expectedOppRole) {
    const memberships = opp.members.filter(m => m.userId === oppId && m.status === 'accepted')
    const businessRole = audience.role === 'company' || audience.role === 'school'
    const ownCompanies = new Set(opp.companies.filter(c => businessRole && (c.ownerId === oppId || memberships.some(m => m.companyId === c.id))).map(c => c.id))
    const recruitingCompanies = new Set(opp.companies.filter(c => c.ownerId === oppId || memberships.some(m => m.companyId === c.id && m.role !== 'editor')).map(c => c.id))
    if (audience.role === 'company' || audience.role === 'school') for (const id of ownCompanies) promotionOwners.add(id)
    for (const app of opp.applications) {
      const ownStudent = audience.role === 'student' && app.studentId === oppId
      const ownBusiness = (audience.role === 'company' || audience.role === 'school') && recruitingCompanies.has(app.companyId)
      if (!ownStudent && !ownBusiness) continue
      const title = opp.opportunities.find(o => o.id === app.opportunityId)?.title || 'Пропозиція'
      if (ownBusiness && app.status === 'sent') add({ id: 'opportunity:application:' + app.id, revision: app.createdAt, category: 'applications', title: 'Нова заявка', body: app.studentName + ' · ' + title, occurredAt: date(app.createdAt), timeLabel: 'Подано', needsAction: true, critical: false, target: target('opportunities', 'applications', app.id) })
      if (ownStudent && app.status !== 'sent') {
        const labels = { reviewing: 'Заявку розглядають', invited: 'Є запрошення', completed: 'Розгляд завершено', withdrawn: 'Заявку відкликано' }
        add({ id: 'opportunity:status:' + app.id, revision: app.status, category: 'applications', title: labels[app.status], body: title, occurredAt: null, timeLabel: 'Поточний стан', needsAction: app.status === 'invited', critical: false, target: target('opportunities', 'applications', app.id) })
      }
      const incoming = app.messages.filter(m => m.authorId !== oppId).sort((x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id)).slice(-1)[0]
      const last = [...app.messages].sort((x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id)).slice(-1)[0]
      if (incoming) add({ id: 'opportunity:message:' + app.id, revision: incoming.id, category: 'messages', title: incoming.authorName + ' · ' + title, body: excerpt(incoming.body), occurredAt: date(incoming.createdAt), timeLabel: 'Отримано', needsAction: last?.authorId !== oppId && app.status !== 'withdrawn' && app.status !== 'completed', critical: false, target: target('opportunities', 'messages', app.id) })
    }
    for (const company of opp.companies) {
      if (admin && company.status === 'pending') add({ id: 'opportunity:review-company:' + company.id, revision: String(company.revision), category: 'moderation', title: 'Організація очікує перевірки', body: company.name, occurredAt: null, timeLabel: 'Поточний стан', needsAction: true, critical: false, target: target('opportunities', 'moderation', company.id) })
      if (!admin && ownCompanies.has(company.id) && ['approved', 'changes', 'rejected', 'paused'].includes(company.status)) add({ id: 'opportunity:company-result:' + company.id, revision: company.status + ':' + company.revision, category: 'moderation', title: company.status === 'approved' ? 'Організацію схвалено' : 'Перевірте стан організації', body: company.name + (company.reviewNote ? ' · ' + excerpt(company.reviewNote) : ''), occurredAt: null, timeLabel: 'Поточний стан', needsAction: company.status !== 'approved', critical: ['rejected', 'paused'].includes(company.status), target: target('opportunities', 'profile', company.id) })
    }
    for (const offer of opp.opportunities) {
      const queued = admin && offer.status === 'pending'
      const reviewed = !admin && ownCompanies.has(offer.companyId) && ['approved', 'changes', 'rejected', 'paused'].includes(offer.status)
      if (!queued && !reviewed) continue
      const ownerPaused = offer.status === 'paused' && offer.publisherPaused === true
      add({ id: 'opportunity:review-offer:' + offer.id, revision: offer.status + ':' + offer.revision, category: 'moderation', title: queued ? 'Публікація очікує перевірки' : offer.status === 'approved' ? 'Публікацію схвалено' : ownerPaused ? 'Прийом призупинено' : 'Потрібна увага до публікації', body: offer.title + (offer.reviewNote ? ' · ' + excerpt(offer.reviewNote) : ''), occurredAt: null, timeLabel: 'Поточний стан', needsAction: !ownerPaused && (queued || offer.status !== 'approved'), critical: !ownerPaused && ['rejected', 'paused'].includes(offer.status), target: target('opportunities', queued ? 'moderation' : 'offers', offer.id, offer.companyId) })
    }
    for (const membership of opp.members.filter(m => m.userId === oppId && ['pending', 'revoked'].includes(m.status))) add({ id: 'opportunity:access:' + membership.id, revision: membership.status, category: 'access', title: membership.status === 'pending' ? 'Запрошення до команди' : 'Доступ до команди відкликано', body: opp.companies.find(c => c.id === membership.companyId)?.name || 'Організація', occurredAt: null, timeLabel: 'Поточний стан', needsAction: membership.status === 'pending', critical: true, target: target('opportunities', 'membership', membership.id, membership.companyId) })
    if (admin) for (const report of opp.reports.filter(r => r.status === 'open')) add({ id: 'opportunity:report:' + report.id, revision: report.status, category: 'moderation', title: 'Нова скарга на публікацію', body: excerpt(report.reason), occurredAt: date(report.createdAt), timeLabel: 'Подано', needsAction: true, critical: true, target: target('opportunities', 'moderation', report.id, report.opportunityId) })
  }
  const org = sources.organizers, orgId = sourceId(audience, 'organizers')
  if (org && ['organizer', 'student', 'admin'].includes(audience.role)) {
    const ownIds = new Set(org.profiles.filter(p => audience.role === 'organizer' && p.ownerId === orgId).map(p => p.id))
    if (ownIds.size) promotionOwners.add(orgId)
    for (const registration of org.registrations) {
      const ownOwner = audience.role === 'organizer' && ownIds.has(registration.organizerId)
      const ownStudent = audience.role === 'student' && registration.studentId === orgId
      if (!ownOwner && !ownStudent) continue
      const eventTitle = org.events.find(e => e.id === registration.eventId)?.title || 'Подія'
      if (ownOwner && registration.status === 'requested') add({ id: 'organizer:registration:' + registration.id, revision: registration.createdAt, category: 'applications', title: 'Нова заявка на подію', body: registration.studentName + ' · ' + eventTitle, occurredAt: date(registration.createdAt), timeLabel: 'Подано', needsAction: true, critical: false, target: target('organizers', 'registrations', registration.id) })
      if (ownStudent && registration.status !== 'requested') add({ id: 'organizer:status:' + registration.id, revision: registration.status, category: 'applications', title: registration.status === 'accepted' ? 'Участь підтверджено' : 'Заявку на подію скасовано', body: eventTitle, occurredAt: null, timeLabel: 'Поточний стан', needsAction: false, critical: registration.status === 'cancelled', target: target('organizers', 'registrations', registration.id) })
      const messages = [...registration.messages].sort((x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id)), incoming = messages.filter(m => m.authorId !== orgId).slice(-1)[0]
      if (incoming) add({ id: 'organizer:message:' + registration.id, revision: incoming.id, category: 'messages', title: incoming.authorName + ' · ' + eventTitle, body: excerpt(incoming.body), occurredAt: date(incoming.createdAt), timeLabel: 'Отримано', needsAction: registration.status !== 'cancelled' && messages.slice(-1)[0]?.authorId !== orgId, critical: false, target: target('organizers', 'messages', registration.id) })
    }
    for (const profile of org.profiles) {
      if (!(admin && profile.status === 'pending') && !(ownIds.has(profile.id) && ['approved', 'rejected'].includes(profile.status))) continue
      add({ id: 'organizer:profile:' + profile.id, revision: profile.status + ':' + profile.revision, category: 'moderation', title: admin ? 'Організатор очікує перевірки' : profile.status === 'approved' ? 'Профіль організатора схвалено' : 'Профіль потребує змін', body: profile.name + (profile.reviewNote ? ' · ' + excerpt(profile.reviewNote) : ''), occurredAt: null, timeLabel: 'Поточний стан', needsAction: admin || profile.status === 'rejected', critical: profile.status === 'rejected', target: target('organizers', admin ? 'moderation' : 'profile', profile.id) })
    }
    for (const event of org.events) {
      if (!(admin && event.status === 'pending') && !(ownIds.has(event.organizerId) && ['approved', 'rejected'].includes(event.status))) continue
      add({ id: 'organizer:event-review:' + event.id, revision: event.status + ':' + event.revision, category: 'moderation', title: admin ? 'Подія очікує перевірки' : event.status === 'approved' ? 'Подію можна опублікувати' : 'Подія потребує змін', body: event.title + (event.reviewNote ? ' · ' + excerpt(event.reviewNote) : ''), occurredAt: null, timeLabel: 'Поточний стан', needsAction: true, critical: event.status === 'rejected', target: target('organizers', admin ? 'moderation' : 'events', event.id, event.organizerId) })
    }
  }
  const tutoring = sources.tutoring && expireTutorHolds(sources.tutoring, now), tutorId = sourceId(audience, 'tutoring')
  if (tutoring && ['tutor', 'student', 'admin'].includes(audience.role)) {
    const ownTutorIds = new Set(tutoring.profiles.filter(p => audience.role === 'tutor' && p.ownerId === tutorId).map(p => p.id))
    if (ownTutorIds.size) promotionOwners.add(tutorId)
    const labels = { requested: 'Новий запит на заняття', awaiting_payment: 'Заняття очікує оплати', paid: 'Запис на заняття підтверджено', completion_requested: 'Підтвердіть проведення заняття', completed: 'Заняття завершено', cancelled: 'Заняття скасовано', disputed: 'Заняття на розгляді', expired: 'Строк очікування минув' }
    for (const booking of tutoring.bookings) {
      const ownTutor = audience.role === 'tutor' && ownTutorIds.has(booking.tutorId), ownStudent = audience.role === 'student' && booking.studentId === tutorId
      if (!(ownTutor || ownStudent || admin && booking.status === 'disputed')) continue
      const audit = tutoring.audit.filter(a => a.entityId === booking.id && a.action.startsWith('booking.') && a.action !== 'booking.message' && a.action !== 'booking.review').sort((a,b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).slice(-1)[0]
      const bookingTime = booking.status === 'expired' ? null : date(audit?.at) || (booking.status === 'requested' ? date(booking.createdAt) : null)
      add({ id: 'tutor:booking:' + booking.id, revision: booking.status + ':' + (audit?.id || ''), category: 'bookings', title: labels[booking.status], body: (booking.offerTitle || booking.subject) + ' · ' + booking.tutorName, occurredAt: bookingTime, timeLabel: bookingTime ? 'Оновлено' : 'Поточний стан', needsAction: ownTutor && booking.status === 'requested' || ownStudent && ['awaiting_payment', 'completion_requested'].includes(booking.status) || admin && booking.status === 'disputed', critical: ['awaiting_payment', 'paid', 'completion_requested', 'cancelled', 'disputed', 'expired'].includes(booking.status), target: target('tutoring', admin ? 'moderation' : 'bookings', booking.id) })
      if (admin) continue
      const messages = (tutoring.messages || []).filter(m => m.bookingId === booking.id).sort((x,y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id)), incoming = messages.filter(m => m.authorId !== tutorId).slice(-1)[0]
      if (incoming) add({ id: 'tutor:message:' + booking.id, revision: incoming.id, category: 'messages', title: 'Повідомлення про заняття', body: (booking.offerTitle || booking.subject) + ' · ' + excerpt(incoming.body), occurredAt: date(incoming.createdAt), timeLabel: 'Отримано', needsAction: !['cancelled', 'expired'].includes(booking.status) && messages.slice(-1)[0]?.authorId !== tutorId, critical: false, target: target('tutoring', 'messages', booking.id) })
    }
    for (const profile of tutoring.profiles) {
      if (!(admin && profile.review === 'pending') && !(ownTutorIds.has(profile.id) && ['approved', 'changes'].includes(profile.review))) continue
      const audit = tutoring.audit.filter(a => a.entityId === profile.id && a.action === 'profile.review').sort((a,b) => a.at.localeCompare(b.at)).slice(-1)[0]
      add({ id: 'tutor:profile:' + profile.id, revision: profile.review + ':' + profile.revision, category: 'moderation', title: admin ? 'Репетитор очікує перевірки' : profile.review === 'approved' ? 'Профіль репетитора схвалено' : 'Профіль репетитора потребує змін', body: profile.name + (profile.reviewNote ? ' · ' + excerpt(profile.reviewNote) : ''), occurredAt: date(audit?.at), timeLabel: audit ? 'Оновлено' : 'Поточний стан', needsAction: admin || profile.review === 'changes', critical: profile.review === 'changes', target: target('tutoring', admin ? 'moderation' : 'profile', profile.id) })
    }
    for (const request of (tutoring.urgentRequests || []).slice(-200)) {
      if (audience.role === 'tutor' && request.status === 'open' && Date.parse(request.startsAt) > now && tutorUrgentShortlist(tutoring, request, now).some(row => ownTutorIds.has(row.profile.id)) && !(tutoring.urgentReplies || []).some(reply => reply.requestId === request.id && ownTutorIds.has(reply.tutorId) && reply.status === 'pending')) add({ id: 'tutor:urgent:' + request.id, revision: request.createdAt, category: 'urgent', title: 'Термінове заняття з вашого предмета', body: request.subject + ' · ' + excerpt(request.topic) + ' · до ' + request.budget + ' грн', occurredAt: date(request.createdAt), timeLabel: 'Подано', needsAction: true, critical: false, target: target('tutoring', 'urgent', request.id) })
      if (audience.role !== 'student' || request.studentId !== tutorId) continue
      for (const reply of (tutoring.urgentReplies || []).filter(r => r.requestId === request.id && ['pending', 'accepted', 'withdrawn'].includes(r.status))) {
        const actionable = reply.status === 'pending' && request.status === 'open' && Date.parse(request.startsAt) > now
        if (reply.status === 'pending' && !actionable) continue
        add({ id: 'tutor:urgent-reply:' + reply.id, revision: reply.status, category: 'urgent', title: reply.status === 'pending' ? 'Репетитор відповів на ваш запит' : reply.status === 'accepted' ? 'Відповідь репетитора прийнято' : 'Репетитор відкликав відповідь', body: request.subject + ' · ' + reply.price + ' грн · ' + excerpt(reply.message), occurredAt: reply.status === 'pending' ? date(reply.createdAt) : null, timeLabel: reply.status === 'pending' ? 'Отримано' : 'Поточний стан', needsAction: actionable, critical: reply.status === 'withdrawn', target: target('tutoring', 'urgent', request.id) })
      }
    }
  }
  if (sources.promotions && ['company', 'school', 'tutor', 'organizer'].includes(audience.role)) for (const campaign of sources.promotions.campaigns.filter(c => promotionOwners.has(c.ownerId))) {
    const currentTarget = sources.promotionTargets?.find(t => t.id === campaign.target.id && t.ownerId === campaign.ownerId)
    const status = sources.promotionTargets ? campaignStatus(campaign, currentTarget, now) : campaign.status === 'active' && promotionEnd(campaign.endsAt) <= now ? 'expired' : campaign.status
    const ending = status === 'active' && promotionEnd(campaign.endsAt) > now && promotionEnd(campaign.endsAt) - now <= 86400000
    if (!ending && !['blocked', 'expired'].includes(status)) continue
    add({ id: 'promotion:campaign:' + campaign.id, revision: (ending ? 'ending' : status) + ':' + campaign.revision + ':' + campaign.endsAt, category: 'promotion', title: ending ? 'Просування скоро завершиться' : status === 'blocked' ? 'Просування зупинено' : 'Просування завершилося', body: campaign.target.title, occurredAt: ending || status === 'expired' ? date(campaign.endsAt) : null, timeLabel: ending ? 'Завершиться' : status === 'expired' ? 'Завершилося' : 'Поточний стан', needsAction: status === 'blocked', critical: status === 'blocked', target: target('promotions', 'campaigns', campaign.id, campaign.target.id) })
  }
  if (sources.plans && audience.role !== 'student') {
    const billingOwners = new Set([sourceId(audience, 'billing'), ...(audience.billingOwnerIds || [])])
    for (const request of sources.plans.requests.filter(r => admin || billingOwners.has(r.ownerId))) {
      const packages = sources.plans.packages.filter(p => p.requestId === request.id && p.ownerId === request.ownerId)
      if (admin && !packages.some(p => p.status === 'sent' || p.status === 'accepted')) add({ id: 'plans:request:' + request.id, revision: request.createdAt, category: 'billing', title: 'Запит на індивідуальні умови', body: excerpt(request.message), occurredAt: date(request.createdAt), timeLabel: 'Подано', needsAction: true, critical: false, target: target('plans', 'requests', request.id) })
      for (const pkg of packages) {
        if (pkg.status === 'draft' || !admin && !billingOwners.has(pkg.ownerId)) continue
        const expired = pkg.status === 'sent' && Date.parse(pkg.terms.expiresAt) <= now
        const needsAction = !admin && pkg.status === 'sent' && !expired
        const title = expired ? 'Строк пропозиції минув' : pkg.status === 'sent' ? 'Є індивідуальна пропозиція' : pkg.status === 'accepted' ? 'Умови прийнято, оплата ще очікується' : 'Пропозицію відхилено'
        add({ id: 'plans:quote:' + pkg.id, revision: pkg.status + ':' + pkg.revision + ':' + (expired ? 'expired' : 'current'), category: 'billing', title, body: pkg.terms.title, occurredAt: expired ? date(pkg.terms.expiresAt) : pkg.status === 'accepted' ? date(pkg.acceptedAt) : null, timeLabel: expired ? 'Строк минув' : pkg.status === 'accepted' ? 'Прийнято' : 'Поточний стан', needsAction, critical: pkg.status === 'accepted', target: target('plans', 'quotes', pkg.id, request.id) })
      }
    }
    if (!admin) for (const order of sources.plans.orders.filter(o => billingOwners.has(o.ownerId))) add({ id: 'plans:order:' + order.id, revision: order.status + ':' + order.createdAt, category: 'billing', title: 'Пакет очікує оплати', body: order.terms?.title || 'Вибраний тариф. Це локальний запис без списання коштів.', occurredAt: date(order.createdAt), timeLabel: 'Створено', needsAction: true, critical: true, target: target('plans', 'orders', order.id, order.packageId || undefined) })
  }
  return [...result.values()].sort((a,b) => Number(b.critical) - Number(a.critical) || Number(b.needsAction) - Number(a.needsAction) || (Date.parse(b.occurredAt || '') || 0) - (Date.parse(a.occurredAt || '') || 0) || a.id.localeCompare(b.id)).slice(0, 300)
}
export function notificationIsRead(notification: BusinessNotification, state: BusinessNotificationState) { return state.read[notification.id] === notification.revision }
export function notificationEnabled(notification: BusinessNotification, state: BusinessNotificationState) { return notification.critical || !state.disabledCategories.includes(notification.category) }
export function filterBusinessNotifications(items: BusinessNotification[], state: BusinessNotificationState, filter: 'all' | 'unread' | 'action' | 'messages' = 'all', category: BusinessNotificationCategory | 'all' = 'all') {
  return items.filter(item => notificationEnabled(item, state) && (category === 'all' || item.category === category) && (filter !== 'unread' || !notificationIsRead(item, state)) && (filter !== 'action' || item.needsAction) && (filter !== 'messages' || item.category === 'messages'))
}
export function createBusinessNotificationStore(audience: BusinessNotificationAudience, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  const storageKey = 'xelay-business-notifications-v1:' + encodeURIComponent(businessNotificationIdentity(audience))
  function load(): BusinessNotificationState {
    const raw = storage.getItem(storageKey)
    if (!raw) return emptyState()
    let value: BusinessNotificationState
    try { value = JSON.parse(raw) } catch { throw new Error('Не вдалося прочитати позначки сповіщень. Дані не перезаписано.') }
    if (value?.version !== 1 || !value.read || typeof value.read !== 'object' || Array.isArray(value.read) || !Array.isArray(value.disabledCategories)) throw new Error('Формат позначок сповіщень не підтримується.')
    return { version: 1, read: Object.fromEntries(Object.entries(value.read).filter(([key, revision]) => key.length < 300 && typeof revision === 'string' && revision.length < 500).slice(-2000)), disabledCategories: value.disabledCategories.filter(key => key in NOTIFICATION_CATEGORIES) }
  }
  function save(state: BusinessNotificationState) {
    try { storage.setItem(storageKey, JSON.stringify(state)) } catch { throw new Error('Не вдалося зберегти позначку в браузері. Спробуйте ще раз.') }
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(BUSINESS_NOTIFICATION_CHANGED))
    return state
  }
  return {
    storageKey, load,
    markRead(items: BusinessNotification[], read = true) {
      const state = load()
      for (const item of items) { if (read) state.read[item.id] = item.revision; else delete state.read[item.id] }
      state.read = Object.fromEntries(Object.entries(state.read).slice(-2000))
      return save(state)
    },
    setCategory(category: BusinessNotificationCategory, enabled: boolean) {
      if (!(category in NOTIFICATION_CATEGORIES)) throw new Error('Невідома категорія сповіщень.')
      const state = load(); state.disabledCategories = enabled ? state.disabledCategories.filter(c => c !== category) : [...new Set([...state.disabledCategories, category])]
      return save(state)
    },
  }
}
