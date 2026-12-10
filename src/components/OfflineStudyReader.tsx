import { OfflineMaterials } from './OfflineMaterials'
import { OfflineStudyNotebook } from './OfflineStudyNotebook'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, CloudOff, FileText, GraduationCap, Link2, Loader2, MapPin, RefreshCw, ShieldCheck, Trash2, Wifi, WifiOff, X } from 'lucide-react'
import {
  OFFLINE_STUDY_CHANGED, OFFLINE_STUDY_DAYS, getOfflineOwner, listOfflineGroups, loadOfflineGroup, loadOfflineTeacherCalendar,
  offlineStudyError, removeOfflineGroupSnapshot, removeOfflineTeacherCalendar,
  type OfflineAssignment, type OfflineGroupSnapshot, type OfflineGroupSummary, type OfflineHomework, type OfflineLesson, type OfflineResourceLink, type OfflineTeacherCalendarSnapshot,
} from '../lib/offlineStudy'

type OfflineStudyReaderProps = {
  ownerId?: string
  initialGroupId?: string
  initialView?: 'teaching'
  onClose?: () => void
  onReconnect?: () => void
  /** Design-only fixture input. It is never written to account storage. */
  previewSnapshots?: OfflineGroupSnapshot[]
  previewOwnerName?: string
}
const DAY = 86_400_000
const types: Record<string, string> = { lecture: 'Лекція', seminar: 'Семінар', practical: 'Практичне', practice: 'Практичне', lab: 'Лабораторна', other: 'Заняття', makeup: 'Відпрацювання', replacement: 'Заміна', module: 'Модуль', final_assessment: 'Підсумкова робота', test: 'Контрольна робота' }
const actionClass = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-border bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50'

