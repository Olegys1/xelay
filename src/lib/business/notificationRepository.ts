import { NOTIFICATION_CATEGORIES, type BusinessNotification, type BusinessNotificationCategory } from './notifications'
import type { BusinessRpcClient } from './supabaseRepository'

export interface BusinessNotificationQuery {
  filter?: 'all' | 'unread' | 'action' | 'messages'
  category?: BusinessNotificationCategory | 'all'
  cursor?: string | null
  limit?: number
}
export interface BusinessNotificationPage {
  items: (BusinessNotification & { read: boolean })[]
  unreadCount: number
  nextCursor: string | null
  preferences: { disabledCategories: BusinessNotificationCategory[] }
}
export interface BusinessNotificationRepository {
  mode: 'server'
  list(query?: BusinessNotificationQuery): Promise<BusinessNotificationPage>
  markRead(items: Pick<BusinessNotification, 'id' | 'revision'>[], read: boolean): Promise<void>
  setPreferences(disabledCategories: BusinessNotificationCategory[]): Promise<void>
}
const invalid = (): never => { throw new Error('Сервер повернув неповні сповіщення. Оновіть сторінку.') }
const object = (v: unknown): Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : invalid()
const str = (v: unknown): string => typeof v === 'string' ? v : invalid()
const bool = (v: unknown): boolean => typeof v === 'boolean' ? v : invalid()
const category = (v: unknown): BusinessNotificationCategory => typeof v === 'string' && Object.hasOwnProperty.call(NOTIFICATION_CATEGORIES, v) ? v as BusinessNotificationCategory : invalid()
export function decodeBusinessNotificationPage(value: unknown): BusinessNotificationPage {
  const page = object(value), prefs = object(page.preferences)
  if (!Array.isArray(page.items) || page.items.length > 100 || !Array.isArray(prefs.disabledCategories) || !Number.isSafeInteger(page.unreadCount) || (page.unreadCount as number) < 0) return invalid()
  return {
    items: page.items.map(value => {
      const item = object(value), target = object(item.target), module = str(target.module)
      if (!['opportunities','tutoring','organizers','promotions','plans'].includes(module)) return invalid()
      const occurredAt = item.occurredAt === null ? null : str(item.occurredAt)
      if (occurredAt && !Number.isFinite(Date.parse(occurredAt))) return invalid()
      return { id: str(item.id), revision: str(item.revision), category: category(item.category), title: str(item.title), body: str(item.body), occurredAt,
        timeLabel: str(item.timeLabel), needsAction: bool(item.needsAction), critical: bool(item.critical), read: bool(item.read),
        target: { module: module as BusinessNotification['target']['module'], view: str(target.view), entityId: target.entityId == null ? undefined : str(target.entityId), parentId: target.parentId == null ? undefined : str(target.parentId) },
      }
    }),
    unreadCount: page.unreadCount as number, nextCursor: page.nextCursor === null ? null : str(page.nextCursor),
    preferences: { disabledCategories: prefs.disabledCategories.map(category) },
  }
}
export function createServerBusinessNotificationRepository(client: BusinessRpcClient): BusinessNotificationRepository {
  async function call(name: string, args: Record<string, unknown>) {
    const { data, error } = await client.rpc(name, args)
    if (error) {
      const code = error.message || ''
      if (/AUTH_REQUIRED/.test(code)) throw new Error('Увійдіть у свій обліковий запис.')
      if (/FORBIDDEN/.test(code)) throw new Error('Доступ до цієї події вже недоступний. Оновіть список.')
      if (/RATE_LIMIT/.test(code)) throw new Error('Забагато запитів. Спробуйте за хвилину.')
      if (/STALE/.test(code)) throw new Error('Подія змінилася. Оновіть список.')
      throw new Error('Не вдалося зберегти або завантажити сповіщення. Спробуйте ще раз.')
    }
    return data
  }
  return {
    mode: 'server',
    async list(query = {}) { return decodeBusinessNotificationPage(await call('xelay_business_notifications', { query })) },
    async markRead(items, read) {
      if (items.length > 100) throw new Error('За раз можна позначити до 100 сповіщень.')
      await call('xelay_business_notification_command', { command: { type: 'read', items: items.map(({ id, revision }) => ({ id, revision })), read } })
    },
    async setPreferences(disabledCategories) {
      await call('xelay_business_notification_command', { command: { type: 'preferences', disabledCategories: disabledCategories.filter(c => c !== 'access') } })
    },
  }
}
