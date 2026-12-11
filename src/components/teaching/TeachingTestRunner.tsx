import { localTeachingProctoring } from '../../lib/teachingProctoringAvailability'
import { teachingTestUsesNativeFullscreen } from '../../lib/teachingTestFullscreen'
import { TeachingIntegrityMonitor } from './TeachingIntegrityMonitor'
import { TeachingIntegrityReport } from './TeachingIntegrityReport'
import { TeachingSebLaunch } from './TeachingSebLaunch'
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Archive, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, CheckCircle2, ClipboardCheck, Clock3, GripVertical, LockKeyhole, Maximize, Play, RefreshCw, Send, Trophy, Undo2 } from 'lucide-react'
import { studentTestCanArchive, studentTestIsArchived, studentTestArchiveError } from '../../lib/studentTestArchive'
import { teachingDate } from '../../lib/teaching'
import { formatTeachingTestWatermark, teachingTestError, type TeachingTest, type TeachingTestAttempt, type TeachingTestDetail, type TeachingTestOption, type TeachingTestQuestion, type TeachingTestRepository } from '../../lib/teachingTests'
import { clearTeachingTestPractice, createTeachingTestPracticeRepository } from '../../lib/teachingTestPractice'
import { acknowledgeTeachingTestAnswerDraft, discardTeachingTestAnswerOutbox, readTeachingTestAnswerOutbox, writeTeachingTestAnswerDraft, type TeachingTestAnswerOutbox, type TeachingTestAnswerDraft } from '../../lib/teachingTestAnswerOutbox'
import { TeachingButton, TeachingEmpty, TeachingField, TeachingModal, teachingInput } from './TeachingUI'
import { TeachingRubricAssessment } from './TeachingRubrics'
import { TeachingTestQuestionImages } from './TeachingTestQuestionImages'
import { TeachingTestContent } from './TeachingTestContent'
import { useTeachingTestTabGuard, type TeachingTestExitAnswer } from './useTeachingTestTabGuard'
import { TeachingTestExitGuard } from './TeachingTestExitGuard'
import { TeachingTestSingleTab } from './TeachingTestSingleTab'
import './teaching-tests.css'
import './teaching-assessment-phase1.css'

