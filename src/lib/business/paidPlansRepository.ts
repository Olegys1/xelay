import type { BusinessRpcClient } from './supabaseRepository'
import type { BusinessKind, TargetingLevel } from './plans'

export interface PaidPlanTerms { activeOffers: number; seats: number; candidateSearch: boolean; candidateInvitesPer30Days: number; targetingLevel: TargetingLevel; commissionBps: number }
export interface PaidPlan { id: string; kind: BusinessKind; title: string; amountMinor: number | null; days: number; terms: PaidPlanTerms; purchasable: boolean }
export interface BusinessPlanOrder { id: string; companyId: string | null; planId: string | null; packageId: string | null; amountMinor: number; status: 'pending' | 'paid' | 'cancelled' | 'refund_pending' | 'refunded'; createdAt: string; terms: Record<string, unknown> }
export interface PaidPlansState { catalog: PaidPlan[]; entitlement: PaidPlanTerms & { active: boolean; planId: string | null; paidUntil: string | null }; orders: BusinessPlanOrder[] }
export interface ServerPackageTerms extends PaidPlanTerms { title: string; amountMinor: number; days: number; details: string; expiresAt: string }
export interface ServerPackageRequest { id: string; ownerId: string; companyId: string | null; kind: BusinessKind; message: string; createdAt: string }
export interface ServerPackage { id: string; requestId: string; ownerId: string; revision: number; status: 'draft' | 'sent' | 'accepted' | 'declined'; terms: ServerPackageTerms; acceptedTerms: ServerPackageTerms | null; createdAt: string }
export interface ServerPackages { requests: ServerPackageRequest[]; packages: ServerPackage[] }
const invalid = (): never => { throw new Error('Не вдалося прочитати умови тарифів. Оновіть сторінку.') }
const object = (v: unknown): Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : invalid()
const text = (v: unknown): string => typeof v === 'string' ? v : invalid()
const nullable = (v: unknown): string | null => v == null ? null : text(v)
const integer = (v: unknown): number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : invalid()
const boolean = (v: unknown): boolean => typeof v === 'boolean' ? v : invalid()
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : invalid()
const choice = <T extends string>(v: unknown, values: readonly T[]): T => typeof v === 'string' && values.includes(v as T) ? v as T : invalid()
const terms = (v: unknown): PaidPlanTerms => { const t = object(v); return { activeOffers: integer(t.activeOffers), seats: integer(t.seats), candidateSearch: boolean(t.candidateSearch), candidateInvitesPer30Days: integer(t.candidateInvitesPer30Days ?? 0), targetingLevel: choice(t.targetingLevel ?? 'none', ['none', 'faculty', 'programme', 'advanced'] as const), commissionBps: integer(t.commissionBps ?? 0) } }
const packageTerms = (v: unknown): ServerPackageTerms => { const t = object(v); return { ...terms(t), title: text(t.title), amountMinor: integer(t.amountMinor), days: integer(t.days), details: text(t.details), expiresAt: text(t.expiresAt) } }
export function decodePlanOrder(v: unknown): BusinessPlanOrder { const o = object(v); return { id: text(o.id), companyId: nullable(o.company_id), planId: nullable(o.plan_id), packageId: nullable(o.package_id), amountMinor: integer(o.amount_minor), status: choice(o.status, ['pending', 'paid', 'cancelled', 'refund_pending', 'refunded'] as const), createdAt: text(o.created_at), terms: object(o.terms) } }
export function decodePaidPlans(v: unknown): PaidPlansState {
  const data = object(v), entitlement = object(data.entitlement)
  return { catalog: list(data.catalog).map(value => { const p = object(value); return { id: text(p.id), kind: choice(p.kind, ['company', 'school', 'organizer', 'tutor'] as const), title: text(p.title), amountMinor: p.amount_minor === null ? null : integer(p.amount_minor), days: integer(p.days), terms: terms(p.terms), purchasable: boolean(p.purchasable) } }), entitlement: { ...terms(entitlement), active: boolean(entitlement.active), planId: nullable(entitlement.planId), paidUntil: nullable(entitlement.paidUntil) }, orders: list(data.orders).map(decodePlanOrder) }
}
export function decodeServerPackages(v: unknown): ServerPackages {
  const data = object(v)
  return { requests: list(data.requests).map(value => { const r = object(value); return { id: text(r.id), ownerId: text(r.owner_id), companyId: nullable(r.company_id), kind: choice(r.kind, ['company', 'school', 'organizer', 'tutor'] as const), message: text(r.message), createdAt: text(r.created_at) } }), packages: list(data.packages).map(value => { const p = object(value); return { id: text(p.id), requestId: text(p.request_id), ownerId: text(p.owner_id), revision: integer(p.revision), status: choice(p.status, ['draft', 'sent', 'accepted', 'declined'] as const), terms: packageTerms(p.terms), acceptedTerms: p.accepted_terms === null ? null : packageTerms(p.accepted_terms), createdAt: text(p.created_at) } }) }
}
const errors: Record<string, string> = {
  BUSINESS_PLAN_UNAVAILABLE: 'Ціна цього пакета ще не погоджена. Оплата поки недоступна.', BUSINESS_ACTIVE_PLAN: 'У вас уже діє тариф. Переглянути інші умови можна зараз, оплатити новий пакет можна після завершення поточного.', BUSINESS_ORDER_EXISTS: 'Для цього пакета вже є замовлення. Відкрийте його в історії оплат.', BUSINESS_IDEMPOTENCY_CONFLICT: 'Цей запит уже має інші умови. Оновіть сторінку перед оплатою.',
  BUSINESS_FORBIDDEN: 'Ця дія доступна власнику перевіреного профілю або адміністратору.', BUSINESS_TERMS_REQUIRED: 'Перед створенням замовлення підтвердьте умови.', BUSINESS_NOT_ENABLED: 'Серверний кабінет поки не запущено.', BUSINESS_AUTH_REQUIRED: 'Увійдіть до підтвердженого облікового запису.', BUSINESS_LIMIT: 'Забагато запитів. Спробуйте пізніше.', BUSINESS_STALE: 'Умови змінилися. Оновіть їх перед рішенням.', BUSINESS_IMMUTABLE: 'Надіслані умови вже не можна змінити. Підготуйте нову пропозицію.', BUSINESS_STATE: 'Ця дія більше недоступна. Оновіть дані.', BUSINESS_INVALID_TERMS: 'Перевірте ціну, строк та ліміти пакета.', BUSINESS_INVALID_INPUT: 'Перевірте заповнені поля.', BUSINESS_EXPIRED: 'Строк прийняття пропозиції минув.', BUSINESS_PLAN_AUDIENCE: 'Цей тариф призначений для іншого типу кабінету.',
}
export function createPaidPlansRepository(client: BusinessRpcClient) {
  async function rpc(name: string, args?: Record<string, unknown>) { const result = await client.rpc(name, args); if (result.error) { const code = result.error.message?.match(/BUSINESS_[A-Z_]+/)?.[0]; throw new Error(code && errors[code] || 'Не вдалося виконати дію. Дані не замінено локальним результатом.') } return result.data }
  const packages = async () => decodeServerPackages(await rpc('xelay_business_workspace'))
  async function packageCommand(command: Record<string, unknown>) { await rpc('xelay_business_command', { command }); return packages() }
  return {
    load: async (companyId?: string) => decodePaidPlans(await rpc('xelay_business_plans', { p_company_id: companyId || null })),
    order: async (input: { companyId?: string; planId?: string; packageId?: string; requestKey: string; acceptedTerms: true }) => decodePlanOrder(await rpc('xelay_business_plan_order', { command: { ...input, companyId: input.companyId || null } })),
    packages,
    request: (kind: BusinessKind, message: string, companyId?: string) => packageCommand({ type: 'package.request', kind, message, companyId: companyId || null }),
    draft: (requestId: string, value: ServerPackageTerms) => packageCommand({ type: 'package.draft', requestId, terms: value }),
    update: (id: string, expectedRevision: number, value: ServerPackageTerms) => packageCommand({ type: 'package.update', id, expectedRevision, terms: value }),
    send: (id: string, expectedRevision: number) => packageCommand({ type: 'package.send', id, expectedRevision }),
    respond: (id: string, expectedRevision: number, accepted: boolean) => packageCommand({ type: 'package.respond', id, expectedRevision, accepted }),
  }
}
