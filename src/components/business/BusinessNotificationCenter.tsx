import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, Bell, Check, CheckCheck, ChevronLeft, Clock3, Loader2, MessageCircle, RefreshCw, Settings2, ShieldCheck, X } from 'lucide-react'
import {
  BUSINESS_NOTIFICATION_CHANGED, BUSINESS_NOTIFICATION_SOURCE_CHANGED, NOTIFICATION_CATEGORIES, businessNotificationIdentity,
  collectBusinessNotifications, createBusinessNotificationStore, filterBusinessNotifications, notificationEnabled, notificationIsRead,
  type BusinessNotification, type BusinessNotificationAudience, type BusinessNotificationCategory, type BusinessNotificationSources,
  type BusinessNotificationState, type BusinessNotificationTarget,
} from '../../lib/business/notifications'
import type { BusinessNotificationRepository } from '../../lib/business/notificationRepository'
import './BusinessNotificationCenter.css'

export interface BusinessNotificationCenterProps {
  audience: BusinessNotificationAudience
  loadSources?: () => BusinessNotificationSources | Promise<BusinessNotificationSources>
  repository?: BusinessNotificationRepository
  onOpen: (target: BusinessNotificationTarget) => void
  refreshKey?: string | number
  pollIntervalMs?: number
}
const initialState = (): BusinessNotificationState => ({ version: 1, read: {}, disabledCategories: [] })
const dateLabel = (item: BusinessNotification) => item.occurredAt
  ? item.timeLabel + ' ' + new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Kyiv' }).format(new Date(item.occurredAt))
  : item.timeLabel

