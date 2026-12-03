import { BUSINESS_PLANS, type BusinessKind } from './plans'

export interface PackageActor { id: string; admin: boolean }
export interface PackageRequest { id: string; ownerId: string; kind: BusinessKind; message: string; createdAt: string; purpose?: 'workspace' | 'promotion' }
export interface PackageTerms { title: string; amountMinor: number; days: number; activeOffers: number; seats: number; candidateSearch: boolean; commissionBps: number; details: string; expiresAt: string }
export interface CustomPackage {
  id: string; requestId: string; ownerId: string; revision: number; terms: PackageTerms;
  status: 'draft' | 'sent' | 'accepted' | 'declined'; createdAt: string;
  acceptedAt: string | null; acceptedTerms: PackageTerms | null;
}
export interface PackageOrder { id: string; ownerId: string; planId: string | null; packageId: string | null; amountMinor: number; status: 'awaiting_payment'; createdAt: string; terms: PackageTerms | null }
export interface PackageStore { schema: 1; requests: PackageRequest[]; packages: CustomPackage[]; orders: PackageOrder[] }
export interface PackageStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
export const PACKAGE_STORAGE_KEY = 'xelay.business.packages.preview.v1'
const fresh = (): PackageStore => ({ schema: 1, requests: [], packages: [], orders: [] })
const clone = <T,>(item: T): T => JSON.parse(JSON.stringify(item))
export function validatePackageTerms(terms: PackageTerms, now: number) {
  if (!terms.title.trim() || terms.title.length > 120 || terms.details.trim().length < 10 || terms.details.length > 4000) throw new Error('Додайте назву та конкретні умови пакета.')
  if (!Number.isSafeInteger(terms.amountMinor) || terms.amountMinor < 0 || terms.amountMinor > 100000000) throw new Error('Вкажіть коректну суму у гривнях.')
  if (!Number.isInteger(terms.days) || terms.days < 1 || terms.days > 366) throw new Error('Тривалість має бути від 1 до 366 днів.')
  if (!Number.isInteger(terms.activeOffers) || terms.activeOffers < 0 || terms.activeOffers > 10000 || !Number.isInteger(terms.seats) || terms.seats < 1 || terms.seats > 1000) throw new Error('Перевірте кількість публікацій і співробітників.')
  if (!Number.isInteger(terms.commissionBps) || terms.commissionBps < 0 || terms.commissionBps > 10000) throw new Error('Комісія має бути від 0 до 100%.')
  if (!Number.isFinite(Date.parse(terms.expiresAt)) || Date.parse(terms.expiresAt) <= now) throw new Error('Строк прийняття пропозиції вже минув.')
}
export function createLocalPackageRepository(storage: PackageStorage, actor: PackageActor, clock = () => Date.now(), uuid = () => crypto.randomUUID()) {
  function read(): PackageStore {
    const raw = storage.getItem(PACKAGE_STORAGE_KEY)
    if (!raw) return fresh()
    let value: PackageStore
    try { value = JSON.parse(raw) } catch { throw new Error('Не вдалося прочитати збережені пакети. Локальні дані не перезаписано.') }
    if (value?.schema !== 1 || !Array.isArray(value.requests) || !Array.isArray(value.packages) || !Array.isArray(value.orders)) throw new Error('Формат локальних пакетів не підтримується.')
    return value
  }
  const save = (state: PackageStore) => { storage.setItem(PACKAGE_STORAGE_KEY, JSON.stringify(state)); if (typeof window !== 'undefined') window.dispatchEvent(new Event('xelay-business-notifications-source-change')) }
  const now = () => new Date(clock()).toISOString()
  const adminOnly = () => { if (!actor.admin) throw new Error('Ця дія доступна лише адміністратору.') }
  function getPackage(state: PackageStore, id: string, revision: number) {
    const pkg = state.packages.find(item => item.id === id)
    if (!pkg || (!actor.admin && pkg.ownerId !== actor.id)) throw new Error('Пропозиція недоступна.')
    if (pkg.revision !== revision) throw new Error('Умови змінилися. Оновіть сторінку та перегляньте їх ще раз.')
    return pkg
  }
  return {
    load(): PackageStore {
      const state = read()
      return clone(actor.admin ? state : { ...state, requests: state.requests.filter(item => item.ownerId === actor.id), packages: state.packages.filter(item => item.ownerId === actor.id && item.status !== 'draft'), orders: state.orders.filter(item => item.ownerId === actor.id) })
    },
    request(kind: BusinessKind, message: string, purpose: 'workspace' | 'promotion' = 'workspace') {
      if (!['company', 'school', 'organizer', 'tutor'].includes(kind) || message.trim().length < 20 || message.length > 3000) throw new Error('Опишіть вашу потребу, щонайменше 20 символів.')
      if (!['workspace', 'promotion'].includes(purpose)) throw new Error('Оберіть тип запиту.')
      const state = read(), request: PackageRequest = { id: uuid(), ownerId: actor.id, kind, message: message.trim(), createdAt: now(), purpose }
      state.requests.unshift(request); save(state); return clone(request)
    },
    draft(requestId: string, terms: PackageTerms) {
      adminOnly(); validatePackageTerms(terms, clock())
      const state = read(), request = state.requests.find(item => item.id === requestId)
      if (!request) throw new Error('Запит не знайдено.')
      const existing = state.packages.find(item => item.requestId === requestId && item.status === 'draft')
      if (existing) {
        if (JSON.stringify(existing.terms) === JSON.stringify(terms)) return clone(existing)
        throw new Error('Для цього запиту вже є чернетка. Відкрийте її редагування нижче.')
      }
      const pkg: CustomPackage = { id: uuid(), requestId, ownerId: request.ownerId, revision: 1, terms: clone(terms), status: 'draft', createdAt: now(), acceptedAt: null, acceptedTerms: null }
      state.packages.unshift(pkg); save(state); return clone(pkg)
    },
    update(id: string, revision: number, terms: PackageTerms) {
      adminOnly(); validatePackageTerms(terms, clock())
      const state = read(), pkg = getPackage(state, id, revision)
      if (pkg.status !== 'draft') throw new Error('Надіслані умови не можна переписати. Підготуйте нову пропозицію.')
      pkg.terms = clone(terms); pkg.revision++; save(state); return clone(pkg)
    },
    send(id: string, revision: number) {
      adminOnly(); const state = read(), pkg = getPackage(state, id, revision)
      if (pkg.status !== 'draft') throw new Error('Пропозицію вже надіслано.')
      validatePackageTerms(pkg.terms, clock()); pkg.status = 'sent'; pkg.revision++; save(state)
    },
    respond(id: string, revision: number, accepted: boolean) {
      const state = read(), pkg = getPackage(state, id, revision)
      if (actor.admin || pkg.ownerId !== actor.id) throw new Error('Умови має прийняти власник запиту.')
      if (pkg.status !== 'sent') throw new Error('На цю пропозицію вже надано відповідь.')
      if (Date.parse(pkg.terms.expiresAt) <= clock()) throw new Error('Строк прийняття пропозиції вже минув.')
      pkg.status = accepted ? 'accepted' : 'declined'; pkg.revision++
      if (accepted) {
        pkg.acceptedAt = now(); pkg.acceptedTerms = clone(pkg.terms)
        state.orders.unshift({ id: uuid(), ownerId: actor.id, planId: null, packageId: pkg.id, amountMinor: pkg.terms.amountMinor, status: 'awaiting_payment', createdAt: now(), terms: clone(pkg.terms) })
      }
      save(state)
    },
    selectPlan(planId: string) {
      const plan = BUSINESS_PLANS.find(item => item.id === planId)
      if (!plan || !plan.price) throw new Error('Для цього тарифу оплата не потрібна.')
      const state = read(), existing = state.orders.find(item => item.ownerId === actor.id && item.planId === planId && item.status === 'awaiting_payment')
      if (existing) return clone(existing)
      const order: PackageOrder = { id: uuid(), ownerId: actor.id, planId, packageId: null, amountMinor: plan.price * 100, status: 'awaiting_payment', createdAt: now(), terms: null }
      state.orders.unshift(order); save(state); return clone(order)
    },
  }
}
