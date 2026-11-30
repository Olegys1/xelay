import { createHash } from 'node:crypto'
import { authenticateRequest, billingConfiguration, BillingError, enforceSameOrigin, privateResponse, requestBody, sendError, signedCheckout, reconcileOwnedOrder } from './billing.js'
import { LEGAL_TERMS_VERSION, legalMerchant } from '../src/lib/legal.js'
import { OPPORTUNITIES_PLUS_REFERENCE, type PlusPreferences } from '../src/lib/opportunities/plus.js'
import type { Opportunity, WorkspaceSnapshot } from '../src/lib/opportunities/types.js'
import type { WeeklyLesson } from '../src/lib/opportunities/studentDiscovery.js'
import { callPlusModel, plusModelRequest } from './opportunitiesPlusModel.js'
import { opportunitiesQaConfiguration } from './billing.js'

export async function handleOpportunitiesPlus(req: any, res: any) {
  privateResponse(res)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  try {
    enforceSameOrigin(req)
    if (process.env.OPPORTUNITIES_PLUS_ENABLED !== 'true') throw new BillingError(503, 'Можливості+ готуємо до запуску. Звичайне порівняння вже доступне.')
    const auth = await authenticateRequest(req)
    if (!auth) throw new BillingError(401, 'Увійдіть до акаунта.')
    const body = requestBody(req)
    let config = billingConfiguration(), mode = config.mode
    if (!['live', 'test'].includes(mode) || mode === 'test' && (process.env.BILLING_TEST_ISOLATED !== 'true' || process.env.VERCEL_ENV === 'production')) throw new BillingError(503, 'Сервіс ще не налаштовано.')
    let state = await auth.userClient.rpc('xelay_opportunities_plus_state', { p_mode: mode })
    if (state.error) throw new BillingError(403, 'Потрібні чинний вхід і схвалене резюме.')
    // Only the private, expiring database allowlist can select the test merchant.
    // No request field, profile metadata, cookie or query parameter enables it.
    if (state.data?.qaTest === true && mode === 'live') {
      config = opportunitiesQaConfiguration(config); mode = 'test'
      state = await auth.userClient.rpc('xelay_opportunities_plus_state', { p_mode: mode })
      if (state.error || state.data?.qaTest !== true) throw new BillingError(403, 'Строк службової перевірки завершено.')
    }
    const service = async (action: string, data: Record<string, unknown>) => {
      const result = await auth.service.rpc('xelay_opportunities_plus_service', { p_action: action, p_user_id: auth.user.id, p_data: { ...data, mode } })
      if (result.error) {
        const message = String(result.error.message)
        throw new BillingError(409, message.includes('PLUS_LIMIT') ? 'Залишку ліміту цього оплаченого місяця не вистачає на ще один підбір.' : message.includes('PLUS_BUSY') ? 'Попередній підбір ще триває.' : message.includes('PLUS_REQUIRED') ? 'Потрібна активна підписка Можливості+.' : 'Не вдалося зберегти дію. Оновіть сторінку.')
      }
      return result.data
    }
    if (body.action === 'state') return res.status(200).json(state.data)
    if (body.action === 'reconcile') {
      if (!OPPORTUNITIES_PLUS_REFERENCE.test(String(body.reference))) throw new BillingError(400, 'Оберіть своє замовлення.')
      return res.status(200).json(await reconcileOwnedOrder(auth, body.reference, config))
    }
    if (body.action === 'checkout') {
      if (!legalMerchant.ready || !config.checkoutAvailable || !process.env.OPENAI_API_KEY) throw new BillingError(503, 'Оплата ще недоступна.')
      if (body.termsAccepted !== true || body.termsVersion !== LEGAL_TERMS_VERSION) throw new BillingError(400, 'Підтвердьте умови оплати.')
      const order = await service('order', { termsVersion: LEGAL_TERMS_VERSION })
      return res.status(200).json({ checkout: signedCheckout(order, auth.user, { kind: 'opportunities' }, config) })
    }
    if (body.action !== 'compare' || body.consent !== true) throw new BillingError(400, 'Підтвердьте передачу обраних умов і навичок помічнику.')
    if (!process.env.OPENAI_API_KEY) throw new BillingError(503, 'Помічник тимчасово недоступний.')
    const ids: unknown = body.ids, preferences = body.preferences as PlusPreferences
    if (!Array.isArray(ids) || ids.length < 2 || ids.length > 4 || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id))
      || !/^[a-f0-9-]{36}$/i.test(String(body.requestId)) || !preferences || !['classes', 'remote', 'pay'].includes(preferences.priority) || typeof preferences.unknownTerms !== 'boolean' || typeof preferences.wishes !== 'string' || preferences.wishes.length > 1200) throw new BillingError(400, 'Оберіть від 2 до 4 пропозицій і свої побажання.')
    const workspace = await auth.userClient.rpc('xelay_opportunities_workspace')
    const snapshot = workspace.data as WorkspaceSnapshot
    if (workspace.error || !snapshot || !['student', 'admin'].includes(snapshot.actor.role)) throw new BillingError(403, 'Підбір доступний у студентському кабінеті.')
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date())
    const items = ids.map(id => snapshot.opportunities.find(item => item.id === id && item.status === 'approved' && (!item.deadline || item.deadline >= today))) as Opportunity[]
    if (items.some(item => !item)) throw new BillingError(409, 'Одна з пропозицій уже недоступна. Оновіть порівняння.')
    let lessons: WeeklyLesson[] | undefined
    if (body.lessons != null) {
      if (!Array.isArray(body.lessons) || body.lessons.length > 1500 || body.lessons.some((l: any) => !l || !Number.isInteger(l.day) || l.day < 1 || l.day > 7 || !/^\d{2}:\d{2}$/.test(l.start) || !/^\d{2}:\d{2}$/.test(l.end))) throw new BillingError(400, 'Оновіть розклад і спробуйте ще раз.')
      lessons = body.lessons.map((l: any) => ({ day: l.day, start: l.start, end: l.end, ...(typeof l.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(l.date) ? { date: l.date } : {}), ...(typeof l.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(l.until) ? { until: l.until } : {}) }))
    }
    const request = plusModelRequest(items, { priority: preferences.priority, unknownTerms: preferences.unknownTerms, wishes: preferences.wishes }, lessons, snapshot.resume?.skills || [])
    const fingerprint = createHash('sha256').update(request.json).digest('hex')
    const reservation = await service('reserve', { id: body.requestId, fingerprint, reserve: request.reserve })
    if (reservation.status === 'done') return res.status(200).json({ result: reservation.result })
    if (reservation.status !== 'reserved') throw new BillingError(409, 'Цей запит уже обробляється або завершився. Оновіть історію.')
    let result: Awaited<ReturnType<typeof callPlusModel>>
    try { result = await callPlusModel(request, items, process.env.OPENAI_API_KEY) }
    catch (error) {
      await service('finish', { id: body.requestId, cost: (error as any)?.cost ?? null, result: null })
      throw new BillingError(502, 'Не вдалося отримати відповідь помічника. Ліміт враховує виконаний запит.')
    }
    await service('finish', { id: body.requestId, cost: result.cost, result: result.result })
    return res.status(200).json({ result: result.result })
  } catch (error) { return sendError(res, error) }
}
