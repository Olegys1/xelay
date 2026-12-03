export type IntegrityPolicy = { level?: 'maximum'; camera?: boolean; snapshots?: boolean; head_pose?: boolean; sensitivity?: 'normal' | 'relaxed'; retention_days?: 7 | 14 | 30; experimental_render?: boolean }
export const MAXIMUM_INTEGRITY: IntegrityPolicy = { level: 'maximum', camera: true, head_pose: false, sensitivity: 'normal', retention_days: 14, experimental_render: false }
export const INTEGRITY_LABELS = {
  camera_ready: 'Камеру підключено', camera_lost: 'Камеру відключено', camera_blocked: 'Зображення камери недоступне',
  person_absent: 'Модель не бачить людину', multiple_people: 'Модель бачить кількох людей', phone_visible: 'Можливий телефон у кадрі', phone_uncertain: 'Непевний сигнал телефону', head_turned: 'Тривалий поворот голови',
  detector_failed: 'Аналіз камери не працює', focus_lost: 'Вікно втратило фокус', tab_hidden: 'Вкладку приховано',
  fullscreen_exit: 'Вихід із повного екрана', copy_attempt: 'Спроба копіювання', offline: 'Зв’язок втрачено', online: 'Зв’язок відновлено', telemetry_gap: 'Перерва в локальному журналі',
} as const
export type IntegrityKind = keyof typeof INTEGRITY_LABELS
export type IntegrityEvent = { id: string; kind: IntegrityKind; at: string; details: { confidence?: number; duration_seconds?: number; observations?: number; model?: string } }
export type IntegrityReport = { attempt_id: string; status: 'none' | 'anomalies' | 'review' | 'confirmed' | 'dismissed'; watermark: string; last_seen: string; expires_at: string; review_version: number; review_note?: string; reviewed_at?: string; appeal?: string; can_review: boolean; can_appeal: boolean; server_completion_reason?: string; review_history: { action: 'review' | 'appeal'; decision?: 'dismissed' | 'confirmed'; note: string; at: string }[]; events: { id: string; kind: IntegrityKind; observed_at: string; received_at: string; source: string; snapshot?: 'available' | null; details: IntegrityEvent['details'] }[] }
export const INTEGRITY_STATUS = { none: 'Сигналів для перевірки не збережено', anomalies: 'Є технічні події', review: 'Потребує перевірки', confirmed: 'Порушення підтверджено викладачем', dismissed: 'Підозри відхилено викладачем' }

/** Require sustained observations, not a single frame. No eye-gaze or intention inference. */
export class IntegrityObservationFilter {
  private first = new Map<IntegrityKind, number>()
  private emitted = new Map<IntegrityKind, number>()
  observe(kind: IntegrityKind, present: boolean, now: number, relaxed = false): boolean {
    if (!present) { this.first.delete(kind); return false }
    if (!this.first.has(kind)) this.first.set(kind, now)
    const delay = kind === 'person_absent' ? (relaxed ? 60000 : 30000) : (relaxed ? 15000 : 8000)
    if (now - this.first.get(kind)! < delay || now - (this.emitted.get(kind) ?? -Infinity) < 60000) return false
    this.emitted.set(kind, now); return true
  }
}

/** Durable, bounded and scoped to the authenticated owner and exact attempt. No answers or video. */
export function integrityQueue(owner: string, attempt: string, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, expiresAt?: string) {
  const key = `xelay:integrity:v1:${owner}:${attempt}`
  const expiry = expiresAt ? Date.parse(expiresAt) : Date.now() + 14 * 86400000
  const validEvent = (e: IntegrityEvent) => e && Object.prototype.hasOwnProperty.call(INTEGRITY_LABELS, e.kind) && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(e.id) && Number.isFinite(Date.parse(e.at)) && e.details && typeof e.details === 'object' && Object.keys(e.details).every(k => ['confidence', 'duration_seconds', 'observations', 'model'].includes(k))
  const read = (): IntegrityEvent[] => {
    const raw = storage.getItem(key); if (!raw) return []
    const saved = JSON.parse(raw)
    if (!Number.isFinite(saved?.expires) || saved.expires <= Date.now() || expiry <= Date.now()) { storage.removeItem(key); return [] }
    if (!Array.isArray(saved.events) || saved.events.length > 1000 || saved.events.some((e: IntegrityEvent) => !validEvent(e))) throw Error('Журнал на цьому пристрої пошкоджено. Повідом викладача.')
    return saved.events
  }
  const write = (events: IntegrityEvent[]) => storage.setItem(key, JSON.stringify({ expires: expiry, events }))
  return {
    read,
    add(event: IntegrityEvent) { if (expiry <= Date.now()) return; if (!validEvent(event)) throw Error('Некоректна подія журналу.'); const values = read(); if (values.length >= 1000) throw Error('Локальний журнал заповнений. Повідом викладача.'); values.push(event); write(values) },
    acknowledge(ids: string[]) { const selected = new Set(ids); const rest = read().filter(e => !selected.has(e.id)); if (rest.length) write(rest); else storage.removeItem(key) },
  }
}

/** Single-flight delivery: only acknowledged snapshots are removed, including after submission. */
export function integritySender(queue: ReturnType<typeof integrityQueue>, send: (events: IntegrityEvent[]) => Promise<{ integrity_ack?: unknown }>) {
  let pending: Promise<number> | null = null
  return {
    flush(heartbeat = false): Promise<number> {
      if (pending) return pending
      const run = async () => {
        const events = queue.read().slice(0, 20)
        if (!events.length && !heartbeat) return 0
        const result = await send(events)
        if (!result.integrity_ack) throw Error('INTEGRITY_NOT_ACKNOWLEDGED')
        queue.acknowledge(events.map(event => event.id))
        return queue.read().length
      }
      pending = run().finally(() => { pending = null })
      return pending
    },
  }
}

export function pruneIntegrityQueues(storage: Storage, now = Date.now()) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i)
    if (!key?.startsWith('xelay:integrity:v1:')) continue
    try { const saved = JSON.parse(storage.getItem(key) || 'null'); if (!Number.isFinite(saved?.expires) || saved.expires <= now) storage.removeItem(key) }
    catch { storage.removeItem(key) }
  }
}