function kyivToday(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  return ['year', 'month', 'day'].map(key => parts.find(part => part.type === key)?.value || '').join('-')
}
function plusDays(date: string, count: number): string { return new Date(Date.parse(`${date}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10) }
function dateLabel(date: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' }): string {
  return new Intl.DateTimeFormat('uk-UA', { ...options, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
}
function timestampLabel(date: string): string {
  return new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(date))
}
function summary(item: OfflineGroupSnapshot): OfflineGroupSummary {
  return { groupId: item.groupId, groupName: item.groupName, rangeStart: item.rangeStart, rangeEnd: item.rangeEnd, savedAt: item.savedAt, expiresAt: item.expiresAt, lessonCount: item.lessons.length, homeworkCount: item.homework.length, assignmentCount: item.assignments.length }
}

function SavedResources({ links = [], fileNames = [] }: { links?: OfflineResourceLink[]; fileNames?: string[] }) {
  if (!links.length && !fileNames.length) return null
  return <div className="mt-4 space-y-2 border-t border-border/60 pt-3">
    {links.map((link, index) => <div key={`${index}:${link.label}`} className="flex items-start gap-2 text-sm text-muted-foreground"><Link2 size={15} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{link.label || `Посилання ${index + 1}`} <span className="text-xs">· потрібен інтернет</span></span></div>)}
    {fileNames.map((name, index) => <div key={`${index}:${name}`} className="flex items-start gap-2 text-sm text-muted-foreground"><FileText size={15} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{name} <span className="text-xs">· файл не збережено офлайн</span></span></div>)}
    <p className="text-xs leading-relaxed text-muted-foreground">Збережено текст завдання. Окремо завантажені файли шукайте в «Збережених матеріалах» нижче. Google Drive та зовнішні посилання потребують інтернету.</p>
  </div>
}

function HomeworkCard({ item }: { item: OfflineHomework }) {
  return <article className="rounded-2xl border border-primary/15 bg-primary/5 p-4">
    <p className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-primary"><BookOpen size={14} aria-hidden="true" />ДЗ групи</p>
    {item.title && <h4 className="mb-2 break-words text-base font-semibold">{item.title}</h4>}
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed [overflow-wrap:anywhere]">{item.body || 'Текст завдання не додано. Перевірте прикріплені ресурси після підключення.'}</p>
    {item.dueAt && <p className="mt-3 flex items-center gap-1.5 text-xs font-medium"><Clock3 size={13} aria-hidden="true" />Здати до {timestampLabel(item.dueAt)} · Київ</p>}
    <SavedResources links={item.links} fileNames={item.fileNames} />
  </article>
}

function AssignmentCard({ item }: { item: OfflineAssignment }) {
  return <article className="rounded-2xl border border-sky-300/60 bg-sky-50 p-4 dark:border-sky-800/70 dark:bg-sky-950/25">
    <p className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300"><ShieldCheck size={14} aria-hidden="true" />Від викладача{item.teacherName ? ` · ${item.teacherName}` : ''}</p>
    <h4 className="break-words text-base font-semibold">{item.title}</h4>
    {!item.date && <p className="mt-1 text-xs text-muted-foreground">{item.subject} · без прив’язки до пари</p>}
    <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed [overflow-wrap:anywhere]">{item.body || 'Опис не додано.'}</p>
    {item.dueAt && <p className="mt-3 flex items-center gap-1.5 text-xs font-medium"><Clock3 size={13} aria-hidden="true" />Здати до {timestampLabel(item.dueAt)} · Київ</p>}
    <SavedResources links={item.links} fileNames={item.fileNames} />
  </article>
}

function LessonCard({ lesson, homework, assignments }: { lesson: OfflineLesson; homework: OfflineHomework[]; assignments: OfflineAssignment[] }) {
  return <article className="relative rounded-3xl border border-border bg-card p-4 sm:p-5">
    <header className="mb-3 flex items-start gap-3">
      <div className="w-14 shrink-0 rounded-xl bg-muted py-2 text-center"><p className="text-sm font-bold tabular-nums">{lesson.startsAt}</p><p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{lesson.endsAt}</p></div>
      <div className="min-w-0 flex-1"><p className="text-xs text-muted-foreground">{types[lesson.lessonType] || lesson.lessonType}</p><h3 className="mt-1 break-words text-lg font-semibold leading-snug">{lesson.subject}</h3>
        {lesson.teacherName && <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground"><GraduationCap size={14} className="mt-0.5 shrink-0" aria-hidden="true" />{lesson.teacherName}</p>}
        {lesson.location && <p className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground"><MapPin size={14} className="mt-0.5 shrink-0" aria-hidden="true" />{lesson.location}</p>}
      </div>
    </header>
    {(homework.length > 0 || assignments.length > 0) ? <div className="space-y-3">{homework.map(item => <HomeworkCard key={item.id} item={item} />)}{assignments.map(item => <AssignmentCard key={item.id} item={item} />)}</div> : <p className="rounded-xl bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">У цій копії немає ДЗ до пари. Нові завдання можуть з’явитися після оновлення з інтернетом.</p>}
  </article>
}

function TeacherScheduleCopy({ snapshot, online, clearing, onClear }: {
  snapshot: OfflineTeacherCalendarSnapshot | null
  online: boolean
  clearing: boolean
  onClear: () => Promise<void>
}) {
  const [date, setDate] = useState(kyivToday)
  const [confirmClear, setConfirmClear] = useState(false)
  useEffect(() => { setConfirmClear(false) }, [snapshot?.ownerId, snapshot?.sessionId, snapshot?.savedAt])
  if (!snapshot) return <section className="rounded-3xl border border-dashed border-border bg-card p-8 text-center sm:p-12">
    <CalendarDays size={28} className="mx-auto text-muted-foreground" aria-hidden="true" />
    <h2 className="mt-4 text-xl font-semibold">Ще немає офлайн-копії розкладу викладача</h2>
    <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground">Коли є інтернет, у викладацькому кабінеті відкрийте «Мій розклад» і виберіть «Зберегти офлайн».</p>
    {online && <a className={`${actionClass} mt-5`} href="/teaching?home=calendar">Відкрити розклад викладача</a>}
  </section>
  const day = date >= snapshot.rangeStart && date <= snapshot.rangeEnd ? date : snapshot.rangeStart
  const lessons = snapshot.lessons.filter(lesson => lesson.date === day)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.groupName.localeCompare(b.groupName, 'uk'))
  return <section className="min-w-0" aria-label="Збережені пари викладача">
    <header className="mb-4 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h2 className="text-xl font-semibold">Мої пари</h2>
        <p className="mt-1 text-sm text-muted-foreground">{dateLabel(snapshot.rangeStart)} – {dateLabel(snapshot.rangeEnd)}</p>
        <p className="mt-1 text-xs text-muted-foreground">Копія доступна до {timestampLabel(snapshot.expiresAt)} · Київ</p>
      </div>
      <label className="flex flex-wrap items-center gap-2 text-sm font-medium">День розкладу
        <input type="date" className="min-h-10 max-w-full rounded-xl border border-border bg-background px-3 text-sm" min={snapshot.rangeStart} max={snapshot.rangeEnd} value={day} onChange={event => {
          const value = event.target.value
          if (value >= snapshot.rangeStart && value <= snapshot.rangeEnd) setDate(value)
        }} />
      </label>
    </header>
    <h3 className="mb-3 text-base font-semibold capitalize">{dateLabel(day, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
    {lessons.length === 0 && <p className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">У копії на цей день немає ваших пар.</p>}
    <div className="space-y-3">{lessons.map((lesson, index) => <article key={`${lesson.groupId}:${lesson.id}:${index}`} className="min-w-0 rounded-2xl border border-border bg-card p-4">
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Clock3 size={14} aria-hidden="true" />{lesson.startsAt} – {lesson.endsAt} · {types[lesson.lessonType] || 'Заняття'}</p>
      <h4 className="mt-1 break-words text-base font-semibold">{lesson.subject}</h4>
      <p className="mt-1 break-words text-sm text-muted-foreground">{lesson.groupName}{lesson.location ? ` · ${lesson.location}` : ''}</p>
      {Boolean(lesson.homework?.length) && <div className="mt-3 border-t border-border pt-3">
        <h5 className="text-sm font-semibold">Завдання до пари</h5>
        <ul className="mt-2 space-y-2">{lesson.homework?.map((item, index) => <li key={index} className="break-words text-sm">
          <p>{item.title}</p>
          <p className="text-xs text-muted-foreground">{item.dueAt ? `Здати до ${timestampLabel(item.dueAt)} · Київ` : 'Без строку здачі'}</p>
        </li>)}</ul>
      </div>}
    </article>)}</div>
    <div className="mt-5 border-t border-border pt-4">
      {confirmClear ? <div className="space-y-2">
        <p className="text-sm">Прибрати копію розкладу викладача з цього пристрою?</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={actionClass} disabled={clearing} onClick={() => void onClear().finally(() => setConfirmClear(false))}>{clearing ? 'Видаляємо…' : 'Прибрати копію'}</button>
          <button type="button" className={actionClass} disabled={clearing} onClick={() => setConfirmClear(false)}>Залишити</button>
        </div>
      </div> : <button type="button" className={actionClass} onClick={() => setConfirmClear(true)}><Trash2 size={15} aria-hidden="true" />Прибрати копію розкладу</button>}
    </div>
  </section>
}

/** Independent saved-data view. It only reads or removes copies on this device. */
export function OfflineStudyReader({ ownerId, initialGroupId, initialView, onClose, onReconnect, previewSnapshots, previewOwnerName }: OfflineStudyReaderProps) {
  const [groups, setGroups] = useState<OfflineGroupSummary[]>([])
  const [selectedGroupId, setSelectedGroupId] = useState(initialGroupId || '')
  const [snapshot, setSnapshot] = useState<OfflineGroupSnapshot | null>(null)
  const [teacherSnapshot, setTeacherSnapshot] = useState<OfflineTeacherCalendarSnapshot | null>(null)
  const [view, setView] = useState<'teaching' | 'groups' | null>(initialView || null)
  const [selectedDate, setSelectedDate] = useState(kyivToday)
  const [name, setName] = useState(previewOwnerName || '')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [online, setOnline] = useState(typeof navigator !== 'undefined' && navigator.onLine)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [photoOpen, setPhotoOpen] = useState(false)
  const [search, setSearch] = useState('')
  const loadVersion = useRef(0)

  useEffect(() => {
    const refresh = () => setOnline(navigator.onLine)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    return () => { window.removeEventListener('online', refresh); window.removeEventListener('offline', refresh) }
  }, [])

  useEffect(() => {
    let active = true
    const read = async () => {
      const version = ++loadVersion.current
      setLoading(true)
      setError('')
      try {
        const owner = previewSnapshots ? null : await getOfflineOwner()
        if (!active || version !== loadVersion.current) return
        if (!previewSnapshots && (!owner || (ownerId && owner.id !== ownerId))) {
          setGroups([]); setSnapshot(null); setTeacherSnapshot(null); setName(''); return
        }
        const [list, teacher] = previewSnapshots ? [previewSnapshots.map(summary), null] as const
          : await Promise.all([listOfflineGroups(owner!.id), loadOfflineTeacherCalendar(owner!.id).catch(() => null)])
        if (!active || version !== loadVersion.current) return
        const groupId = list.some(item => item.groupId === selectedGroupId) ? selectedGroupId : list[0]?.groupId || ''
        const item = previewSnapshots ? previewSnapshots.find(value => value.groupId === groupId) || null : groupId ? await loadOfflineGroup(owner!.id, groupId) : null
        // A logout/account change may have completed while a group read was pending.
        const finalOwner = previewSnapshots ? null : await getOfflineOwner()
        if (!active || version !== loadVersion.current) return
        if (!previewSnapshots && (finalOwner?.id !== owner?.id || finalOwner?.sessionId !== owner?.sessionId)) {
          setGroups([]); setSnapshot(null); setTeacherSnapshot(null); setName(''); return
        }
        const currentTeacher = teacher?.ownerId === finalOwner?.id && teacher?.sessionId === finalOwner?.sessionId ? teacher : null
        setGroups(list); setSnapshot(item); setTeacherSnapshot(currentTeacher); setSelectedGroupId(groupId); setName(previewOwnerName || owner?.displayName || '')
        if (item) setSelectedDate(previous => previous >= item.rangeStart && previous <= item.rangeEnd ? previous : item.rangeStart)
      } catch (cause) {
        if (active && version === loadVersion.current) { setError(offlineStudyError(cause)); setGroups([]); setSnapshot(null); setTeacherSnapshot(null); setName('') }
      } finally { if (active && version === loadVersion.current) setLoading(false) }
    }
    void read()
    const changed = () => { setSnapshot(null); setTeacherSnapshot(null); setName(''); void read() }
    window.addEventListener(OFFLINE_STUDY_CHANGED, changed)
    return () => { active = false; ++loadVersion.current; window.removeEventListener(OFFLINE_STUDY_CHANGED, changed) }
  }, [ownerId, selectedGroupId, previewSnapshots, previewOwnerName])

  useEffect(() => {
    if (!teacherSnapshot) return
    const timeout = Math.max(0, Date.parse(teacherSnapshot.expiresAt) - Date.now())
    const timer = window.setTimeout(() => setTeacherSnapshot(current => current === teacherSnapshot ? null : current), timeout)
    return () => window.clearTimeout(timer)
  }, [teacherSnapshot])
  useEffect(() => {
    if (!snapshot) return
    const timer = window.setTimeout(() => setSnapshot(current => current === snapshot ? null : current), Math.max(0, Date.parse(snapshot.expiresAt) - Date.now()))
    return () => window.clearTimeout(timer)
  }, [snapshot])
  const teacherCopy = teacherSnapshot && (!ownerId || teacherSnapshot.ownerId === ownerId) && Date.parse(teacherSnapshot.expiresAt) > Date.now() ? teacherSnapshot : null
  const teacherView = view === 'teaching' || (Boolean(teacherCopy) && !snapshot)
  const selectedSavedAt = teacherView ? teacherCopy?.savedAt : snapshot?.savedAt
  const dates = useMemo(() => {
    if (!snapshot) return []
    const count = Math.min(OFFLINE_STUDY_DAYS, Math.round((Date.parse(`${snapshot.rangeEnd}T00:00:00Z`) - Date.parse(`${snapshot.rangeStart}T00:00:00Z`)) / DAY) + 1)
    return Array.from({ length: count }, (_, index) => plusDays(snapshot.rangeStart, index))
  }, [snapshot])
  const lessons = snapshot?.lessons.filter(item => item.date === selectedDate).sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.subject.localeCompare(b.subject, 'uk')) || []
  const homework = snapshot?.homework.filter(item => item.date === selectedDate) || []
  const assignments = snapshot?.assignments.filter(item => item.date === selectedDate) || []
  const undatedAssignments = snapshot?.assignments.filter(item => !item.date) || []
  const matchedHomework = new Set(lessons.flatMap(lesson => homework.filter(item => item.scheduleItemId === lesson.id).map(item => item.id)))
  const matchedAssignments = new Set(lessons.flatMap(lesson => assignments.filter(item => item.scheduleItemId === lesson.id).map(item => item.id)))
  const separateHomework = homework.filter(item => !matchedHomework.has(item.id))
  const separateAssignments = assignments.filter(item => !matchedAssignments.has(item.id))
  const hasDayItems = lessons.length + homework.length + assignments.length > 0
  const dateIndex = dates.indexOf(selectedDate)

  const clearCurrent = async () => {
    if (previewSnapshots || !snapshot) return
    setClearing(true); setError('')
    try {
      const owner = await getOfflineOwner()
      if (!owner || (ownerId && owner.id !== ownerId)) throw new Error('OFFLINE_OWNER_CHANGED')
      await removeOfflineGroupSnapshot(owner.id, snapshot.groupId, owner.sessionId)
      setConfirmClear(false)
    } catch (cause) { setError(offlineStudyError(cause)) } finally { setClearing(false) }
  }
  const clearTeacher = async () => {
    if (!teacherCopy || clearing) return
    setView('teaching')
    setClearing(true)
    setError('')
    try {
      const owner = await getOfflineOwner()
      if (!owner || owner.id !== teacherCopy.ownerId || owner.sessionId !== teacherCopy.sessionId) throw new Error('OFFLINE_OWNER_CHANGED')
      await removeOfflineTeacherCalendar(owner.id, owner.sessionId)
      setTeacherSnapshot(null)
    } catch (cause) { setError(offlineStudyError(cause)) }
    finally { setClearing(false) }
  }

  return <main className="mx-auto w-full max-w-6xl px-4 py-6 text-foreground sm:px-6 sm:py-10" aria-label="Збережені розклад і ДЗ">
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex items-center gap-3"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><CloudOff size={25} aria-hidden="true" /></div><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Xelay · завжди під рукою</p><h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{teacherView ? 'Розклад викладача офлайн' : 'Розклад і ДЗ офлайн'}</h1></div></div>
      <div className="flex items-center gap-2">{teacherView ? online && teacherCopy && <a className={actionClass} href="/teaching?home=calendar"><RefreshCw size={15} aria-hidden="true" />Розклад онлайн</a> : onReconnect && <button type="button" onClick={onReconnect} className={actionClass}><RefreshCw size={15} aria-hidden="true" /><span>{online ? 'На платформу' : 'Перевірити зв’язок'}</span></button>}{onClose && <button type="button" onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-full border border-border hover:bg-muted" aria-label="Закрити збережений розклад"><X size={18} /></button>}</div>
    </header>

    <section className="mb-6 rounded-3xl border border-amber-300/60 bg-amber-50 p-4 dark:border-amber-700/50 dark:bg-amber-950/20 sm:p-5" aria-label="Стан збереженої копії">
      <p className="flex items-center gap-2 text-sm font-semibold">{online ? <Wifi size={17} className="text-amber-700 dark:text-amber-300" aria-hidden="true" /> : <WifiOff size={17} className="text-amber-700 dark:text-amber-300" aria-hidden="true" />}{previewSnapshots ? 'Локальний приклад · демонстраційні дані' : online ? 'Переглядаєте копію на цьому пристрої' : 'Без інтернету · збережене доступне'}</p>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{selectedSavedAt ? <>Збережено {timestampLabel(selectedSavedAt)} за Києвом. </> : ''}Це останні збережені дані. Нові ДЗ, перенесення пар і зміни дедлайнів з’являться після оновлення на платформі.</p>
      {name && <p className="mt-2 text-xs text-muted-foreground">Особиста копія: {name}. На спільному пристрої виходьте зі свого акаунта.</p>}
    </section>

    {!loading && groups.length > 0 && (teacherCopy || teacherView) && <nav aria-label="Збережені розклади" className="mb-5 flex flex-wrap gap-2">
      <button type="button" className={actionClass} aria-pressed={teacherView} onClick={() => setView('teaching')}>Мої пари</button>
      {groups.length > 0 && <button type="button" className={actionClass} aria-pressed={!teacherView} onClick={() => setView('groups')}>Мої групи</button>}
    </nav>}
    {error && <p role="alert" className="mb-5 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{error}</p>}
    {loading ? <div role="status" className="flex min-h-64 items-center justify-center gap-2 text-muted-foreground"><Loader2 size={20} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />Відкриваємо збережене…</div> : teacherView ? <TeacherScheduleCopy snapshot={teacherCopy} online={online} clearing={clearing} onClear={clearTeacher} /> : !groups.length || !snapshot ? <section className="rounded-3xl border border-dashed border-border bg-card p-8 text-center sm:p-12"><div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-muted text-muted-foreground"><BookOpen size={28} aria-hidden="true" /></div><h2 className="mt-5 text-xl font-semibold">Ще немає збережених розкладу й ДЗ</h2><p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground">Коли є інтернет, увійдіть у Xelay та відкрийте свою навчальну групу. Платформа збереже розклад і текст завдань на найближчі 14 днів. Копія доступна на цьому пристрої до 14 днів; вихід з акаунта її видаляє.</p>{onReconnect && <button type="button" onClick={onReconnect} className={`${actionClass} mt-6`}><RefreshCw size={15} aria-hidden="true" />Відкрити платформу</button>}</section> : <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="space-y-4">
        <section className="rounded-3xl border border-border bg-card p-4"><h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Збережені групи</h2><div className="space-y-2">{groups.map(group => <button type="button" key={group.groupId} onClick={() => { setSelectedGroupId(group.groupId); setConfirmClear(false); setPhotoOpen(false) }} aria-pressed={selectedGroupId === group.groupId} className={`flex w-full items-start gap-2 rounded-2xl border px-3 py-3 text-left ${selectedGroupId === group.groupId ? 'border-primary/25 bg-primary/5' : 'border-transparent hover:bg-muted'}`}><CalendarDays size={18} className={`mt-0.5 shrink-0 ${selectedGroupId === group.groupId ? 'text-primary' : 'text-muted-foreground'}`} aria-hidden="true" /><span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{group.groupName}</span><span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{dateLabel(group.rangeStart, { day: 'numeric', month: 'short' })} – {dateLabel(group.rangeEnd, { day: 'numeric', month: 'short' })}</span></span>{selectedGroupId === group.groupId && <Check size={15} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />}</button>)}</div></section>
        <section className="rounded-3xl border border-border bg-muted/35 p-4"><p className="text-sm font-semibold">Що доступно офлайн</p><p className="mt-2 text-xs leading-relaxed text-muted-foreground">Пари, аудиторії, імена викладачів і повний текст збережених ДЗ. Окремо збережені матеріали також доступні нижче. Для здачі робіт і перегляду нових оцінок потрібен інтернет.</p><p className="mt-3 text-xs leading-relaxed text-muted-foreground">Копія дійсна до {timestampLabel(snapshot.expiresAt)}. Браузер може очистити її, якщо на пристрої бракуватиме місця.</p></section>
        {!previewSnapshots && <div className="px-1">{confirmClear ? <div className="rounded-2xl border border-border p-3"><p className="text-xs leading-relaxed">Прибрати копію «{snapshot.groupName}» з цього пристрою? Дані групи на платформі збережуться.</p><div className="mt-3 flex gap-2"><button type="button" onClick={clearCurrent} disabled={clearing} className="rounded-full bg-destructive px-3 py-2 text-xs font-semibold text-destructive-foreground">{clearing ? 'Видаляємо…' : 'Прибрати'}</button><button type="button" onClick={() => setConfirmClear(false)} disabled={clearing} className="rounded-full border border-border px-3 py-2 text-xs">Залишити</button></div></div> : <button type="button" onClick={() => setConfirmClear(true)} className="flex min-h-10 items-center gap-2 text-xs text-muted-foreground hover:text-destructive"><Trash2 size={14} aria-hidden="true" />Прибрати копію групи</button>}</div>}
      </aside>
      <section className="min-w-0">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold">{snapshot.groupName}</h2><p className="mt-1 text-xs text-muted-foreground">{snapshot.lessons.length} пар · {snapshot.homework.length + snapshot.assignments.length} завдань у копії</p></div><span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground"><Check size={13} aria-hidden="true" />На пристрої</span></header>
        {snapshot.timetablePhoto && <section className="mb-5 overflow-hidden rounded-3xl border border-border bg-card"><button type="button" className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold" onClick={() => setPhotoOpen(value => !value)} aria-expanded={photoOpen}>Фото розкладу<span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">{photoOpen ? 'Згорнути' : 'Показати'}<ChevronDown size={15} className={photoOpen ? 'rotate-180' : ''} aria-hidden="true" /></span></button>{(photoOpen || !snapshot.lessons.length) && <div className="border-t border-border bg-white p-2"><img src={snapshot.timetablePhoto.dataUrl} alt={`Збережене фото розкладу групи ${snapshot.groupName}`} className="h-auto w-full rounded-xl object-contain" /></div>}</section>}
        <nav aria-label="Дні збереженого розкладу" className="mb-5 flex gap-2 overflow-x-auto pb-2">{dates.map(date => { const itemCount = snapshot.lessons.filter(item => item.date === date).length + snapshot.homework.filter(item => item.date === date).length + snapshot.assignments.filter(item => item.date === date).length; return <button key={date} type="button" onClick={() => setSelectedDate(date)} aria-current={date === selectedDate ? 'date' : undefined} className={`flex min-h-20 w-[68px] shrink-0 flex-col items-center justify-center rounded-2xl border text-sm ${date === selectedDate ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-muted'}`}><span className={`text-[11px] ${date === selectedDate ? 'text-primary-foreground/75' : 'text-muted-foreground'}`}>{dateLabel(date, { weekday: 'short' })}</span><span className="mt-1 text-xl font-semibold tabular-nums">{date.slice(8)}</span><span className={`mt-1 h-1 w-1 rounded-full ${itemCount ? date === selectedDate ? 'bg-primary-foreground' : 'bg-primary' : 'bg-transparent'}`} /></button> })}</nav>
        <div className="mb-4 flex items-center justify-between gap-3"><h3 className="text-lg font-semibold capitalize">{dateLabel(selectedDate, { weekday: 'long', day: 'numeric', month: 'long' })}{selectedDate === kyivToday() && <span className="ml-2 text-xs font-normal text-primary">Сьогодні</span>}</h3><div className="flex gap-1"><button type="button" aria-label="Попередній день" disabled={dateIndex <= 0} onClick={() => setSelectedDate(dates[dateIndex - 1])} className="flex h-9 w-9 items-center justify-center rounded-full border border-border disabled:opacity-35"><ChevronLeft size={17} /></button><button type="button" aria-label="Наступний день" disabled={dateIndex < 0 || dateIndex >= dates.length - 1} onClick={() => setSelectedDate(dates[dateIndex + 1])} className="flex h-9 w-9 items-center justify-center rounded-full border border-border disabled:opacity-35"><ChevronRight size={17} /></button></div></div>
        {!hasDayItems && <div className="rounded-3xl border border-dashed border-border px-5 py-9 text-center"><CalendarDays size={27} className="mx-auto text-muted-foreground" aria-hidden="true" /><p className="mt-3 text-sm font-medium">На цей день у копії немає пар і ДЗ</p><p className="mt-2 text-xs leading-relaxed text-muted-foreground">{snapshot.timetablePhoto && !snapshot.lessons.length ? 'Перевірте фото розкладу вище. ' : ''}Зміни після останнього збереження тут ще не відображаються.</p></div>}
        <div className="space-y-4">{lessons.map((lesson, index) => <LessonCard key={`${lesson.date}:${lesson.id}:${index}`} lesson={lesson} homework={homework.filter(item => item.scheduleItemId === lesson.id)} assignments={assignments.filter(item => item.scheduleItemId === lesson.id)} />)}
          {separateHomework.map(item => <section key={`homework:${item.id}`} className="space-y-2"><h3 className="text-sm font-semibold">{item.subject}</h3><HomeworkCard item={item} /></section>)}
          {separateAssignments.map(item => <section key={`assignment:${item.id}`} className="space-y-2"><h3 className="text-sm font-semibold">{item.subject}</h3><AssignmentCard item={item} /></section>)}
        </div>
        {undatedAssignments.length > 0 && <section className="mt-7 space-y-3"><h3 className="text-base font-semibold">Інші завдання викладачів</h3><p className="text-xs text-muted-foreground">Збережені завдання без дати пари. Термін здачі зазначено в кожній картці.</p>{undatedAssignments.map(item => <AssignmentCard key={`undated:${item.id}`} item={item} />)}</section>}
      </section>
    </div>}
    {!loading && snapshot && !teacherView && <section className="mt-6 rounded-3xl border border-border bg-card p-5"><label className="block text-sm font-semibold" htmlFor="offline-search">Пошук у збережених завданнях</label><input id="offline-search" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Предмет, тема або текст завдання" className="mt-3 min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base" />{search.trim() && <div className="mt-4 space-y-3">{[...snapshot.homework, ...snapshot.assignments].filter(item => [item.subject, item.title, item.body].join(' ').toLocaleLowerCase('uk').includes(search.trim().toLocaleLowerCase('uk'))).map(item => <article key={item.id} className="rounded-xl border border-border p-3"><strong>{item.title || item.subject}</strong><p className="my-1 text-xs text-muted-foreground">{item.subject} · {item.date || 'Без дати'}</p><p className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{item.body}</p>{item.date && <button type="button" onClick={() => { setSelectedDate(item.date!); setSearch('') }} className="mt-2 text-sm text-primary">Показати цей день</button>}</article>)}<p className="text-xs text-muted-foreground">Пошук охоплює лише збережену копію цієї групи.</p></div>}</section>}
    {!loading && snapshot && !teacherView && !previewSnapshots && <OfflineMaterials key={snapshot.ownerId + snapshot.sessionId + snapshot.groupId} snapshot={snapshot} />}
    {!loading && snapshot && !teacherView && <OfflineStudyNotebook key={`${snapshot.ownerId}:${snapshot.sessionId}:${snapshot.groupId}`} snapshot={snapshot} preview={Boolean(previewSnapshots)} />}
    <footer className="mt-9 border-t border-border pt-4 text-center text-xs leading-relaxed text-muted-foreground">Офлайн-копія доступна лише в цьому браузері на цьому пристрої. Вона не замінює актуальний розклад і не надсилає зміни на платформу.</footer>
  </main>
}