/** Preview projection or authenticated server inbox, mounted beside workspace controls. */
export function BusinessNotificationCenter(props: BusinessNotificationCenterProps) {
  const key = (props.repository ? 'server:' : 'preview:') + businessNotificationIdentity(props.audience)
  return <NotificationCenterSession key={key} {...props} />
}
function NotificationCenterSession({ audience, loadSources, repository, onOpen, refreshKey, pollIntervalMs = 15000 }: BusinessNotificationCenterProps) {
  const [open, setOpen] = useState(false), [preferences, setPreferences] = useState(false)
  const [items, setItems] = useState<BusinessNotification[]>([]), [state, setState] = useState<BusinessNotificationState>(initialState)
  const [loading, setLoading] = useState(true), [sourceError, setSourceError] = useState(''), [storeError, setStoreError] = useState('')
  const [serverUnread, setServerUnread] = useState(0), [nextCursor, setNextCursor] = useState<string | null>(null), [pageCursor, setPageCursor] = useState<string | null>(null), [cursorHistory, setCursorHistory] = useState<(string | null)[]>([])
  const [filter, setFilter] = useState<'all' | 'unread' | 'action' | 'messages'>('all'), [category, setCategory] = useState<BusinessNotificationCategory | 'all'>('all')
  const headingId = useId(), panel = useRef<HTMLDivElement>(null), closeButton = useRef<HTMLButtonElement>(null)
  const mounted = useRef(true), running = useRef(false), rerun = useRef(false), sourceLoader = useRef(loadSources)
  const refreshVersion = useRef(refreshKey)
  sourceLoader.current = loadSources
  const [store] = useState(() => repository ? null : createBusinessNotificationStore(audience))
  const repositoryRef = useRef(repository); repositoryRef.current = repository
  const queryRef = useRef({ filter, category, cursor: pageCursor, limit: 30 }); queryRef.current = { filter, category, cursor: pageCursor, limit: 30 }
  const audienceRef = useRef(audience); audienceRef.current = audience
  const reloadMarks = useCallback(() => {
    if (!store) return
    try { setState(store.load()); setStoreError('') } catch (reason) { setStoreError(reason instanceof Error ? reason.message : 'Не вдалося прочитати позначки сповіщень.') }
  }, [store])
  const refresh = useCallback(async (showLoading = false): Promise<void> => {
    if (running.current) { rerun.current = true; return }
    running.current = true
    if (showLoading) setLoading(true)
    try {
      if (repositoryRef.current) {
        const query = queryRef.current
        const page = await repositoryRef.current.list(query)
        if (mounted.current && JSON.stringify(query) === JSON.stringify(queryRef.current)) {
          setItems(page.items); setServerUnread(page.unreadCount); setNextCursor(page.nextCursor)
          setState({ version: 1, read: Object.fromEntries(page.items.filter(item => item.read).map(item => [item.id, item.revision])), disabledCategories: page.preferences.disabledCategories })
          setSourceError('')
        } else rerun.current = true
      } else {
        if (!sourceLoader.current) throw new Error('Джерело сповіщень не підключено.')
        const sources = await sourceLoader.current()
        const next = collectBusinessNotifications(audienceRef.current, sources)
        if (mounted.current) { setItems(next); setSourceError('') }
      }
    } catch (reason) {
      if (mounted.current) { setItems([]); setServerUnread(0); setNextCursor(null); setSourceError(reason instanceof Error ? reason.message : 'Не вдалося завантажити сповіщення. Спробуйте ще раз.') }
    } finally {
      running.current = false
      if (mounted.current) setLoading(false)
      if (rerun.current && mounted.current && document.visibilityState === 'visible') { rerun.current = false; void refresh() }
    }
  }, [])
  useEffect(() => {
    mounted.current = true; reloadMarks(); void refresh(true)
    const onVisible = () => { if (document.visibilityState === 'visible') { reloadMarks(); void refresh() } }
    const onStorage = () => { if (document.visibilityState === 'visible') { reloadMarks(); void refresh() } }
    const onSource = () => { if (document.visibilityState === 'visible') void refresh() }
    const timer = window.setInterval(onSource, Math.min(60000, Math.max(10000, pollIntervalMs)))
    window.addEventListener('storage', onStorage); window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener(BUSINESS_NOTIFICATION_CHANGED, reloadMarks)
    for (const event of [BUSINESS_NOTIFICATION_SOURCE_CHANGED, 'xelay-tutoring-preview-change', 'xelay-promotion-changed', 'xelay-organizer-preview-change']) window.addEventListener(event, onSource)
    return () => {
      mounted.current = false; window.clearInterval(timer)
      window.removeEventListener('storage', onStorage); window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible); window.removeEventListener(BUSINESS_NOTIFICATION_CHANGED, reloadMarks)
      for (const event of [BUSINESS_NOTIFICATION_SOURCE_CHANGED, 'xelay-tutoring-preview-change', 'xelay-promotion-changed', 'xelay-organizer-preview-change']) window.removeEventListener(event, onSource)
    }
  }, [pollIntervalMs, refresh, reloadMarks])
  useEffect(() => { if (repository) { setPageCursor(null); setCursorHistory([]) } }, [filter, category, repository])
  useEffect(() => { if (repository) void refresh(true) }, [filter, category, pageCursor, repository, refresh])
  useEffect(() => { if (refreshVersion.current !== refreshKey) { refreshVersion.current = refreshKey; void refresh() } }, [refreshKey, refresh])
  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeButton.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setOpen(false); return }
      if (event.key !== 'Tab') return
      const controls = [...(panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]') || [])].filter(element => element.getClientRects().length > 0)
      const first = controls[0], last = controls.slice(-1)[0]
      if (!first || !last) { event.preventDefault(); panel.current?.focus(); return }
      if (event.shiftKey && (document.activeElement === first || !panel.current?.contains(document.activeElement))) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || !panel.current?.contains(document.activeElement))) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('keydown', onKey, true); document.body.style.overflow = previousOverflow; if (previousFocus?.isConnected) previousFocus.focus() }
  }, [open])
  const enabled = items.filter(item => notificationEnabled(item, state)), unread = repository ? serverUnread : enabled.filter(item => !notificationIsRead(item, state)).length
  const visible = filterBusinessNotifications(items, state, filter, category)
  async function mark(itemsToMark: BusinessNotification[], read = true) {
    try { if (repository) { await repository.markRead(itemsToMark, read); await refresh() } else if (store) setState(store.markRead(itemsToMark, read)); setStoreError('') } catch (reason) { setStoreError(reason instanceof Error ? reason.message : 'Не вдалося зберегти позначку.') }
  }
  async function changeCategory(value: BusinessNotificationCategory, checked: boolean) {
    try { if (repository) { const disabled = checked ? state.disabledCategories.filter(c => c !== value) : [...new Set([...state.disabledCategories, value])]; await repository.setPreferences(disabled); await refresh() } else if (store) setState(store.setCategory(value, checked)); setStoreError('') } catch (reason) { setStoreError(reason instanceof Error ? reason.message : 'Не вдалося зберегти налаштування.') }
  }
  async function openSource(item: BusinessNotification) {
    try { onOpen(item.target); await mark([item]); setOpen(false) } catch { setSourceError('Не вдалося відкрити цей розділ. Спробуйте ще раз.') }
  }
  return <>
    <button type="button" className="bn-trigger" aria-haspopup="dialog" aria-expanded={open} aria-label={sourceError ? 'Сповіщення: не вдалося оновити' : `Сповіщення${unread ? `, непрочитаних: ${unread}` : ''}`} title="Сповіщення" onClick={() => { setOpen(true); setPreferences(false); void refresh() }}><Bell size={19} aria-hidden="true" />{unread > 0 && <span className="bn-badge">{unread > 99 ? '99+' : unread}</span>}{sourceError && <span className="bn-warning" aria-hidden="true">!</span>}</button>
    {open && createPortal(<div className="bn-overlay">
      <button className="bn-backdrop" tabIndex={-1} aria-label="Закрити сповіщення" onClick={() => setOpen(false)} />
      <div ref={panel} className="bn-panel" role="dialog" aria-modal="true" aria-labelledby={headingId} tabIndex={-1}>
        <header className="bn-header"><div><span className="bn-eyebrow">ВАШ КАБІНЕТ</span><h2 id={headingId}>{preferences ? 'Налаштування сповіщень' : 'Сповіщення'}{!preferences && unread > 0 && <span>{unread}</span>}</h2></div><button ref={closeButton} className="bn-icon" aria-label="Закрити сповіщення" onClick={() => setOpen(false)}><X size={21} /></button></header>
        <div className="bn-local-note"><ShieldCheck size={15} /><p>{repository ? 'Події вашого акаунта. Прочитане зберігається між входами. Листи й push не надсилаються.' : 'Локальний перегляд. Це події в кабінеті, без листів, SMS і push.'}</p></div>
        {(sourceError || storeError) && <div className="bn-error" role="alert"><p>{sourceError || storeError}</p><button onClick={() => { reloadMarks(); void refresh(true) }}><RefreshCw size={15} />Повторити</button></div>}
        {preferences ? <>
          <button className="bn-back" onClick={() => setPreferences(false)}><ChevronLeft size={17} />До сповіщень</button>
          <div className="bn-preferences"><p>Оберіть необов’язкові події. Важливі зміни доступу, запису чи оплати залишаються видимими.</p>
            {(Object.entries(NOTIFICATION_CATEGORIES) as [BusinessNotificationCategory, string][]).map(([key, label]) => <label key={key}><span>{label}{key === 'access' && <small>Завжди увімкнено</small>}</span><input type="checkbox" aria-label={label} checked={key === 'access' || !state.disabledCategories.includes(key)} disabled={key === 'access'} onChange={event => changeCategory(key, event.target.checked)} /></label>)}
            <p>{repository ? 'Позначки прочитання зберігаються у вашому акаунті. Відкриття панелі саме по собі нічого не позначає прочитаним.' : 'Позначки прочитання зберігаються для цього акаунта в цьому браузері. Відкриття панелі саме по собі нічого не позначає прочитаним.'}</p>
          </div>
        </> : <>
          <div className="bn-toolbar"><nav className="bn-filters" aria-label="Фільтр сповіщень">{([['all', 'Усі'], ['unread', 'Непрочитані'], ['action', 'Потрібна дія'], ['messages', 'Повідомлення']] as const).map(([value, label]) => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</nav>
            <div className="bn-tools"><label><span className="bn-sr-only">Категорія сповіщень</span><select value={category} onChange={event => setCategory(event.target.value as BusinessNotificationCategory | 'all')}><option value="all">Усі категорії</option>{Object.entries(NOTIFICATION_CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><button className="bn-icon" title="Налаштування" aria-label="Налаштування сповіщень" onClick={() => setPreferences(true)}><Settings2 size={18} /></button><button className="bn-icon" title="Оновити" aria-label="Оновити сповіщення" disabled={loading} onClick={() => void refresh(true)}><RefreshCw size={17} className={loading ? 'bn-spin' : ''} /></button></div>
            <button className="bn-read-visible" disabled={!visible.some(item => !notificationIsRead(item, state))} onClick={() => mark(visible)}><CheckCheck size={16} />Прочитати видимі</button>
          </div>
          <div className="bn-list" aria-busy={loading}>{loading && !items.length ? <div className="bn-empty" role="status"><Loader2 size={28} className="bn-spin" /><h3>Завантажуємо сповіщення</h3></div> : !visible.length ? <div className="bn-empty"><Bell size={30} /><h3>{sourceError ? 'Не вдалося отримати події' : filter === 'unread' ? 'Усе прочитано' : 'Тут поки немає подій'}</h3><p>{sourceError ? 'Спробуйте оновити список.' : 'Нові заявки, відповіді та важливі зміни з’являться тут.'}</p></div> : visible.map(item => {
            const read = notificationIsRead(item, state)
            return <article key={item.id} className={`bn-item ${read ? 'is-read' : 'is-unread'} ${item.critical ? 'is-critical' : ''}`}><div className="bn-item-meta"><span>{item.category === 'messages' ? <MessageCircle size={14} /> : item.critical ? <ShieldCheck size={14} /> : <Clock3 size={14} />}{NOTIFICATION_CATEGORIES[item.category]}</span>{item.needsAction && <strong>Потрібна дія</strong>}</div><button className="bn-item-open" onClick={() => openSource(item)}><h3>{item.title}</h3><p>{item.body}</p><span>Відкрити<ArrowUpRight size={15} /></span></button><footer><time dateTime={item.occurredAt || undefined}>{dateLabel(item)}</time><button className="bn-mark" aria-label={read ? `Позначити непрочитаним: ${item.title}` : `Позначити прочитаним: ${item.title}`} onClick={() => mark([item], !read)}>{read ? 'Непрочитане' : <><Check size={14} />Прочитано</>}</button></footer></article>
          })}</div>
          {repository && (pageCursor || nextCursor) && <nav className="bn-pagination" aria-label="Сторінки сповіщень"><button disabled={loading || !cursorHistory.length} onClick={() => { setPageCursor(cursorHistory[cursorHistory.length - 1] ?? null); setCursorHistory(cursorHistory.slice(0, -1)) }}>Новіші</button><button disabled={loading || !nextCursor} onClick={() => { setCursorHistory([...cursorHistory, pageCursor]); setPageCursor(nextCursor) }}>Давніші</button></nav>}
        </>}
      </div>
    </div>, document.body)}
  </>
}