type Answer = TeachingTestAttempt['answers'][string]
type TeachingTestSessionRepository = Pick<TeachingTestRepository, 'detail' | 'mutate'>
type PendingAnswer = { attemptId: string; questionId: string; answer: Answer; baseVersion: number; restored?: boolean }
type SentAnswer = PendingAnswer & { version: number; changes: boolean }
function clock(seconds: number) { const value = Math.max(0, Math.ceil(seconds)); return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}` }
function remaining(deadline: string | null | undefined, now: number) { return deadline ? Math.max(0, (new Date(deadline).getTime() - now) / 1000) : null }
function hasAnswer(answer: Answer | undefined) {
  if (answer == null || answer === '') return false
  if (typeof answer === 'string') return Boolean(answer.trim())
  return Object.values(answer).some(value => typeof value === 'string' && Boolean(value.trim()))
}

function sameAnswer(saved: Answer | undefined, answer: Answer) {
  if (saved === answer) return true
  if (!saved || typeof saved !== 'object' || typeof answer !== 'object' || Array.isArray(saved) !== Array.isArray(answer)) return false
  const savedEntries = new Map(Object.entries(saved)), entries = Object.entries(answer)
  return savedEntries.size === entries.length && entries.every(([key, value]) => savedEntries.get(key) === value)
}

function needsExplicitExitRetry(failure: unknown) {
  const value = failure as { message?: unknown; code?: unknown; status?: unknown } | null
  const message = failure instanceof Error ? failure.message : String(value?.message || '')
  return value?.code === '42501' || value?.status === 401 || value?.status === 403
    || ['TEST_FORBIDDEN', 'TEST_QA_FORBIDDEN', 'TEST_INVALID_INPUT', 'TEST_NOT_ADMITTED', 'TEST_ATTEMPT_CHANGED',
      'TEST_DEVICE_REQUIRED', 'TEST_DEVICE_MISMATCH', 'TEST_EXAM_BROWSER_REQUIRED']
      .some(code => message.includes(code))
}

function downloadAnswerCopy(raw: string) {
  const url = URL.createObjectURL(new Blob([raw], { type: 'application/json;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url; link.download = 'xelay-my-unsaved-test-answers.json'; link.click()
  URL.revokeObjectURL(url)
}

function TeachingAnswerRecovery({ copy, onDiscard, canRestore, onRestore }: { copy: TeachingTestAnswerOutbox; onDiscard: () => void; canRestore?: (draft: TeachingTestAnswerDraft) => boolean; onRestore?: (draft: TeachingTestAnswerDraft) => void }) {
  if (!copy.raw && !copy.error) return null
  return <aside className="teaching-card" aria-label="Локальна копія відповідей">
    <strong>Локальна копія ваших відповідей</strong>
    <p className="teaching-note">{copy.error || 'Очікує підтвердження сервера. Таймер не зупиняється. Прострочені відповіді залишаться у копії, але не зараховуються автоматично.'}</p>
    {copy.drafts.length > 0 && <details><summary>Переглянути незбережені відповіді ({copy.drafts.length})</summary>{copy.drafts.map((draft, index) => <div className="teaching-note" key={`${draft.attemptId}:${draft.questionId}:${index}`}><span>Запитання · {draft.questionId.slice(-8)}</span><pre className="whitespace-pre-wrap break-words">{typeof draft.answer === 'string' ? draft.answer : JSON.stringify(draft.answer, null, 2)}</pre>{onRestore && canRestore?.(draft) && <TeachingButton onClick={() => onRestore(draft)}>Відновити цю відповідь</TeachingButton>}</div>)}</details>}
    <div className="teaching-test-actions">{copy.raw && <TeachingButton onClick={() => downloadAnswerCopy(copy.raw)}>Зберегти копію відповідей</TeachingButton>}<TeachingButton onClick={() => { if (window.confirm('Видалити локальну копію незбережених відповідей? Серверні відповіді залишаться без змін.')) onDiscard() }}>Очистити локальну копію</TeachingButton></div>
  </aside>
}

export function TeachingGroupTests({ repository, groupId, courseId, userId }: { repository: TeachingTestRepository; groupId: string; courseId?: string; userId?: string }) {
  const [tests, setTests] = useState<TeachingTest[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState(''), [selected, setSelected] = useState<TeachingTest | null>(null)
  const [archiveView, setArchiveView] = useState(false), [archiving, setArchiving] = useState(false), [notice, setNotice] = useState(''), [loadedScope, setLoadedScope] = useState('')
  const archiveLock = useRef(false), generation = useRef(0)
  const scope = `${userId || ''}:${groupId}:${courseId || ''}`
  const currentScope = useRef(scope); currentScope.current = scope
  const load = useCallback(async () => {
    if (archiveLock.current) return
    const captured = scope, request = ++generation.current
    const current = () => currentScope.current === captured && generation.current === request
    setLoading(true); setError('')
    try { const data = await repository.list(courseId, groupId); if (current()) setTests(data.tests) }
    catch (failure) { if (current()) setError(teachingTestError(failure)) }
    finally { if (current()) { setLoading(false); setLoadedScope(captured) } }
  }, [repository, groupId, courseId, scope])
  useEffect(() => { archiveLock.current = false; setArchiving(false); setArchiveView(false); setNotice(''); setTests([]); setSelected(null); void load(); return () => { generation.current++ } }, [load])
  async function changeArchive(action: 'archive' | 'archive_all' | 'restore', attemptId?: string) {
    if (!repository.archive || !userId || archiveLock.current) return
    const captured = scope, request = ++generation.current
    const current = () => currentScope.current === captured && generation.current === request
    archiveLock.current = true; setArchiving(true); setError(''); setNotice('')
    try {
      const data = await repository.archive(action, { groupId, courseId, userId, attemptId })
      if (current()) { setTests(data.tests); setLoadedScope(captured); setNotice(action === 'restore' ? 'Тест повернуто до списку.' : 'Здані роботи перенесено до вашого архіву. Відповіді й оцінки збережені.') }
    } catch (failure) { if (current()) setError(studentTestArchiveError(failure)) }
    finally { if (current()) { archiveLock.current = false; setArchiving(false) } }
  }
  const ownTests = loadedScope === scope ? tests : []
  const archivedCount = ownTests.filter(studentTestIsArchived).length
  const completedCount = ownTests.filter(test => studentTestCanArchive(test) && !studentTestIsArchived(test)).length
  const shownTests = ownTests.filter(test => studentTestIsArchived(test) === archiveView)
  const hasArchive = Boolean(repository.archive && userId)
  const waiting = loading || loadedScope !== scope
  return <section className="teaching-tests">
    <div className="teaching-test-heading"><div><h2>Тести викладачів</h2><p>Контрольні, заліки та інші роботи для вашої групи й підгрупи.</p></div><TeachingButton disabled={loading || archiving} onClick={() => void load()}><RefreshCw size={15} />Оновити</TeachingButton></div>
    {hasArchive && <div className="teaching-test-heading"><div className="teaching-test-actions" role="group" aria-label="Список та особистий архів тестів"><TeachingButton primary={!archiveView} onClick={() => setArchiveView(false)} aria-pressed={!archiveView}>Мої тести · {ownTests.length - archivedCount}</TeachingButton><TeachingButton primary={archiveView} onClick={() => setArchiveView(true)} aria-pressed={archiveView}><Archive size={15} />Архів · {archivedCount}</TeachingButton></div>{!archiveView && <TeachingButton disabled={waiting || archiving || completedCount === 0} onClick={() => void changeArchive('archive_all')}><Archive size={15} />{archiving ? 'Зберігаємо…' : 'В архів усі пройдені'}</TeachingButton>}</div>}
    {archiveView && <p className="teaching-note">Ваш особистий архів. Результати й відповіді доступні, а нові спроби з’являються у «Мої тести».</p>}
    {notice && <p role="status" className="teaching-note">{notice}</p>}
    {error && <p role="alert" className="teaching-error">{error}</p>}
    {waiting ? <p role="status" className="teaching-note">Завантажуємо тести…</p> : !shownTests.length ? <div className="teaching-card"><TeachingEmpty icon={<ClipboardCheck size={25} />} title={archiveView ? 'Архів поки порожній' : archivedCount ? 'Усі здані роботи в архіві' : 'Поки немає тестів'} description={archiveView ? 'Перенесіть сюди тести, які вже пройшли. Їх завжди можна повернути.' : 'Коли викладач опублікує новий тест або відкриє повторну спробу, вона з’явиться тут.'} /></div> : <div className="teaching-list">{shownTests.map(test => {
      const qa = test.qa_can_start === true && Boolean(repository.qaStudent)
      const practice = !qa && Boolean(test.can_edit || test.can_review || test.questions.length)
      const ownAttempt = practice ? null : test.my_attempt
      const notAdmitted = !practice && test.my_admission?.allowed === false
      const submitted = ownAttempt?.status === 'submitted'
      const published = Boolean(ownAttempt?.grade_published_at)
      const hasPersonalRetakes = !test.is_personal_retake && tests.some(related => related.retake_parent_id === test.id)
      return <article className="teaching-card teaching-student-test-card" key={test.id}>
        <div className="teaching-test-heading">
          <span className="teaching-badge">{test.course_title || 'Робота викладача'}</span>
          {test.is_personal_retake && <span className="teaching-badge">Повторна спроба №{test.retake_number}</span>}
          {test.qa_own_attempt && <span className="teaching-badge">Тестовий режим · ооо 1</span>}
          {submitted && <span className="teaching-test-submitted-badge"><CheckCircle2 size={15} />Роботу здано</span>}
          {ownAttempt?.status === 'in_progress' && <span className="teaching-badge"><Clock3 size={14} />Виконуєте</span>}
          {notAdmitted && <span className="teaching-badge"><LockKeyhole size={14} />Немає допуску</span>}
        </div>
        <h3 className="mt-3 text-lg font-semibold">{test.title}</h3>
        {test.is_personal_retake && <p className="teaching-note">Особистий дозвіл на повторне проходження · {test.retake_parent_title || 'Початковий тест'}. Попередня робота збережена. Нижчий результат не зменшує найкращий опублікований бал.</p>}
        <div className="teaching-test-meta">{!notAdmitted && <span><ClipboardCheck size={14} />Запитань {test.question_count}</span>}<span><Clock3 size={14} />{test.duration_seconds / 60} хв</span><span>До {test.max_points} балів</span></div>
        <p className="text-xs text-muted-foreground">Доступ з {teachingDate(test.opens_at, true)} до {teachingDate(test.closes_at, true)}</p>
        {submitted && <p className="teaching-student-test-receipt">Здано {teachingDate(ownAttempt.submitted_at, true)} · {published ? ownAttempt.published_absent ? 'Позначено відсутність · Н' : `${hasPersonalRetakes ? 'Найкращий опублікований бал' : 'Результат'} ${ownAttempt.published_score ?? '—'} із ${test.max_points}` : 'Очікує перевірки викладача'}</p>}
        <div className="teaching-test-actions"><TeachingButton primary={!submitted && !notAdmitted} onClick={() => setSelected(test)}><ArrowRight size={15} />{practice ? 'Пройти пробно' : notAdmitted ? 'Переглянути допуск' : submitted ? published ? 'Переглянути результат' : 'Переглянути здачу' : ownAttempt ? 'Продовжити роботу' : qa ? 'Скласти як студент' : 'Відкрити роботу'}</TeachingButton>{hasArchive && studentTestCanArchive(test) && <TeachingButton disabled={archiving} onClick={() => void changeArchive(archiveView ? 'restore' : 'archive', test.my_attempt!.id)}>{archiveView ? <Undo2 size={15} /> : <Archive size={15} />}{archiveView ? 'Повернути з архіву' : 'До архіву'}</TeachingButton>}</div>
      </article>
    })}</div>}
    {loadedScope === scope && selected && <TeachingTestRunner key={`${scope}:${selected.id}`} repository={repository} testId={selected.id} groupId={groupId} userId={userId} qa={selected.qa_can_start === true && Boolean(repository.qaStudent)} onClose={() => { setSelected(null); void load() }} />}
  </section>
}

export function TeachingTestRunner({ repository, testId, groupId, userId, qa = false, onClose }: { repository: TeachingTestRepository; testId: string; groupId: string; userId?: string; qa?: boolean; onClose: () => void }) {
  const scope = `${userId || ''}:${testId}:${groupId}:${qa}`
  return <TeachingTestResolver key={scope} repository={repository} testId={testId} groupId={groupId} userId={userId} qa={qa} onClose={onClose} />
}

function TeachingTestResolver({ repository, testId, groupId, userId, qa = false, onClose }: { repository: TeachingTestRepository; testId: string; groupId: string; userId?: string; qa?: boolean; onClose: () => void }) {
  const [resolved, setResolved] = useState<{ repository: TeachingTestSessionRepository; detail: TeachingTestDetail; source: TeachingTest } | null>(null)
  const [error, setError] = useState(''), [generation, setGeneration] = useState(0)
  const [reload, setReload] = useState(0)
  const [managedLaunch, setManagedLaunch] = useState(false)
  useEffect(() => {
    if (resolved) return
    const online = () => setReload(value => value + 1)
    window.addEventListener('online', online)
    return () => window.removeEventListener('online', online)
  }, [resolved])
  useEffect(() => {
    let active = true
    setResolved(null); setManagedLaunch(false); setError('')
    void (async () => {
      if (qa) {
        const qaStudent = repository.qaStudent
        if (!userId || !groupId || !qaStudent) throw new Error('TEST_FORBIDDEN')
        const scope = { id: testId, group_id: groupId, expected_user_id: userId }
        const selected: TeachingTestSessionRepository = {
          detail: () => qaStudent('detail', scope),
          mutate: (action, payload) => {
            if (action === 'start' || action === 'save_answer' || action === 'navigate' || action === 'finish' || action === 'record_tab_exit') {
              // The exit event is bound to its attempt; its strict transport
              // has no group field. The QA endpoint derives and verifies it.
              const identity = action === 'record_tab_exit' ? { id: testId, expected_user_id: userId } : scope
              return qaStudent(action, { ...payload, ...identity })
            }
            return Promise.reject(new Error('TEST_FORBIDDEN'))
          },
        }
        const detail = await selected.detail(testId)
        if (active) setResolved({ repository: selected, detail, source: detail.test })
        return
      }
      // List is read-only. Staff detail may close expired student attempts, so
      // rehearsals must never invoke it or any live mutation.
      const list = await repository.list(undefined, groupId || undefined)
      if (!active) return
      const isStaff = (test: TeachingTest) => Boolean(test.can_edit || test.can_review || test.questions.length)
      const familyId = (test: TeachingTest) => test.publication_family_id || test.id
      const source = list.tests.find(test => test.id === testId)
        || list.tests.find(test => test.publication_family_id === testId || test.current_publication_id === testId
          || test.publication_alias_ids?.includes(testId))
      // Aliases come only from the authorized list. Probing an unknown ID via
      // detail could invoke staff side effects for a dual-role account.
      if (!source) throw new Error('TEST_FORBIDDEN')
      const staff = isStaff(source)
      if (staff && !userId) throw new Error('TEST_FORBIDDEN')
      if (localTeachingProctoring() && !staff && source.testing_mode === 'exam' && source.exam_launch === 'managed' && source.my_attempt?.status !== 'submitted') {
        if (active) setManagedLaunch(true)
        return
      }
      const selected = staff ? createTeachingTestPracticeRepository(source, userId!, groupId) : repository
      const detail = await selected.detail(staff ? source.id : testId)
      if (!staff && (familyId(detail.test) !== familyId(source) || detail.test.can_edit || detail.test.can_review)) throw new Error('TEST_FORBIDDEN')
      if (active) setResolved({ repository: selected, detail, source })
    })().catch(failure => { if (active) setError(teachingTestError(failure)) })
    return () => { active = false }
  }, [repository, testId, groupId, userId, qa, reload, generation])
  function restart() {
    if (!resolved?.detail.practice || !userId) return
    clearTeachingTestPractice(resolved.source, userId)
    setResolved(null); setGeneration(value => value + 1)
  }
  if (managedLaunch) return <TeachingSebLaunch testId={testId} groupId={groupId} onClose={onClose} />
  if (!resolved) return <TeachingModal wide title="Тест" onClose={onClose}>{error ? <><div role="alert" className="teaching-error"><p>{error}</p><p>Для відновлення тесту потрібен зв’язок із сервером. Після його появи перевіримо доступ, таймер і правила виходу.</p><TeachingButton onClick={() => setReload(value => value + 1)}>Спробувати ще раз</TeachingButton></div>{userId && <TeachingAnswerRecovery copy={readTeachingTestAnswerOutbox(userId, testId)} onDiscard={() => { discardTeachingTestAnswerOutbox(userId, testId); setReload(value => value + 1) }} />}</> : <p role="status">Завантажуємо роботу…</p>}</TeachingModal>
  const session = <TeachingTestSession key={`${generation}:${resolved.detail.practice ? 'practice' : 'student'}`} repository={resolved.repository} initialDetail={resolved.detail} testId={resolved.detail.practice ? resolved.source.id : testId} groupId={groupId} userId={userId} qa={qa} onClose={onClose} onRestart={restart} />
  if (resolved.detail.practice || (resolved.detail.attempt && resolved.detail.attempt.status !== 'in_progress')) return session
  const owner = userId || resolved.detail.attempt?.user_id
  const leaseScope = owner ? `${owner}:${resolved.source.publication_family_id || resolved.source.id}` : ''
  return <TeachingTestSingleTab key={leaseScope} scope={leaseScope} onClose={onClose} onAcquired={async () => {
    const fresh = await resolved.repository.detail(testId)
    setResolved(current => current ? { ...current, detail: fresh } : current)
  }}>{session}</TeachingTestSingleTab>
}

function TeachingTestSession({ repository, initialDetail, testId, groupId, userId, qa = false, onClose, onRestart }: { repository: TeachingTestSessionRepository; initialDetail: TeachingTestDetail; testId: string; groupId: string; userId?: string; qa?: boolean; onClose: () => void; onRestart: () => void }) {
  const [detail, setDetail] = useState<TeachingTestDetail | null>(initialDetail), [error, setError] = useState('')
  const practice = Boolean(initialDetail.practice)
  const draftOwner = !practice ? userId || initialDetail.attempt?.user_id || '' : ''
  const startExitKey = draftOwner ? `xelay-test-start-exit:${draftOwner}:${testId}` : ''
  const starting = useRef(false), exitedDuringStart = useRef(false)
  const [answerCopy, setAnswerCopy] = useState<TeachingTestAnswerOutbox>({ drafts: [], raw: '', error: '' })
  const [actionBusy, setActionBusy] = useState(false), [saveState, setSaveState] = useState<'saved' | 'saving' | 'failed'>('saved'), [answer, setAnswer] = useState<Answer | undefined>()
  const [rulesAccepted, setRulesAccepted] = useState(false), [confirmFinish, setConfirmFinish] = useState(false), [now, setNow] = useState(Date.now())
  const [accessCode, setAccessCode] = useState('')
  const [integrityReady, setIntegrityReady] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false), [leaving, setLeaving] = useState(false)
  const [exitNeedsAttention, setExitNeedsAttention] = useState(false)
  const exitRetryPaused = useRef(false)
  const leaveRequest = useRef<{ resolve: (allowed: boolean) => void; promise: Promise<boolean>; confirmed: boolean; fullscreen: boolean } | null>(null)
  const exitAnswerRejected = useRef(false)
  const closed = useRef(false)
  const dataRef = useRef<TeachingTestDetail | null>(null), pending = useRef<PendingAnswer | null>(null)
  const inFlightAnswer = useRef<SentAnswer | null>(null)
  const processing = useRef<Promise<boolean> | null>(null), actionLock = useRef(false), alive = useRef(true), serverOffset = useRef(0), expirationRead = useRef('')
  const answerTimer = useRef<number | null>(null)
  const reconnect = useRef<() => Promise<void>>(async () => {})
  function persistAnswer(next: PendingAnswer, baseVersion: number) {
    if (!draftOwner) return
    setAnswerCopy(writeTeachingTestAnswerDraft(draftOwner, testId, { attemptId: next.attemptId, questionId: next.questionId, answer: next.answer, baseVersion }))
  }
  const fullscreenRoot = useRef<HTMLDivElement>(null)
  const fullscreenRequest = useRef<HTMLElement | null>(null)
  const fullscreenActive = useRef(false), onFullscreenExit = useRef<() => void>(() => {})
  const [nativeFullscreen, setNativeFullscreen] = useState(false)
  const [fullscreenRecovery, setFullscreenRecovery] = useState(false)
  const leaveFullscreen = useCallback(() => {
    const target = fullscreenRequest.current
    fullscreenRequest.current = null
    if (target && (document.fullscreenElement === target || target.contains?.(document.fullscreenElement))) void document.exitFullscreen().catch(() => {})
  }, [])
  useEffect(() => {
    const changed = () => {
      const active = Boolean(fullscreenRoot.current && (document.fullscreenElement === fullscreenRoot.current || fullscreenRoot.current.contains?.(document.fullscreenElement)))
      const left = fullscreenActive.current && !active && fullscreenRequest.current
      fullscreenActive.current = active
      setNativeFullscreen(active)
      if (active) setFullscreenRecovery(false)
      if (left) onFullscreenExit.current()
    }
    document.addEventListener('fullscreenchange', changed)
    return () => { document.removeEventListener('fullscreenchange', changed); leaveFullscreen() }
  }, [leaveFullscreen])
  function enterFullscreen() {
    if (!teachingTestUsesNativeFullscreen({ maxTouchPoints: navigator.maxTouchPoints || 0, coarsePointer: window.matchMedia?.('(any-pointer: coarse)').matches || false })) return
    const target = fullscreenRoot.current
    if (!target?.requestFullscreen || document.fullscreenEnabled === false || document.fullscreenElement) return
    fullscreenRequest.current = target
    void target.requestFullscreen().then(() => {
      if (fullscreenRequest.current !== target && document.fullscreenElement === target) void document.exitFullscreen().catch(() => {})
    }).catch(() => { if (fullscreenRequest.current === target) fullscreenRequest.current = null })
  }
  const receive = useCallback((value: TeachingTestDetail) => {
    const current = dataRef.current
    if (current?.attempt && value.test.id === current.test.id && (!value.attempt || value.attempt.id === current.attempt.id && value.attempt.version < current.attempt.version)) return
    if (value.attempt && value.attempt.id === current?.attempt?.id && (value.attempt.tab_exit_count ?? 0) < (current.attempt.tab_exit_count ?? 0)) {
      value = { ...value, attempt: { ...value.attempt, tab_exit_count: current.attempt.tab_exit_count } }
    }
    dataRef.current = value
    serverOffset.current = Date.now() - new Date(value.server_now).getTime()
    if (!alive.current) return
    setDetail(value); setNow(Date.now() - serverOffset.current)
    if (draftOwner && value.attempt?.user_id === draftOwner) {
      const copy = acknowledgeTeachingTestAnswerDraft(draftOwner, testId, value.attempt)
      setAnswerCopy(copy)
      const local = pending.current, sent = inFlightAnswer.current
      if (local?.attemptId === value.attempt.id && sameAnswer(value.attempt.answers[local.questionId], local.answer)
        && (!sent || value.attempt.version >= sent.version + (sent.changes ? 1 : 0))) {
        pending.current = null; setSaveState('saved')
      }
      const displaced = pending.current
      if (displaced && (displaced.attemptId !== value.attempt.id || displaced.questionId !== value.attempt.current_question?.id)) {
        // A remote navigation/closure must never put Q1's draft into Q2's input.
        // Its bytes remain in the separately scoped recovery copy.
        pending.current = null; setSaveState('failed')
        setError(value.attempt.status === 'submitted' ? 'Останню відповідь не збережено. Спробу вже завершено; локальна копія залишилася.' : 'Запитання або спробу змінено. Незбережена відповідь залишилася в локальній копії; поточне поле показує відповідь сервера.')
      }
      const restored = copy.drafts.find(draft => draft.attemptId === value.attempt!.id && draft.questionId === value.attempt!.current_question?.id)
      // Restore on entry only. Later polling must not replace this tab's newer
      // acknowledged input with a different tab's retained conflicting copy.
      if (!current && !pending.current && !inFlightAnswer.current && restored && value.attempt.status === 'in_progress') {
        pending.current = { attemptId: restored.attemptId, questionId: restored.questionId, answer: restored.answer, baseVersion: restored.baseVersion, restored: true }
        setAnswer(restored.answer); setSaveState('failed')
      }
    }
    if (!pending.current) setAnswer(value.attempt?.current_question ? value.attempt.answers[value.attempt.current_question.id] : undefined)
  }, [draftOwner, testId])
  const refresh = useCallback(async () => {
    if (actionLock.current || processing.current) return
    try { receive(await repository.detail(testId)) }
    catch (failure) { if (alive.current) setError(teachingTestError(failure)) }
  }, [repository, testId, receive])
  useEffect(() => {
    alive.current = true
    receive(initialDetail)
    const timer = window.setInterval(() => { if (alive.current) setNow(Date.now() - serverOffset.current) }, 250)
    const sync = window.setInterval(() => { if (dataRef.current?.attempt?.status === 'in_progress') void reconnect.current() }, 20000)
    const online = () => { void reconnect.current() }
    window.addEventListener('online', online)
    // The tab guard restores durable exits later in the same effect pass.
    // Replay only after that restoration, never ahead of a recorded exit.
    const restoredAtMount = pending.current?.restored === true
    void Promise.resolve().then(() => { if (alive.current && restoredAtMount && pending.current) void reconnect.current() })
    return () => { alive.current = false; pending.current = null; leaveRequest.current?.resolve(false); leaveRequest.current = null; if (answerTimer.current !== null) window.clearTimeout(answerTimer.current); window.clearInterval(timer); window.clearInterval(sync); window.removeEventListener('online', online) }
  }, [repository, initialDetail, receive, refresh])
  const attempt = detail?.attempt, test = detail?.test, question = attempt?.current_question
  const totalLeft = remaining(attempt?.expires_at, now), questionLeft = remaining(attempt?.question_expires_at, now)
  const questionExpired = questionLeft !== null && questionLeft <= 0
  const locked = Boolean(question && (questionExpired || attempt?.locked.includes(question.id)))
  const terminal = attempt?.status === 'submitted'
  useEffect(() => {
    if (!terminal) return
    leaveFullscreen()
    const request = leaveRequest.current
    leaveRequest.current = null
    setConfirmLeave(false); setLeaving(false)
    request?.resolve(request.confirmed && !exitAnswerRejected.current)
  }, [terminal, leaveFullscreen])
  const questionCount = attempt?.question_count ?? test?.question_count ?? 0
  const needsCode = Boolean(!practice && test?.require_access_code && !attempt)
  const guardScope = test?.restrict_tab_switch && attempt && !terminal ? `${attempt.user_id}:${attempt.id}` : undefined
  const tabGuard = useTeachingTestTabGuard(guardScope, () => !actionLock.current && !exitRetryPaused.current, reportTabExit, captureExitAnswer)
  useEffect(() => {
    if (!guardScope) return
    let saved = false
    try { saved = Boolean(startExitKey && localStorage.getItem(startExitKey)) } catch { /* retain in memory */ }
    if (!exitedDuringStart.current && !saved) return
    // The attempt ID is known now. Transfer the early exit to its durable queue
    // before allowing edits, including after a lost start response and reload.
    void tabGuard.requestExit()
    if (tabGuard.hasPending()) {
      exitedDuringStart.current = false
      try { if (startExitKey) localStorage.removeItem(startExitKey) } catch { /* repeated exit is safe */ }
    }
  }, [guardScope, startExitKey])
  function retryExit() {
    // An explicit retry may follow a corrected permission/session or deployment.
    // The durable event is retained; this never permits leaving without a receipt.
    exitRetryPaused.current = false; setExitNeedsAttention(false); setError('')
    return tabGuard.requestExit()
  }
  function closeOnce() { if (!closed.current) { closed.current = true; onClose() } }
  function requestLeave(fullscreen = false): Promise<boolean> {
    if (!dataRef.current?.test.restrict_tab_switch || dataRef.current.attempt?.status !== 'in_progress') return Promise.resolve(true)
    if (leaveRequest.current) {
      if (fullscreen) leaveRequest.current.fullscreen = true
      return leaveRequest.current.promise
    }
    let resolve!: (allowed: boolean) => void
    const promise = new Promise<boolean>(done => { resolve = done })
    leaveRequest.current = { resolve, promise, confirmed: false, fullscreen }
    setConfirmLeave(true)
    return promise
  }
  function stayInTest() {
    const request = leaveRequest.current
    if (request?.confirmed) return
    leaveRequest.current = null; setConfirmLeave(false)
    request?.resolve(false)
    if (request?.fullscreen) enterFullscreen()
  }
  async function confirmLeaving() {
    const request = leaveRequest.current
    if (!request || leaving) return
    request.confirmed = true
    setLeaving(true)
    const accepted = await retryExit()
    if (!alive.current) return
    if (accepted) {
      leaveRequest.current = null; setConfirmLeave(false)
      request.resolve(!exitAnswerRejected.current)
    }
    setLeaving(false)
  }
  const requestClose = () => { void requestLeave().then(allowed => { if (allowed) closeOnce() }) }
  onFullscreenExit.current = () => {
    // Fullscreen loss alone cannot distinguish Escape from a browser failure.
    // Hide the questions until restored, without submitting or pausing time.
    if (guardScope || starting.current && test?.restrict_tab_switch) setFullscreenRecovery(true)
  }
  const answeredCount = attempt ? Object.values(attempt.answers).filter(hasAnswer).length : 0
  useEffect(() => {
    if (!attempt || terminal || totalLeft === null || totalLeft > 0) return
    const key = `${attempt.id}:${attempt.expires_at}`
    if (expirationRead.current === key || actionBusy || saveState === 'saving') return
    expirationRead.current = key; void refresh()
  }, [attempt?.id, attempt?.expires_at, terminal, totalLeft, refresh, actionBusy, saveState])

  function confirmClosedSave(attempt: TeachingTestAttempt | null | undefined, last: PendingAnswer) {
    pending.current = null
    const saved = attempt?.id === last.attemptId && sameAnswer(attempt.answers[last.questionId], last.answer)
    if (alive.current) {
      setSaveState(saved ? 'saved' : 'failed')
      if (!saved) setError('Останню відповідь не збережено. Спробу вже завершено.')
    }
    return saved
  }
  async function flushAnswers(): Promise<boolean> {
    if (answerTimer.current !== null) { window.clearTimeout(answerTimer.current); answerTimer.current = null }
    if (processing.current) return processing.current
    const task = (async () => {
      while (pending.current && alive.current) {
        if (tabGuard.hasPending()) return false
        const next = pending.current, state = dataRef.current
        if (!state?.attempt || state.attempt.status !== 'in_progress') return confirmClosedSave(state?.attempt, next)
        if (draftOwner && state.attempt.user_id !== draftOwner) {
          if (alive.current) { setSaveState('failed'); setError('Сесію акаунта змінено. Локальну копію не надіслано іншому користувачу.') }
          return false
        }
        if (state.attempt.id !== next.attemptId) {
          if (alive.current) { setSaveState('failed'); setError('Відкрито іншу спробу. Скопіюйте незбережену відповідь перед повторним відкриттям тесту.') }
          return false
        }
        const currentQuestion = state.attempt.current_question
        if (next.baseVersion !== state.attempt.version) {
          if (alive.current) { setSaveState('failed'); setError('Спробу змінено після локального запису. Копію відповіді збережено. Перевірте її перед явним відновленням.') }
          return false
        }
        const serverNow = Date.now() - serverOffset.current
        if (currentQuestion?.id !== next.questionId || state.attempt.locked.includes(next.questionId) || (remaining(state.attempt.expires_at, serverNow) ?? 0) <= 0 || (remaining(state.attempt.question_expires_at, serverNow) ?? Infinity) <= 0) {
          if (alive.current) { setSaveState('failed'); setError('Час відповіді завершився або запитання вже зафіксовано. Локальна копія залишилася; зарахування визначає сервер.') }
          return false
        }
        if (next.questionId === state.attempt.current_question?.id && ['numerical', 'calculated'].includes(state.attempt.current_question.kind) && typeof next.answer === 'string' && next.answer.trim() && !/^[-+]?[0-9]+([.,][0-9]+)?$/.test(next.answer.trim())) {
          if (alive.current) { setSaveState('failed'); setError('Допишіть числову відповідь. Можна використати знак мінус, кому або крапку для дробової частини.') }
          return false
        }
        pending.current = null
        const sent = { ...next, version: state.attempt.version, changes: !sameAnswer(state.attempt.answers[next.questionId], next.answer) }
        inFlightAnswer.current = sent
        if (alive.current) { setSaveState('saving'); setError('') }
        try {
          const result = await repository.mutate('save_answer', { id: testId, attempt_id: state.attempt.id, expected_user_id: state.attempt.user_id, version: state.attempt.version, question_id: next.questionId, answer: next.answer })
          receive(result)
          if (result.attempt?.completion_reason === 'tab_switch') return true
          if (result.attempt?.status === 'submitted') return confirmClosedSave(result.attempt, pending.current ?? next)
        } catch (failure) {
          if (alive.current && !pending.current) pending.current = next
          if (alive.current) { setError(teachingTestError(failure)); setSaveState('failed') }
          const answerLocked = String((failure as { message?: string })?.message || failure).includes('TEST_ANSWER_LOCKED')
          // Keep the outbox copy, but never automatically resubmit a rejected
          // answer every 20 seconds or hold navigation behind that same write.
          if (answerLocked && pending.current?.questionId === next.questionId) pending.current = null
          // A timeout can have committed, and a locked question can have
          // expired while the request travelled. Reconcile before another save.
          try {
            const latest = await repository.detail(testId)
            if (alive.current) receive(latest)
          } catch { /* retain the durable answer copy for recovery */ }
          return false
        } finally { if (inFlightAnswer.current === sent) inFlightAnswer.current = null }
      }
      if (alive.current) setSaveState('saved')
      return true
    })()
    processing.current = task
    try { return await task } finally { processing.current = null }
  }
  reconnect.current = async () => {
    if (actionLock.current || processing.current || !alive.current) return
    try {
      const latest = await repository.detail(testId)
      if (!alive.current) return
      receive(latest)
      if (pending.current && !tabGuard.hasPending()) await flushAnswers()
    } catch (failure) { if (alive.current) { setError(teachingTestError(failure)); if (pending.current) setSaveState('failed') } }
  }
  function captureExitAnswer(): TeachingTestExitAnswer | undefined {
    const last = pending.current || inFlightAnswer.current, state = dataRef.current?.attempt
    if (!last || !state || last.attemptId !== state.id) return undefined
    const sent = inFlightAnswer.current
    const expectedVersion = sent && sent.version === state.version ? sent.version + (sent.changes ? 1 : 0) : state.version
    if (last === sent ? last.baseVersion !== sent.version : last.baseVersion !== expectedVersion) return undefined
    const question = state.current_question
    if (last.questionId === question?.id && ['numerical', 'calculated'].includes(question.kind) && typeof last.answer === 'string' && last.answer.trim() && !/^[-+]?[0-9]+([.,][0-9]+)?$/.test(last.answer.trim())) return undefined
    // There is at most one sent save. Predict only its existing optimistic
    // version increment; the server still rejects a reordered or stale write.
    const version = sent && sent.version === state.version ? sent.version + (sent.changes ? 1 : 0) : state.version
    return { question_id: last.questionId, answer: last.answer, version }
  }
  async function reportTabExit(eventId: string, captured?: TeachingTestExitAnswer): Promise<boolean> {
    if (!alive.current) return false
    const current = dataRef.current?.attempt
    if (current?.status !== 'in_progress') return true
    let expectedLast: Pick<TeachingTestExitAnswer, 'question_id' | 'answer'> | undefined
    function acceptReceipt(result: TeachingTestDetail) {
      if (result.attempt?.id !== current!.id || result.attempt.status !== 'submitted') return false
      exitRetryPaused.current = false; setExitNeedsAttention(false)
      const lastEditAccepted = !expectedLast || sameAnswer(result.attempt.answers[expectedLast.question_id], expectedLast.answer as Answer)
      exitAnswerRejected.current = !lastEditAccepted
      pending.current = null; setConfirmFinish(false); setSaveState(lastEditAccepted ? 'saved' : 'failed')
      setError(lastEditAccepted ? '' : 'Останній запис не був прийнятий за умовами запитання. Роботу здано зі збереженими відповідями.')
      receive(result)
      return true
    }
    actionLock.current = true
    try {
      // Send immediately, even while an older save waits for its receipt. The
      // server's lock serializes them; the strict version detects HTTP reordering.
      // Only an accepted statement arrival can protect an edit at the deadline.
      if (answerTimer.current !== null) { window.clearTimeout(answerTimer.current); answerTimer.current = null }
      if (!alive.current) return false
      const state = dataRef.current?.attempt
      if (state?.status === 'submitted') return true
      if (!state || state.id !== current.id) return false
      const last = captureExitAnswer() || captured
      expectedLast = pending.current?.attemptId === state.id ? { question_id: pending.current.questionId, answer: pending.current.answer } : last
      const pendingAnswer = last && (inFlightAnswer.current || !sameAnswer(state.answers[last.question_id], last.answer as Answer)) ? last : undefined
      const result = await repository.mutate('record_tab_exit', { id: testId, attempt_id: current.id, expected_user_id: current.user_id, event_id: eventId, ...(pendingAnswer ? { pending_answer: pendingAnswer } : {}) })
      if (!acceptReceipt(result)) {
        setError('Здачу роботи ще не підтверджено. Залишайтеся у вкладці: повторюємо запит. Остання відповідь очікує підтвердження сервера.')
        receive(result)
        return false
      }
      return true
    } catch (failure) {
      if (alive.current) {
        exitRetryPaused.current = needsExplicitExitRetry(failure)
        setExitNeedsAttention(exitRetryPaused.current)
        setError(teachingTestError(failure))
      }
      // A timeout may have committed the edit or the submission. Reconcile only
      // this attempt before retrying the same persisted event identity.
      try {
        if (alive.current) {
          const result = await repository.detail(testId)
          if (acceptReceipt(result)) return true
          receive(result)
        }
      } catch { /* keep the queued exit and last edit */ }
      return false
    } finally { actionLock.current = false }
  }
  function choose(value: Answer) {
    if (!attempt || !question || fullscreenRecovery || locked || totalLeft === 0 || actionLock.current || exitedDuringStart.current || tabGuard.hasPending() || terminal) return
    setAnswer(value); setConfirmFinish(false)
    const sent = inFlightAnswer.current
    const baseVersion = sent && sent.version === attempt.version ? sent.version + (sent.changes ? 1 : 0) : attempt.version
    pending.current = { attemptId: attempt.id, questionId: question.id, answer: value, baseVersion }
    persistAnswer(pending.current, baseVersion)
    const serverNow = Date.now() - serverOffset.current
    const timeLeft = Math.min(remaining(attempt.expires_at, serverNow) ?? Infinity, remaining(attempt.question_expires_at, serverNow) ?? Infinity)
    // Keep enough time to send the last edit even when only the question timer is expiring.
    if (timeLeft > 1.5 && ['short_text', 'numerical', 'calculated', 'cloze', 'essay'].includes(question.kind)) {
      if (answerTimer.current !== null) window.clearTimeout(answerTimer.current)
      setSaveState('saving')
      answerTimer.current = window.setTimeout(() => { answerTimer.current = null; void flushAnswers() }, 450)
    } else void flushAnswers()
  }
  function canRestoreCopy(draft: TeachingTestAnswerDraft) {
    return Boolean(attempt && question && draft.attemptId === attempt.id && draft.questionId === question.id
      && !terminal && !locked && totalLeft !== 0 && !actionBusy && !tabGuard.hasPending())
  }
  function restoreCopy(draft: TeachingTestAnswerDraft) { if (canRestoreCopy(draft)) choose(draft.answer) }
  async function action(name: 'start' | 'navigate' | 'finish', index?: number) {
    if (fullscreenRecovery && name !== 'start') return
    if (actionLock.current || tabGuard.hasPending()) return
    actionLock.current = true; setActionBusy(true); setError('')
    starting.current = name === 'start'
    try {
      if (name !== 'start') {
        if (pending.current && locked) pending.current = null
        if (!await flushAnswers()) return
      }
      if (!alive.current) return
      const current = dataRef.current
      if (name === 'start' && current?.test.my_admission?.allowed === false) throw new Error('TEST_NOT_ADMITTED')
      const result = await repository.mutate(name, { id: testId, expected_user_id: current?.attempt?.user_id || userId, group_id: groupId, ...(current?.attempt && name !== 'start' ? { attempt_id: current.attempt.id, version: current.attempt.version } : {}), ...(index == null ? {} : { index }), ...(name === 'start' && needsCode ? { access_code: accessCode } : {}), ...(name === 'start' && current?.test.integrity?.level === 'maximum' && !practice ? { integrity_notice: current?.test.integrity?.head_pose ? 'v3' : current?.test.integrity?.snapshots ? 'v2' : 'v1', integrity_camera_ready: integrityReady } : {}) })
      if (name === 'start') setAccessCode('')
      pending.current = null; receive(result); setConfirmFinish(false); setSaveState(pending.current ? 'failed' : 'saved')
    } catch (failure) {
      if (name === 'start') leaveFullscreen()
      setError(teachingTestError(failure))
    }
    finally { starting.current = false; actionLock.current = false; if (alive.current) setActionBusy(false) }
  }
  async function retry() {
    if (actionLock.current || processing.current) return
    setError('')
    try {
      const refreshed = await repository.detail(testId)
      const unsaved = pending.current
      if (unsaved && refreshed.attempt?.status === 'in_progress' && refreshed.attempt.current_question?.id !== unsaved.questionId) {
        setError('Запитання змінилося в іншій вкладці. Вашу незбережену відповідь залишено в полі. Скопіюйте її перед повторним відкриттям роботи.'); setSaveState('failed'); return
      }
      if (refreshed.attempt?.status !== 'in_progress') pending.current = null
      receive(refreshed)
      setSaveState(pending.current ? 'failed' : 'saved')
      if (pending.current) setError('Дані оновлено, вашу відповідь залишено в полі. Натисніть «Повторити збереження».')
    } catch (failure) { setError(teachingTestError(failure)) }
  }
  const inProgress = Boolean(attempt && !terminal)
  const allowExternalLinks = Boolean(test?.allow_external_links)
  const lastQuestion = attempt?.current_index === questionCount - 1
  const navigationBusy = actionBusy || tabGuard.pendingCount > 0 || saveState === 'saving'
  return <TeachingModal wide viewport={inProgress} title={practice ? `Пробне проходження · ${test?.title || 'Тест'}` : qa ? `Тестова спроба · ${test?.title || 'Тест'}` : test?.title || 'Тест'} description={test?.course_title} onClose={requestClose} busy={actionBusy || saveState === 'saving' && !guardScope}>
    <TeachingTestExitGuard active={Boolean(guardScope)} requestLeave={() => requestLeave()} />
    {confirmLeave && <TeachingModal title="Якщо вийду, роботу буде здано" onClose={stayInTest} busy={leaving || Boolean(leaveRequest.current?.confirmed)}>
      <p className="teaching-note">Викладач увімкнув контроль виходу. Перехід в іншу вкладку чи застосунок, тривале згортання браузера автоматично здасть роботу. Якщо зникне лише повний екран, поверніться до нього кнопкою в тесті. Таймер продовжує відлік.</p>
      <p className="teaching-note">Перед виходом надішлемо останню відповідь і дочекаємося підтвердження здачі. Відповіді приймаються лише до завершення їхнього часу. Після здачі повернутися до редагування цієї спроби вже не вийде.</p>
      {leaveRequest.current?.confirmed && (error
        ? <div role="alert" className="teaching-error"><p>{error}</p><p>Сервер ще не підтвердив здачу. Збережені відповіді залишаються у спробі. {exitNeedsAttention ? 'Автоматичні повтори призупинено. Перевірте доступ і повторіть здачу кнопкою нижче.' : 'Залишайтеся у вкладці й повторіть перевірку здачі.'}</p></div>
        : <p role="status" className="teaching-note">Очікуємо підтвердження здачі від сервера. Не закривайте вкладку. Якщо зв’язок перервався, запит буде повторено.</p>)}
      <div className="teaching-test-actions"><TeachingButton disabled={leaving || Boolean(leaveRequest.current?.confirmed)} onClick={stayInTest}>Залишитися в тесті</TeachingButton><TeachingButton primary busy={leaving} onClick={() => void confirmLeaving()}><Send size={16} />{leaveRequest.current?.confirmed ? 'Повторити здачу та вийти' : 'Так, здати роботу та вийти'}</TeachingButton></div>
    </TeachingModal>}
    <div ref={fullscreenRoot} className="teaching-test-screen" data-active={inProgress || undefined}>
    {fullscreenRecovery && inProgress && <div role="alert" className="teaching-test-screen-content">
      <h2>Поверніться до повного екрана</h2>
      <p>Браузер вийшов із повного екрана. Роботу не здано. Запитання приховано, час продовжує відлік.</p>
      <TeachingButton primary onClick={enterFullscreen}><Maximize size={16} />Продовжити в повному екрані</TeachingButton>
    </div>}
    <div hidden={fullscreenRecovery && inProgress} className="teaching-tests teaching-test-screen-content">
      {localTeachingProctoring() && !practice && test?.integrity?.level === 'maximum' && <TeachingIntegrityMonitor test={test} attempt={attempt} owner={attempt?.user_id || userId || ''} repository={repository} onReady={setIntegrityReady}/>}
      {practice && <p className="teaching-note" role="note">Це ваше пробне проходження. Відповіді зберігаються лише в цій вкладці до 24 годин. Оцінки, журнал, бонуси та рейтинг студентів не змінюються.</p>}
      {qa && <p className="teaching-note" role="note">Це тестова спроба в «ооо 1». Відповіді зберігаються на сервері. Опублікований тестовий бал видно тут, окремо від журналу.</p>}
      {test?.is_personal_retake && !practice && <p className="teaching-note" role="note">Повторна спроба №{test.retake_number}. Попередні відповіді залишаються в історії. Після перевірки викладач окремо опублікує цей результат, а в журналі залишиться найкращий опублікований бал.</p>}
      {error && <div role="alert" className="teaching-error"><p>{error}</p><div className="teaching-test-actions">{saveState === 'failed' && !terminal && !locked && <TeachingButton onClick={() => void flushAnswers()}>Повторити збереження</TeachingButton>}<TeachingButton onClick={() => void retry()}><RefreshCw size={14} />Оновити дані тесту</TeachingButton></div></div>}
      {!practice && (answerCopy.error || saveState === 'failed' || terminal || !pending.current && !inFlightAnswer.current && answerCopy.drafts.length > 0) && <TeachingAnswerRecovery copy={answerCopy} canRestore={canRestoreCopy} onRestore={restoreCopy} onDiscard={() => { discardTeachingTestAnswerOutbox(draftOwner, testId); setAnswerCopy(readTeachingTestAnswerOutbox(draftOwner, testId)) }} />}
      {pending.current && pending.current.baseVersion !== attempt?.version && !terminal && !locked && totalLeft !== 0 && <TeachingButton onClick={() => { const draft = pending.current; if (draft && draft.questionId === question?.id) choose(draft.answer) }}>Відновити відповідь у поточне запитання</TeachingButton>}
      {test && !attempt && test.my_admission?.allowed === false ? <section className="teaching-card" role="status"><LockKeyhole size={25} /><h3>Викладач поки не допустив вас до тесту</h3><p className="whitespace-pre-wrap">{test.my_admission.reason || 'Зверніться до викладача, щоб уточнити умови допуску.'}</p><p className="teaching-note">Спробу не розпочато. Після зміни допуску оновіть дані тесту.</p><TeachingButton disabled={actionBusy} onClick={() => void refresh()}><RefreshCw size={15} />Перевірити допуск</TeachingButton></section> : test && !attempt ? <>
        {test.description && <p className="whitespace-pre-wrap text-sm leading-relaxed">{test.description}</p>}
        <div className="teaching-test-rules"><Rule icon={<Clock3 size={20} />} title={`${test.duration_seconds / 60} хвилин на спробу`}>Відлік починається після натискання кнопки початку. Час окремих запитань буде показано під час проходження.</Rule><Rule icon={<LockKeyhole size={20} />} title={practice ? 'Можна пройти ще раз' : test.is_personal_retake ? `Дозволена повторна спроба №${test.retake_number}` : 'Одна особиста спроба'}>{practice ? 'Після завершення можна почати нове пробне проходження. Оновлення сторінки продовжує поточне.' : 'Повторне проходження можливе лише після окремого дозволу викладача. Оновлення сторінки продовжує поточну спробу.'}</Rule><Rule icon={<ArrowLeft size={20} />} title={test.allow_return ? 'Повернення дозволено' : 'Без повернення назад'}>{test.allow_skip ? 'Запитання можна пропускати. ' : 'Перед переходом потрібно відповісти. '}{test.question_timer_policy === 'lock_on_leave' ? 'Після переходу відповідь фіксується.' : 'Таймер відкритого запитання продовжується після переходу.'}</Rule><Rule icon={<ClipboardCheck size={20} />} title={test.restrict_copy ? 'Копіювання тексту обмежено' : 'Копіювання тексту дозволено'}>{practice ? 'Після завершення побачите автоматичний попередній результат. Відкриті відповіді автоматично не оцінюються.' : 'Після завершення відповіді перевірить викладач. Свій результат побачите після публікації балів.'}</Rule>{!practice && test.bonus_percent > 0 && <Rule icon={<Trophy size={20} />} title={`До ${test.bonus_points} бонусних балів`}>Бонус для найкращих {test.bonus_percent}% за результатом і швидкістю. Підсумок не перевищує {test.max_points} балів.</Rule>}</div>
        <p className="teaching-note">Запитань {test.question_count} · до {test.max_points} балів. {practice ? 'Пробне проходження доступне незалежно від строку публікації тесту.' : `Доступ з ${teachingDate(test.opens_at, true)} до ${teachingDate(test.closes_at, true)} за Києвом. Після завершення строку доступу робота закривається.`}</p>
        {test.restrict_tab_switch && <p className="teaching-error" role="note"><strong>Перший вихід із вкладки автоматично здає роботу.</strong> Не переходьте в іншу вкладку чи застосунок і не згортайте браузер. Короткий технічний перехід до 1,5 секунди не здає роботу. Якщо браузер втратить повний екран, запитання буде приховано до повернення. Після оновлення відновлюються збережені відповіді й початковий таймер. Перед виходом кнопкою Xelay буде підтвердження. Таймер не зупиняється.</p>}
        {allowExternalLinks && <p className="teaching-note">Викладач дозволив зовнішні посилання. Вони відкриваються в новій вкладці, а таймер продовжує відлік.{test.restrict_tab_switch && ' Контроль виходів застосовується і до цих переходів.'}</p>}
        {test.discourage_capture && <p className="teaching-note">Під час тесту на запитаннях буде позначка вашої спроби.</p>}
        {!practice && !qa && <p className="teaching-note">Спроба закріплюється за цим браузером і сеансом входу. При обриві зв’язку відповіді залишаються на пристрої. Таймер продовжується. Відповіді, що надійдуть після завершення часу, не зараховуються автоматично.</p>}
        {localTeachingProctoring() && test.testing_mode === 'exam' && !practice && <p className="teaching-note">Екзаменаційний режим. Для початку й продовження потрібен Safe Exam Browser для Windows з конфігурацією викладача.</p>}
        {needsCode && <TeachingField label="Код від викладача"><input className={teachingInput} type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={8} value={accessCode} onChange={event => setAccessCode(event.target.value.toUpperCase().replace(/[^0-9A-F]/g, ''))} /></TeachingField>}
        <label className="teaching-check"><input type="checkbox" checked={rulesAccepted} onChange={event => setRulesAccepted(event.target.checked)} />Я прочитав правила та готовий розпочати</label>
        <TeachingButton primary busy={actionBusy} disabled={(localTeachingProctoring() && !practice && test.integrity?.level === 'maximum' && !integrityReady) || !rulesAccepted || (needsCode && accessCode.length !== 8) || now < new Date(test.opens_at).getTime() || now >= new Date(test.closes_at).getTime() || test.status !== 'published'} onClick={() => { if (actionLock.current) return; enterFullscreen(); void action('start') }}><Play size={16} />{practice ? 'Почати пробне проходження' : 'Почати тест'}</TeachingButton>
      </> : test && attempt && terminal ? <section className="teaching-test-submitted" aria-label={practice ? 'Результат пробного проходження' : 'Підтвердження здачі роботи'} role="status">
        {!practice && attempt.integrity_summary && <TeachingIntegrityReport testId={attempt.test_id} attemptId={attempt.id} userId={attempt.user_id} repository={repository}/>}
        <span className="teaching-test-receipt-icon"><CheckCircle2 size={38} /></span>
        <p className="teaching-test-receipt-eyebrow">{practice ? 'Лише для вас' : 'Відповіді отримано'}</p>
        <h3>{practice ? 'Пробне проходження завершено' : 'Роботу здано'}</h3>
        {attempt.completion_reason === 'tab_switch' && <p className="teaching-note">Роботу здано після виходу з тесту за умовами викладача.</p>}
        <p className="teaching-test-receipt-description">{practice ? 'Це тренувальний результат. У журналі та рейтингу студентів нічого не змінено.' : qa ? attempt.grade_published_at ? 'Тестовий бал опубліковано для цього акаунта.' : 'Спробу збережено. Опублікуйте тестовий бал після перевірки.' : attempt.grade_published_at ? attempt.published_absent ? 'У журналі опубліковано позначку відсутності.' : 'Викладач перевірив роботу й опублікував результат.' : 'Викладач перевірить відповіді та опублікує ваш результат. Статус роботи збережено у групі.'}</p>
        <dl className="teaching-test-receipt-details">
          <div><dt>{practice ? 'Завершено' : 'Здано'}</dt><dd>{teachingDate(attempt.submitted_at, true)}</dd></div>
          <div><dt>{practice ? 'Автоматичний результат' : 'Стан'}</dt><dd>{practice ? `${attempt.practice_score ?? attempt.auto_score ?? 0} із ${test.max_points}` : attempt.grade_published_at ? 'Результат опубліковано' : 'Очікує перевірки'}</dd></div>
          {attempt.grade_published_at && <div><dt>{qa ? 'Ваш тестовий бал' : 'Ваш результат'}</dt><dd>{attempt.published_absent ? 'Н · відсутність' : `${attempt.published_score ?? '—'} із ${test.max_points}`}</dd></div>}
        </dl>
        {attempt.published_comment && <p className="teaching-note">{attempt.published_comment}</p>}
        {test.is_personal_retake && test.retake_published_at && <p className="teaching-note">Результат цієї спроби: {test.retake_published_score ?? attempt.published_score ?? '—'} із {test.max_points}. Найкращий опублікований бал у журналі: {test.retake_best_published_score ?? '—'}.</p>}
        {detail?.attempt_history && detail.attempt_history.some(previous => previous.id !== attempt.id) && <details className="teaching-test-section"><summary>Історія ваших спроб</summary>{detail.attempt_history.filter(previous => previous.id !== attempt.id).map((previous, index) => <article className="teaching-card" key={previous.id}><strong>Спроба №{previous.retake_number || previous.attempt_number || index + 1}</strong><p>{previous.variant_title ? `Варіант ${previous.variant_number || ''} · ${previous.variant_title}` : 'Варіант за умовами викладача'}</p><p>{previous.status === 'submitted' ? `Здано ${teachingDate(previous.submitted_at, true)}` : 'Спробу розпочато'}</p><p>{previous.grade_published_at ? previous.published_absent ? 'Опубліковано «Н»' : `Опублікований результат цієї спроби: ${previous.published_score ?? '—'} із ${test.max_points}` : 'Результат цієї спроби ще не опубліковано'}</p></article>)}</details>}
        {attempt.published_rubrics?.map(mark => <section key={mark.question_id} className="teaching-test-section"><h4>{mark.text}</h4><TeachingRubricAssessment rubric={mark.rubric} value={mark.levels} maximum={mark.maximum} disabled /></section>)}
        {practice && attempt.requires_manual_review && <p className="teaching-note">У тесті є відкриті відповіді. Їхні бали не включені в автоматичний результат: такі відповіді потребують перевірки викладачем.</p>}
        <div className="teaching-test-actions">{practice && <TeachingButton primary onClick={onRestart}><RefreshCw size={16} />Пройти ще раз</TeachingButton>}<TeachingButton primary={!practice} onClick={onClose}>{practice ? 'Закрити' : typeof window !== 'undefined' && window.location?.pathname === '/exam' ? 'Завершити роботу' : 'Повернутися до групи'}<ArrowRight size={16} /></TeachingButton></div>
      </section> : test && attempt && question ? <>
        <header className="teaching-test-screen-header">
          <div className="teaching-test-clockbar">
            <div className="teaching-test-screen-title"><span>{practice ? 'ПРОБНЕ ПРОХОДЖЕННЯ' : test.course_title || 'ТЕСТ XELAY'}</span><strong>{test.title}</strong></div>
            <div><Clock3 size={19} aria-hidden="true" /><span>На тест</span><strong data-urgent={totalLeft !== null && totalLeft < 60}>{clock(totalLeft || 0)}</strong></div>
            {questionLeft !== null && <div><span>На запитання</span><strong data-urgent={questionLeft < 10}>{clock(questionLeft)}</strong></div>}
            {!nativeFullscreen && <button type="button" className="teaching-icon-button" onClick={enterFullscreen} aria-label="Розгорнути на весь екран" title="Розгорнути на весь екран"><Maximize size={17} /></button>}
          </div>
          <div className="teaching-test-screen-progress"><span>Запитання {attempt.current_index + 1} з {questionCount}</span><span>Відповіли на {answeredCount} з {questionCount}</span><div className="teaching-test-progress" role="progressbar" aria-label="Збережені відповіді" aria-valuenow={answeredCount} aria-valuemin={0} aria-valuemax={questionCount}><span style={{ width: `${answeredCount / questionCount * 100}%` }} /></div></div>
          {!lastQuestion && !confirmFinish && <button type="button" className="teaching-test-early-submit" disabled={navigationBusy} onClick={() => setConfirmFinish(true)}>{practice ? 'Завершити пробне проходження достроково' : 'Здати роботу достроково'}</button>}
        </header>
        {test.restrict_tab_switch && tabGuard.pendingCount > 0 && <div role="alert" className="teaching-error">{exitNeedsAttention ? 'Сервер відхилив здачу. Перевірте повідомлення нижче; збережені відповіді залишаються у спробі.' : 'Вихід із тесту зафіксовано. Зберігаємо останню відповідь і здаємо роботу. Залишайтеся у вкладці до підтвердження.'}<TeachingButton onClick={() => void retryExit()}>Перевірити здачу</TeachingButton></div>}
        <section className="teaching-test-question" data-integrity-texture={test.integrity?.experimental_render || undefined} data-capture-deterrent={test.discourage_capture || undefined} data-restrict-copy={test.restrict_copy} onCopy={event => { if (test.restrict_copy) event.preventDefault() }} onContextMenu={event => { if (test.restrict_copy) event.preventDefault() }} onKeyDown={event => { if (test.restrict_copy && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') event.preventDefault() }}>
          {test.discourage_capture && <div className="teaching-test-watermark" data-integrity={Boolean(attempt.integrity_summary)} aria-hidden="true">{[0, 1, 2, 3, 4, 5].map(index => <span key={index}>{attempt.integrity_summary ? `Xelay · ${attempt.integrity_summary.watermark} · ${test.id.slice(-8)} · ${attempt.id.slice(-8)} · ${new Date(now).toISOString().slice(11, 16)}` : formatTeachingTestWatermark(attempt)}</span>)}</div>}
          <span className="teaching-badge">Вага запитання · {question.points}</span><h3>{question.kind === 'cloze' ? 'Заповніть пропуски в тексті' : <TeachingTestContent text={question.text} allowExternalLinks={allowExternalLinks} />}</h3>
          <TeachingTestQuestionImages key={`images:${question.id}`} images={question.images} eager />
          {locked && <p className="teaching-note mb-4">{questionExpired ? 'Час запитання завершився. Збережена відповідь зафіксована, можна перейти далі.' : 'Відповідь зафіксована за правилами тесту.'}</p>}
          <QuestionAnswer key={`answer:${question.id}`} question={question} answer={answer} disabled={locked || actionBusy || tabGuard.pendingCount > 0 || totalLeft === 0} allowExternalLinks={allowExternalLinks} onChange={choose} />
        </section>
        <p role="status" className="teaching-test-status">{saveState === 'saving' ? 'Зберігаємо відповідь…' : saveState === 'failed' ? 'Збереження потребує перевірки' : <><Check size={14} />Відповіді збережено</>}</p>
        {confirmFinish ? <div className="teaching-test-confirm teaching-test-submit-confirm">
          <h4>{practice ? 'Завершити пробне проходження?' : 'Здати роботу?'}</h4>
          <p>Збережено відповідей {answeredCount} із {questionCount}. {answeredCount < questionCount && `Без відповіді залишилось ${questionCount - answeredCount}. `}{practice ? 'Після завершення побачите тренувальний результат.' : 'Після здачі відповіді будуть зафіксовані.'}</p>
          <div className="teaching-test-actions"><TeachingButton disabled={actionBusy} onClick={() => setConfirmFinish(false)}>Продовжити роботу</TeachingButton><TeachingButton primary busy={actionBusy} disabled={navigationBusy} onClick={() => void action('finish')}><Send size={16} />{practice ? 'Так, завершити пробне проходження' : 'Так, здати роботу'}</TeachingButton></div>
        </div> : <div className="teaching-test-navigation">
          {test.allow_return && attempt.current_index > 0 && <TeachingButton disabled={navigationBusy} onClick={() => void action('navigate', attempt.current_index - 1)}><ArrowLeft size={15} />Назад</TeachingButton>}
          <div className="teaching-test-next-action">
            {lastQuestion ? <TeachingButton primary disabled={navigationBusy} onClick={() => setConfirmFinish(true)}><Send size={17} />{practice ? 'Завершити пробне проходження' : 'Перейти до здачі роботи'}</TeachingButton>
              : <TeachingButton primary disabled={navigationBusy || !test.allow_skip && !hasAnswer(answer) && !locked} onClick={() => void action('navigate', attempt.current_index + 1)}>{test.allow_skip && !hasAnswer(answer) && !locked ? 'Пропустити' : 'Далі'}<ArrowRight size={15} /></TeachingButton>}
          </div>
        </div>}
      </> : !error && <p className="teaching-note">Робота зараз недоступна. Оновіть дані або зверніться до викладача.</p>}
    </div>
    </div>
  </TeachingModal>
}

function Rule({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) { return <div className="teaching-test-rule">{icon}<div><strong>{title}</strong><p>{children}</p></div></div> }

function AnswerOption({ option, marker, pressed, disabled, allowExternalLinks, onChoose }: {
  option: TeachingTestOption; marker: string; pressed: boolean; disabled: boolean; allowExternalLinks: boolean; onChoose: () => void
}) {
  return <div className="teaching-test-answer-card" data-pressed={pressed} data-disabled={disabled}>
    <span className="teaching-test-answer-marker" aria-hidden="true">{pressed ? <Check size={17} /> : marker}</span>
    <div className="teaching-test-answer-content">
      {option.text && <TeachingTestContent text={option.text} allowExternalLinks={allowExternalLinks} />}
      <TeachingTestQuestionImages images={option.images} eager compact />
    </div>
    <button type="button" className="teaching-test-answer-hit" aria-label={`Варіант ${marker} · ${option.text || option.images?.[0]?.alt || 'Зображення'}`} aria-pressed={pressed} disabled={disabled} onClick={onChoose} />
  </div>
}

function QuestionAnswer({ question, answer, disabled, allowExternalLinks, onChange }: { question: TeachingTestQuestion; answer?: Answer; disabled: boolean; allowExternalLinks: boolean; onChange: (answer: Answer) => void }) {
  const [selected, setSelected] = useState('')
  const [dragged, setDragged] = useState('')
  if (question.kind === 'multiple') {
    const checked = Array.isArray(answer) ? answer : []
    return <><p className="mb-3 text-xs text-muted-foreground">Оберіть усі правильні відповіді.</p><div className="teaching-test-options">{question.options.map((option, index) => <AnswerOption key={option.id} option={option} marker={String.fromCharCode(65 + index)} disabled={disabled} allowExternalLinks={allowExternalLinks} pressed={checked.includes(option.id)} onChoose={() => onChange(checked.includes(option.id) ? checked.filter(id => id !== option.id) : [...checked, option.id])} />)}</div></>
  }
  if (['short_text', 'numerical', 'calculated'].includes(question.kind)) return <TeachingField label={question.kind === 'short_text' ? 'Ваша відповідь' : 'Ваш числовий результат'} hint={question.kind === 'short_text' ? 'Впишіть коротку відповідь.' : 'Введіть число. Для дробової частини можна використати кому або крапку.'}><input className={teachingInput} type="text" inputMode={question.kind === 'short_text' ? 'text' : 'decimal'} maxLength={question.kind === 'short_text' ? 2000 : 100} disabled={disabled} value={typeof answer === 'string' ? answer : ''} autoComplete="off" onChange={event => onChange(event.target.value)} /></TeachingField>
  if (question.kind === 'essay') return <><TeachingField label="Ваша розгорнута відповідь" hint="Відповідь перевірить викладач. Вона зберігається під час введення."><textarea className={teachingInput} rows={9} maxLength={10000} disabled={disabled} value={typeof answer === 'string' ? answer : ''} onChange={event => onChange(event.target.value)} /></TeachingField><p className="text-xs text-muted-foreground">{typeof answer === 'string' ? answer.length : 0} із 10 000 символів</p></>
  if (question.kind === 'cloze') {
    const values = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : {}
    const parts = question.text.split(/(\{\{[A-Za-z0-9_-]+\}\})/g)
    let gapIndex = 0
    return <div className="teaching-cloze-answer">{parts.map((part, index) => { const match = /^\{\{([A-Za-z0-9_-]+)\}\}$/.exec(part); if (!match) return <TeachingTestContent key={index} text={part} allowExternalLinks={allowExternalLinks} />; const id = match[1]; const number = ++gapIndex; return <input key={index} aria-label={`Пропуск ${number}`} className={teachingInput} type="text" maxLength={2000} autoComplete="off" disabled={disabled} value={values[id] || ''} onChange={event => onChange({ ...values, [id]: event.target.value })} /> })}</div>
  }
  if (question.kind === 'choice' || question.kind === 'boolean') return <div className="teaching-test-options">{question.options.map((option, index) => <AnswerOption key={option.id} option={option} marker={question.kind === 'boolean' ? option.id === 'true' ? '✓' : '×' : String.fromCharCode(65 + index)} disabled={disabled} allowExternalLinks={allowExternalLinks} pressed={answer === option.id} onChoose={() => onChange(option.id)} />)}</div>
  if (question.kind === 'sequence_select') {
    const order = Array.isArray(answer) ? answer : []
    const count = question.selection_count
    if (!Number.isInteger(count) || !count || count >= question.options.length) return <p role="alert" className="teaching-error">Умови запитання неповні. Оновіть дані тесту.</p>
    const place = (id: string, target = order.length) => {
      if (disabled || !question.options.some(option => option.id === id) || (!order.includes(id) && order.length >= count)) return
      const next = order.filter(item => item !== id)
      next.splice(target, 0, id)
      onChange(next)
      setDragged('')
    }
    const remove = (id: string) => {
      if (!disabled) onChange(order.filter(item => item !== id))
      setDragged('')
    }
    const startDrag = (id: string, event: DragEvent) => {
      setDragged(id)
      event.dataTransfer.setData('text/x-xelay-option', id)
    }
    return <div className="teaching-sequence-select">
      <p className="mb-3 text-sm">Оберіть {count} із {question.options.length} елементів і розташуйте їх у правильному порядку. Решта елементів зайві.</p>
      <section aria-label="Доступні елементи" onDragOver={event => { if (!disabled) event.preventDefault() }} onDrop={event => { event.preventDefault(); if (dragged) remove(dragged) }}>
        <h4 className="mb-2 text-sm font-semibold">Доступні елементи</h4>
        <div className="teaching-test-sequence">{question.options.filter(option => !order.includes(option.id)).map(option => <div key={option.id} className="teaching-test-sequence-row" draggable={!disabled && order.length < count} onDragStart={event => startDrag(option.id, event)}>
          <p><TeachingTestContent text={option.text} allowExternalLinks={allowExternalLinks} /></p>
          <TeachingButton disabled={disabled || order.length >= count} onClick={() => place(option.id)}>Додати<span className="sr-only"> {option.text}</span></TeachingButton>
        </div>)}</div>
      </section>
      <section className="mt-4" aria-label="Ваша послідовність" onDragOver={event => { if (!disabled) event.preventDefault() }} onDrop={event => { event.preventDefault(); if (dragged) place(dragged) }}>
        <h4 className="mb-2 text-sm font-semibold">Ваша послідовність · {order.length} із {count}</h4>
        {!order.length && <p className="teaching-note">Додайте потрібні елементи кнопкою або перетягніть їх сюди.</p>}
        <div className="teaching-test-sequence">{order.map((id, index) => <div key={id} className="teaching-test-sequence-row teaching-sequence-select-row" draggable={!disabled} onDragStart={event => startDrag(id, event)}
          onDragOver={event => { if (!disabled) event.preventDefault() }} onDrop={event => { event.preventDefault(); event.stopPropagation(); if (dragged) place(dragged, index) }}>
          <span>{index + 1}</span><p><TeachingTestContent text={question.options.find(option => option.id === id)?.text || ''} allowExternalLinks={allowExternalLinks} /></p>
          <div>
            <button type="button" className="teaching-icon-button" aria-label={`Елемент ${index + 1} вище`} disabled={disabled || index === 0} onClick={() => place(id, index - 1)}><ArrowUp size={16} /></button>
            <button type="button" className="teaching-icon-button" aria-label={`Елемент ${index + 1} нижче`} disabled={disabled || index === order.length - 1} onClick={() => place(id, index + 1)}><ArrowDown size={16} /></button>
            <button type="button" className="teaching-icon-button" aria-label={`Прибрати елемент ${index + 1}`} disabled={disabled} onClick={() => remove(id)}><Undo2 size={16} /></button>
          </div>
        </div>)}</div>
      </section>
      <p className="mt-3 text-xs text-muted-foreground">На телефоні використовуйте «Додати», стрілки та кнопку повернення елемента.</p>
    </div>
  }
  if (question.kind === 'sequence') {
    const order = Array.isArray(answer) ? answer : question.options.map(option => option.id)
    const move = (id: string, target: number) => { const next = order.filter(item => item !== id); next.splice(target, 0, id); onChange(next) }
    return <><p className="mb-3 text-xs text-muted-foreground">Перетягніть елементи або скористайтеся стрілками. Якщо поточний порядок підходить, збережіть його кнопкою.</p><div className="teaching-test-sequence">{order.map((id, index) => <div className="teaching-test-sequence-row" key={id} draggable={!disabled} onDragStart={event => { setDragged(id); event.dataTransfer.setData('text/x-xelay-option', id) }} onDragOver={event => { if (!disabled) event.preventDefault() }} onDrop={event => { event.preventDefault(); if (!disabled && dragged && order.includes(dragged)) move(dragged, index); setDragged('') }}><GripVertical size={16} aria-hidden="true" /><span>{index + 1}</span><p><TeachingTestContent text={question.options.find(option => option.id === id)?.text || ''} allowExternalLinks={allowExternalLinks} /></p><div><button type="button" className="teaching-icon-button" disabled={disabled || !index} aria-label={`Елемент ${index + 1} вище`} onClick={() => move(id, index - 1)}><ArrowUp size={16} /></button><button type="button" className="teaching-icon-button" disabled={disabled || index === order.length - 1} aria-label={`Елемент ${index + 1} нижче`} onClick={() => move(id, index + 1)}><ArrowDown size={16} /></button></div></div>)}</div><div className="teaching-test-actions"><TeachingButton disabled={disabled} onClick={() => onChange(order)}><Check size={15} />Зберегти поточний порядок</TeachingButton></div></>
  }
  const placements = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : {}
  const place = (id: string, bucket: string) => { if (disabled || !question.options.some(option => option.id === id)) return; onChange({ ...placements, [id]: bucket }); setSelected(''); setDragged('') }
  const chip = (option: TeachingTestOption) => <div key={option.id} className="teaching-test-chip teaching-test-rich-chip" data-pressed={selected === option.id} draggable={!disabled} onDragStart={event => { setDragged(option.id); event.dataTransfer.setData('text/x-xelay-option', option.id) }}>
    <GripVertical size={14} aria-hidden="true" /><TeachingTestContent text={option.text} allowExternalLinks={allowExternalLinks} />
    <button type="button" className="teaching-test-answer-hit" aria-label={option.text} aria-pressed={selected === option.id} disabled={disabled} onClick={() => setSelected(current => current === option.id ? '' : option.id)} />
  </div>
  return <><p className="mb-3 text-xs text-muted-foreground">Перетягніть елемент у категорію. На телефоні натисніть на елемент, потім на назву категорії.</p><div className="teaching-test-chip-list">{question.options.filter(option => !placements[option.id]).map(chip)}</div>{selected && placements[selected] && <TeachingButton disabled={disabled} onClick={() => { const next = { ...placements }; delete next[selected]; onChange(next); setSelected('') }}><Undo2 size={14} />Повернути вибраний елемент</TeachingButton>}<div className="teaching-test-buckets">{question.buckets.map(bucket => <section className="teaching-test-bucket" key={bucket.id} onDragOver={event => { if (!disabled) event.preventDefault() }} onDrop={event => { event.preventDefault(); if (dragged) place(dragged, bucket.id) }}><h4><button type="button" className="w-full rounded-md py-2 text-left" disabled={disabled || !selected} onClick={() => place(selected, bucket.id)} aria-label={`Розмістити вибраний елемент у категорії ${bucket.text}`}>{bucket.text}{selected && <span className="ml-2 text-xs text-primary">Розмістити сюди</span>}</button></h4><div className="teaching-test-chip-list">{question.options.filter(option => placements[option.id] === bucket.id).map(chip)}</div></section>)}</div></>
}

export function TeachingScopedTestRunner(props: { repository: TeachingTestSessionRepository; initialDetail: TeachingTestDetail; testId: string; groupId: string; userId: string; onClose: () => void }) {
  const [detail, setDetail] = useState(props.initialDetail)
  return <TeachingTestSingleTab scope={props.userId + ':' + props.testId} onClose={props.onClose} onAcquired={async () => { setDetail(await props.repository.detail(props.testId)) }}>
    <TeachingTestSession {...props} initialDetail={detail} onRestart={() => {}} />
  </TeachingTestSingleTab>
}
