import { INTEGRITY_STATUS } from '../../lib/teachingIntegrity'
import { TeachingIntegrityReport } from './TeachingIntegrityReport'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Archive, ArchiveRestore, CheckCircle2, ChevronDown, ClipboardCheck, Clock3, Download, Eye, FileCheck2, History, Pencil, Play, Plus, RefreshCw, Save, Search, Trophy } from 'lucide-react'
import { teachingDate, type TeachingRepository, type TeachingSnapshot } from '../../lib/teaching'
import { formatTeachingTestWatermark, teachingTestError, type TeachingTest, type TeachingTestAttempt, type TeachingTestDetail, type TeachingTestQuestion, type TeachingTestRepository } from '../../lib/teachingTests'
import { TeachingTestBuilder, TEST_QUESTION_LABELS } from './TeachingTestBuilder'
import { TeachingPublishedTestEditor } from './TeachingPublishedTestEditor'
import { TeachingButton, TeachingEmpty, TeachingField, TeachingModal, TeachingSectionHelp, teachingInput } from './TeachingUI'
import './teaching-tests.css'
import './teaching-test-review.css'
import { TeachingQuestionBank } from './TeachingQuestionBank'
import { TeachingRubricAssessment } from './TeachingRubrics'
import { teachingRubricScore, type TeachingRubricLevels } from '../../lib/teachingRubrics'
import { TeachingTestOverrides } from './TeachingTestOverrides'
import { TeachingTestRunner } from './TeachingTestRunner'
import { TeachingTestAccessCodeDialog } from './TeachingTestAccessCode'
import { TeachingTestQuestionImages } from './TeachingTestQuestionImages'
import { TeachingTestContent } from './TeachingTestContent'
import { teachingReviewRelatedAttempts, teachingReviewActiveAttempts, teachingReviewReadyAt, teachingReviewServerNow } from '../../lib/teachingTestReviewState'
import { downloadTeachingTestReport, formatTeachingTestAnswer, teachingTestCorrectAnswer, teachingTestReportResultStatus, teachingTestVariantLabel, TEACHING_TEST_REPORTS, type TeachingTestReportId } from '../../lib/teachingTestReports'
import { teachingTestArchiveEligible, type TeachingTestArchiveRepository } from '../../lib/teachingTestArchive'
import { useTeachingTestArchive } from './useTeachingTestArchive'

export type TeachingTestJournalTarget = { courseId: string; groupId: string; title: string; grades: { id: string; version: number }[] }
type ArchivedPublication = { courseId: string; parentTitle: string; revision: NonNullable<TeachingTest['previous_revisions']>[number] }

// Only an identity placeholder for the loading review. Its original questions,
// permissions and attempts always come from detail(revision.id), never its successor.
function archivedPublicationReference({ courseId, revision }: ArchivedPublication): TeachingTest {
  return { id: revision.id, course_id: courseId, title: revision.title, description: '', status: revision.status, opens_at: revision.opens_at, closes_at: revision.closes_at,
    duration_seconds: 0, max_points: revision.max_points, category: '', journal_date: '', work_type: '', allow_skip: false, allow_return: false,
    question_timer_policy: 'continue', restrict_copy: true, bonus_percent: 0, bonus_points: 0, targets: [], questions: [], question_count: 0, version: 0,
    has_attempts: revision.attempts > 0, results_finalized_at: null, review_revision: 0, approved_revision: null, can_edit: false, can_review: false, can_republish: false }
}

export function TeachingTests({ snapshot, repository, teachingRepository, archiveRepository, userId, groupId, readonly = false, onOpenJournal, onRefresh, focusedTestId, onTestFocusHandled }: {
  snapshot: TeachingSnapshot; repository: TeachingTestRepository; teachingRepository: TeachingRepository; userId: string; groupId?: string; readonly?: boolean
  archiveRepository?: TeachingTestArchiveRepository
  onOpenJournal?: (target?: TeachingTestJournalTarget) => void; onRefresh?: () => Promise<void>
  focusedTestId?: string; onTestFocusHandled?: (testId: string) => void
}) {
  const [tests, setTests] = useState<TeachingTest[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [editing, setEditing] = useState<TeachingTest | 'new' | null>(null), [viewing, setViewing] = useState<TeachingTest | null>(null), [message, setMessage] = useState('')
  const [retake, setRetake] = useState<TeachingTest | null>(null)
  const [publicationEditing, setPublicationEditing] = useState<TeachingTest | null>(null)
  const [bankOpen, setBankOpen] = useState(false)
  const [overrides, setOverrides] = useState<TeachingTest | null>(null)
  const [running, setRunning] = useState<{ test: TeachingTest; qa: boolean } | null>(null)
  const [accessCodeTest, setAccessCodeTest] = useState<TeachingTest | null>(null)
  const focusedTestCard = useRef<HTMLElement>(null)
  const scope = `${userId}:${snapshot.course.id}:${groupId || ''}`
  const currentScope = useRef(scope); currentScope.current = scope
  const permissions = snapshot.groups.find(group => group.group_id === groupId)?.permissions || snapshot.course.permissions
  const canCreate = !readonly && !snapshot.course.archived_at && permissions.includes('assignments') && permissions.includes('grades')
  const canManageArchive = !readonly && (permissions.includes('assignments') || permissions.includes('grades'))
  const archive = useTeachingTestArchive({ userId, courseId: snapshot.course.id, groupId, enabled: canManageArchive, repository: archiveRepository })
  const archiveScope = archive.scopeId
  const currentArchiveScope = useRef(archiveScope); currentArchiveScope.current = archiveScope
  const [archiveSelection, setArchiveSelection] = useState({ scope: archiveScope, view: 'current' as 'current' | 'archive' })
  const archiveView = canManageArchive && archiveSelection.scope === archiveScope ? archiveSelection.view : 'current'
  const [archiveConfirmation, setArchiveConfirmation] = useState<{ scope: string; test: Pick<TeachingTest, 'id' | 'title'>; archived: boolean; historical?: boolean } | null>(null)
  const archivedIds = new Set(archive.data?.items.filter(item => item.archivedAt).map(item => item.testId))
  const visibleTests = tests.filter(test => archiveView === 'archive' ? archivedIds.has(test.id) : !archivedIds.has(test.id))
  const currentTestIds = new Set(tests.map(test => test.id)), previousArchived = new Map<string, ArchivedPublication>()
  for (const parent of tests) for (const revision of parent.previous_revisions || []) {
    if (archivedIds.has(revision.id) && !currentTestIds.has(revision.id)) previousArchived.set(revision.id, { courseId: parent.course_id, parentTitle: parent.title, revision })
  }
  const currentArchivedCount = tests.filter(test => archivedIds.has(test.id)).length
  const archivedCount = currentArchivedCount + previousArchived.size
  const visiblePrevious = archiveView === 'archive' ? [...previousArchived.values()] : []
  const canArchiveNew = canManageArchive && !snapshot.course.archived_at && archive.data?.canArchive === true
  const testLoadRevision = useRef(0)
  const load = useCallback(async () => {
    const captured = scope, revision = ++testLoadRevision.current
    const current = () => currentScope.current === captured && currentArchiveScope.current === archiveScope && testLoadRevision.current === revision
    setLoading(true); setError('')
    try { const data = await repository.list(snapshot.course.id, groupId); if (current()) setTests(data.tests.filter(test => !test.is_personal_retake)) }
    catch (failure) { if (current()) setError(teachingTestError(failure)) }
    finally { if (current()) setLoading(false) }
  }, [repository, snapshot.course.id, groupId, scope, archiveScope])
  useEffect(() => { setTests([]); setEditing(null); setRetake(null); setPublicationEditing(null); setViewing(null); setBankOpen(false); setOverrides(null); setRunning(null); setAccessCodeTest(null); setMessage(''); setArchiveConfirmation(null); setArchiveSelection({ scope: archiveScope, view: 'current' }); void load() }, [load, archiveScope])
  useEffect(() => {
    if (!focusedTestId || loading || error) return
    const test = tests.find(test => test.id === focusedTestId)
    if (!test) setMessage('Пов’язаний тест недоступний у цій групі. Поверніться до модуля та оберіть інший тест.')
    else if (canCreate && test.can_republish === true) setPublicationEditing(test)
    else if (canCreate && test.status === 'draft' && test.can_edit !== false && !test.has_attempts) setEditing(test)
    else focusedTestCard.current?.focus()
    onTestFocusHandled?.(focusedTestId)
  }, [focusedTestId, loading, error, tests, canCreate, onTestFocusHandled])
  async function saved(detail: TeachingTestDetail) { setEditing(null); setRetake(null); setMessage(detail.test.status === 'published' ? 'Тест опубліковано для вибраних отримувачів.' : 'Чернетку тесту збережено.'); await load(); if (detail.test.status === 'published') await onRefresh?.() }
  async function republished(detail: TeachingTestDetail) {
    setPublicationEditing(null)
    const receipt = detail.republish_result
    setMessage(receipt ? `Зміни опубліковано. Нових повторних спроб: ${receipt.created_retakes}. Продовжено поточних спроб: ${receipt.extended_active_attempts}.${receipt.new_grade_columns ? ` Нових колонок журналу: ${receipt.new_grade_columns}. Попередні оцінки збережено.` : ' Попередні відповіді та оцінки збережено.'}` : 'Зміни тесту опубліковано.')
    await load(); await onRefresh?.()
  }
  async function confirmArchive() {
    const confirmation = archiveConfirmation
    if (!confirmation || confirmation.scope !== currentArchiveScope.current) return
    if (await archive.change(confirmation.test.id, confirmation.archived) && currentArchiveScope.current === confirmation.scope) {
      setArchiveConfirmation(null)
      setMessage(confirmation.archived ? 'Тест у вашому архіві. Відповіді, спроби та оцінки збережені.' : confirmation.historical ? 'Попередню публікацію прибрано з архіву. Вона залишається в історії тесту.' : 'Тест повернуто до вашого робочого списку.')
    }
  }
  return <section className="teaching-tests">
    {canCreate && <div data-teaching-guide="test-bank" className="teaching-test-actions"><TeachingButton onClick={() => setBankOpen(true)}>Банк запитань та імпорт тестів</TeachingButton></div>}
    {bankOpen && canCreate && <TeachingQuestionBank courseId={snapshot.course.id} userId={userId} onClose={() => setBankOpen(false)} />}
    {overrides && canCreate && <TeachingTestOverrides test={overrides} snapshot={snapshot} repository={repository} userId={userId} onClose={() => setOverrides(null)} onSaved={detail => { setOverrides(detail.test); void load() }} onReviewRetake={source => { if (currentScope.current !== scope) return; setOverrides(null); setViewing(source) }} />}
    {accessCodeTest && canCreate && <TeachingTestAccessCodeDialog key={`${scope}:${accessCodeTest.id}`} repository={repository} testId={accessCodeTest.id} userId={userId} onClose={() => setAccessCodeTest(null)} />}
    <div data-teaching-guide="test-heading" className="teaching-test-heading"><div><h2>Тести</h2><p>Контрольні та заліки з таймером, різними типами запитань і перевіркою результатів перед публікацією балів.</p></div><div className="teaching-test-actions">{canCreate && <TeachingButton primary onClick={() => setEditing('new')}><Plus size={16} />Створити тест</TeachingButton>}<TeachingButton disabled={loading || Boolean(archive.busyId)} onClick={() => { void load(); void archive.reload() }}><RefreshCw size={15} />Оновити</TeachingButton></div></div>
    {canManageArchive && <div className="teaching-test-archive-toolbar">
      <nav className="teaching-test-archive-nav" aria-label="Робочий список і особистий архів тестів"><button type="button" aria-pressed={archiveView === 'current'} disabled={Boolean(archive.busyId)} onClick={() => setArchiveSelection({ scope: archiveScope, view: 'current' })}><ClipboardCheck size={16} />Робочий список<span>{tests.length - currentArchivedCount}</span></button><button type="button" aria-pressed={archiveView === 'archive'} disabled={Boolean(archive.busyId)} onClick={() => setArchiveSelection({ scope: archiveScope, view: 'archive' })}><Archive size={16} />Архів<span>{archivedCount}</span></button></nav>
      <p>Ваш порядок у тестах. Спроби й оцінки залишаються на місці.</p>
      {archive.loading && <small role="status">Оновлюємо особистий архів…</small>}
      {archive.error && <div className="teaching-test-archive-warning" role="status"><p>{archive.error}</p><button type="button" disabled={archive.loading || Boolean(archive.busyId)} onClick={() => void archive.reload()}>Оновити архів</button></div>}
      {archive.data && !archive.data.canArchive && <small>Нові тести можна переносити до архіву зі Стартом, Плюсом або Максом для викладачів. Раніше збережений архів доступний і після завершення підписки.</small>}
    </div>}
    {message && <p className="teaching-note" role="status">{message}</p>}
    {error && <p className="teaching-error" role="alert">{error}</p>}
    {loading ? <p role="status" className="teaching-note">Завантажуємо тести…</p> : !visibleTests.length && !visiblePrevious.length ? <div className="teaching-card"><TeachingEmpty icon={archiveView === 'archive' ? <Archive size={26} /> : <ClipboardCheck size={26} />} title={archiveView === 'archive' ? 'Завершені тести матимуть своє місце' : archivedCount ? 'У робочому списку спокійно' : 'Перший тест починається тут'} description={archiveView === 'archive' ? 'Перенесіть завершений тест до особистого архіву. Його відповіді й оцінки залишаться доступними, а тест можна буде повернути.' : archivedCount ? 'Завершені тести збережені в архіві. Можна повернути будь-який із них або створити новий.' : 'Додайте запитання, оберіть групи та правила проходження. Після виконання перевірте відповіді й передайте бали в журнал.'}>{canCreate && archiveView === 'current' && <TeachingButton primary onClick={() => setEditing('new')}><Plus size={15} />Створити тест</TeachingButton>}</TeachingEmpty></div> : <div key={archiveView} data-teaching-guide="test-list" className="teaching-list teaching-test-archive-list" aria-label={archiveView === 'archive' ? 'Архів тестів' : 'Робочий список тестів'}>{visibleTests.map(test => <article className="teaching-card" key={test.id} ref={test.id === focusedTestId ? focusedTestCard : undefined} tabIndex={-1}>
      <div className="teaching-test-heading"><div><span className="teaching-badge">{test.status === 'draft' ? 'Чернетка' : test.status === 'closed' || new Date(test.closes_at).getTime() <= Date.now() ? 'Доступ завершено' : 'Опубліковано'}</span>{test.is_personal_retake && <span className="teaching-badge">Повторна спроба №{test.retake_number}</span>}{test.qa_own_attempt && <span className="teaching-badge">Тестовий режим · ооо 1</span>}<h3 className="mt-3 text-lg font-semibold">{test.title}</h3></div>{test.results_finalized_at && <span className="teaching-badge"><CheckCircle2 size={13} />Результати підготовлено</span>}</div>
      {test.description && <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{test.description}</p>}
      <div className="teaching-test-meta"><span><ClipboardCheck size={14} />Запитань {test.question_count}</span><span><Clock3 size={14} />{test.duration_seconds / 60} хв</span><span>До {test.max_points} балів</span><span>Одна спроба</span>{test.bonus_percent > 0 && <span><Trophy size={14} />Бонус для {test.bonus_percent}%</span>}</div>
      <p className="text-xs text-muted-foreground">Доступ з {teachingDate(test.opens_at, true)} до {teachingDate(test.closes_at, true)}</p>
      <div className="teaching-test-actions">
        <TeachingButton onClick={() => setViewing(test)}><Eye size={15} />{test.can_review ? 'Відповіді й перевірка' : 'Переглянути'}</TeachingButton>
        {canManageArchive && archivedIds.has(test.id) && <TeachingButton busy={archive.busyId === test.id} disabled={Boolean(archive.busyId) || archive.loading} onClick={() => setArchiveConfirmation({ scope: archiveScope, test, archived: false })}><ArchiveRestore size={15} />Повернути з архіву</TeachingButton>}
        {canArchiveNew && !archivedIds.has(test.id) && teachingTestArchiveEligible(test, archive.data!.serverNow) && <TeachingButton busy={archive.busyId === test.id} disabled={Boolean(archive.busyId) || archive.loading} onClick={() => setArchiveConfirmation({ scope: archiveScope, test, archived: true })}><Archive size={15} />До архіву</TeachingButton>}
        {test.qa_can_start && repository.qaStudent && <TeachingButton primary onClick={() => setRunning({ test, qa: true })}><Play size={15} />{test.my_attempt?.status === 'submitted' ? test.my_attempt.grade_published_at ? 'Переглянути тестовий бал' : 'Переглянути здачу' : test.my_attempt ? 'Продовжити тестову спробу' : 'Скласти як студент'}</TeachingButton>}
        {Boolean(test.can_edit || test.can_review || test.questions.length) && <TeachingButton onClick={() => setRunning({ test, qa: false })}><Play size={15} />Пройти пробно</TeachingButton>}
        {canCreate && test.can_edit !== false && test.status === 'draft' && !test.has_attempts && <TeachingButton onClick={() => setEditing(test)}><Pencil size={15} />Редагувати</TeachingButton>}
        {canCreate && test.can_republish === true && <TeachingButton onClick={() => setPublicationEditing(test)}><Pencil size={15} />{test.publication_draft ? 'Перевірити зміни й опублікувати' : 'Редагувати публікацію'}</TeachingButton>}
      </div>
      {canCreate && <div className="teaching-test-actions">{test.can_edit !== false && !test.qa_own_attempt && <TeachingButton onClick={() => setOverrides(test)}>Допуск та індивідуальні умови</TeachingButton>}{(test.require_access_code || test.testing_mode === 'exam' && test.exam_launch === 'managed') && (test.can_edit !== false || test.can_review) && <TeachingButton onClick={() => setAccessCodeTest(test)}>Коди тесту</TeachingButton>}</div>}{test.has_attempts && <p className="mt-3 text-xs text-muted-foreground">{test.qa_own_attempt ? 'Тестову спробу розпочато. Умови й запитання зафіксовано.' : test.can_republish ? 'Попередні роботи збережено. Зміни до тесту та нові спроби можна перевірити перед повторною публікацією.' : 'Розпочаті роботи зберігають свої запитання та умови.'}</p>}
      {test.previous_revisions && test.previous_revisions.length > 0 && <details className="teaching-test-section"><summary>Історія публікацій</summary><div className="teaching-list">{test.previous_revisions.map(revision => <div className="teaching-test-heading" key={revision.id}><span>Публікація {revision.revision} · {revision.attempts} спроб · до {revision.max_points} балів</span><TeachingButton onClick={() => setViewing({ ...test, id: revision.id, title: revision.title, max_points: revision.max_points, opens_at: revision.opens_at, closes_at: revision.closes_at, can_republish: false })}><History size={15} />Переглянути роботи</TeachingButton></div>)}</div></details>}
    </article>)}{visiblePrevious.map(publication => <article className="teaching-card" key={publication.revision.id}>
      <span className="teaching-badge"><History size={13} />Попередня публікація · {publication.revision.revision}</span>
      <h3 className="mt-3 text-lg font-semibold">{publication.revision.title}</h3>
      <p className="mt-2 text-sm text-muted-foreground">Історія тесту «{publication.parentTitle}». Збережених спроб: {publication.revision.attempts}.</p>
      <div className="teaching-test-actions"><TeachingButton onClick={() => setViewing(archivedPublicationReference(publication))}><Eye size={15} />Переглянути роботи</TeachingButton><TeachingButton busy={archive.busyId === publication.revision.id} disabled={Boolean(archive.busyId) || archive.loading} onClick={() => setArchiveConfirmation({ scope: archiveScope, test: publication.revision, archived: false, historical: true })}><ArchiveRestore size={15} />Повернути з архіву</TeachingButton></div>
    </article>)}</div>}
    {canManageArchive && archiveConfirmation?.scope === archiveScope && <TeachingModal title={archiveConfirmation.archived ? 'Зберегти тест в архіві?' : archiveConfirmation.historical ? 'Повернути публікацію до історії тесту?' : 'Повернути тест до робочого списку?'} description={archiveConfirmation.test.title} busy={Boolean(archive.busyId)} onClose={() => setArchiveConfirmation(null)}>
      <div className="teaching-test-archive-confirm">
        <Archive size={30} aria-hidden="true" />
        <p>{archiveConfirmation.archived ? 'Тест зникне лише з вашого робочого списку. Його відповіді, спроби, результати та оцінки збережуться. Для студентів і колег нічого не зміниться.' : archiveConfirmation.historical ? 'Попередня публікація залишиться в історії тесту. Чинна публікація, студентські роботи та оцінки не зміняться.' : 'Тест знову з’явиться у вашому робочому списку. Час проходження, спроби та оцінки не зміняться.'}</p>
        {archive.error && <p className="teaching-error" role="alert">{archive.error}</p>}
        <div className="teaching-test-actions"><TeachingButton disabled={Boolean(archive.busyId)} onClick={() => setArchiveConfirmation(null)}>Скасувати</TeachingButton><TeachingButton primary busy={Boolean(archive.busyId)} onClick={() => void confirmArchive()}>{archiveConfirmation.archived ? 'Перенести до архіву' : 'Повернути тест'}</TeachingButton></div>
      </div>
    </TeachingModal>}
    {editing && canCreate && <TeachingTestBuilder key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing} snapshot={snapshot} teachingRepository={teachingRepository} repository={repository} userId={userId} groupId={groupId} onClose={() => setEditing(null)} onSaved={detail => void saved(detail)} />}
    {publicationEditing && canCreate && <TeachingPublishedTestEditor key={`${scope}:publication:${publicationEditing.id}`} test={publicationEditing} snapshot={snapshot} repository={repository} teachingRepository={teachingRepository} userId={userId} groupId={groupId} onClose={() => { setPublicationEditing(null); void load() }} onSaved={detail => void republished(detail)} />}
    {retake && canCreate && <TeachingTestBuilder key={`retake:${retake.id}`} retakeFrom={retake} snapshot={snapshot} teachingRepository={teachingRepository} repository={repository} userId={userId} groupId={groupId} onClose={() => setRetake(null)} onSaved={detail => void saved(detail)} />}
    {viewing && <TeachingTestReview key={`${scope}:${viewing.id}`} test={viewing} repository={repository} userId={userId} readonly={readonly} groups={snapshot.groups} groupId={groupId} courseTitle={snapshot.course.title} onClose={() => setViewing(null)} onChanged={load} onOpenJournal={onOpenJournal}
      onOpenRelatedTest={id => setViewing({ ...viewing, id })}
      onManageRetakes={canCreate ? source => { if (currentScope.current !== scope) return; setViewing(null); setOverrides(source) } : undefined}
      onAccessCode={canCreate ? source => { if (currentScope.current !== scope) return; setAccessCodeTest(source) } : undefined}
      onCreateRetake={canCreate && snapshot.groups.some(group => group.group_id === groupId && group.status === 'accepted') ? source => {
        if (currentScope.current !== scope) return
        setViewing(null); setRetake(source)
      } : undefined} />}
    {running && <TeachingTestRunner key={`${scope}:${running.test.id}`} repository={repository} testId={running.test.id} groupId={groupId || running.test.targets[0]?.group_id || ''} userId={userId} qa={running.qa} onClose={() => { setRunning(null); if (running.qa) void load() }} />}
  </section>
}

function ReviewAnswer({ question, answer, correct = false }: { question: TeachingTestQuestion; answer?: TeachingTestAttempt['answers'][string]; correct?: boolean }) {
  const value = correct ? question.answer : answer
  if (question.kind === 'choice' || question.kind === 'multiple' || question.kind === 'boolean') {
    const ids = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
    const options = ids.map(id => question.options.find(option => option.id === id)).filter(option => option != null)
    if (options.length) return <div className="teaching-test-review-option-answer">{options.map(option => <div key={option.id}><TeachingTestContent text={option.text.trim() || `Варіант ${question.options.indexOf(option) + 1}`} /><TeachingTestQuestionImages images={option.images} compact /></div>)}</div>
  }
  return <p>{correct ? teachingTestCorrectAnswer(question) : formatTeachingTestAnswer(question, answer)}</p>
}

type ReviewMode = 'auto' | 'full' | 'zero' | 'custom'
type ReviewMarkDraft = { mode: ReviewMode; points: string; reason: string; rubric_levels?: TeachingRubricLevels }
type ReviewDraft = { version: number; marks: Record<string, ReviewMarkDraft> }
const pointsText = (value: number | null | undefined) => typeof value === 'number' ? new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 }).format(value) : 'Очікує'
const elapsedText = (value?: number) => value == null ? 'Триває' : `${Math.floor(value / 60)} хв ${Math.round(value % 60)} с`
function manualPointsDefault(value: number, maximum: number) {
  const roundedMaximum = Math.round(maximum * 100) / 100
  const cap = roundedMaximum <= maximum ? roundedMaximum : Math.floor(maximum * 100) / 100
  return Math.max(0, Math.min(Math.round(value * 100) / 100, cap))
}

function TeachingTestReview({ test, repository, userId, readonly, groups = [], groupId, courseTitle, onClose, onChanged, onOpenJournal, onCreateRetake, onManageRetakes, onAccessCode, onOpenRelatedTest }: {
  test: TeachingTest; repository: TeachingTestRepository; userId: string; readonly: boolean; onClose: () => void; onChanged: () => Promise<void>; onOpenJournal?: (target?: TeachingTestJournalTarget) => void
  groups?: Pick<TeachingSnapshot['groups'][number], 'group_id' | 'group_name'>[]; groupId?: string; courseTitle?: string
  onCreateRetake?: (source: TeachingTest) => void
  onOpenRelatedTest?: (id: string) => void
  onManageRetakes?: (source: TeachingTest) => void
  onAccessCode?: (source: TeachingTest) => void
}) {
  const [detail, setDetail] = useState<TeachingTestDetail | null>(null), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const [selected, setSelected] = useState(''), [approved, setApproved] = useState(false), [transferConfirmed, setTransferConfirmed] = useState(false), [confirmDiscard, setConfirmDiscard] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, ReviewDraft>>({})
  const [closeConfirmed, setCloseConfirmed] = useState(false), [showClose, setShowClose] = useState(false)
  const [search, setSearch] = useState(''), [filterGroup, setFilterGroup] = useState(groupId || ''), [filterStatus, setFilterStatus] = useState('')
  const [checked, setChecked] = useState(() => new Set<string>())
  const [showExport, setShowExport] = useState(false), [exporting, setExporting] = useState(false), [exportMessage, setExportMessage] = useState('')
  const [clock, setClock] = useState(Date.now())
  const receivedAt = useRef(Date.now())
  const lock = useRef(false), alive = useRef(true)
  const exportAbort = useRef<AbortController | null>(null)
  const exportTrigger = useRef<HTMLButtonElement>(null)
  const receive = useCallback((value: TeachingTestDetail) => {
    if (!alive.current) return
    setDetail(value)
    receivedAt.current = Date.now(); setClock(Date.now())
    setApproved(false); setTransferConfirmed(false); setCloseConfirmed(false); setShowClose(false)
    setSelected(current => value.attempts.some(attempt => attempt.id === current) ? current : value.attempts.find(attempt => attempt.status === 'submitted')?.id || '')
  }, [])
  const load = useCallback(async () => {
    try { receive(await repository.detail(test.id)) }
    catch (failure) { if (alive.current) setError(teachingTestError(failure)) }
    finally { if (alive.current) setLoading(false) }
  }, [repository, test.id, receive])
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; exportAbort.current?.abort() } }, [load])
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  const current = detail?.test || test
  const qa = current.qa_own_attempt === true
  const personalRetake = current.is_personal_retake === true
  const retakePublished = personalRetake && Boolean(current.retake_published_at)
  const serverNow = teachingReviewServerNow(detail?.server_now, receivedAt.current, clock)
  const readyAt = teachingReviewReadyAt(current)
  const closed = Boolean(detail && (current.status === 'closed' || Number.isFinite(serverNow) && serverNow >= readyAt))
  const activeAttempts = teachingReviewActiveAttempts(detail?.attempts || [], serverNow)
  const submitted = detail?.attempts.filter(attempt => attempt.status === 'submitted') || []
  const qaPublished = qa ? submitted.find(attempt => attempt.grade_published_at) : undefined
  const canReview = !readonly && Boolean(current.can_review) && !qaPublished && !retakePublished
  const ranking = [...(detail?.attempts || [])].sort((left, right) => Number(right.status === 'submitted') - Number(left.status === 'submitted') || (right.score ?? -1) - (left.score ?? -1) || (left.elapsed_seconds ?? Infinity) - (right.elapsed_seconds ?? Infinity) || left.id.localeCompare(right.id))
  const rankById = new Map(ranking.map((attempt, index) => [attempt.id, index + 1]))
  const groupNames = new Map(groups.map(group => [group.group_id, group.group_name]))
  const searchText = search.trim().toLocaleLowerCase('uk-UA')
  const visibleAttempts = ranking.filter(attempt => (!filterGroup || attempt.group_id === filterGroup) && (!filterStatus || attempt.status === filterStatus)
    && (!searchText || `${attempt.student_name || ''} ${attempt.id.slice(-8)} ${attempt.integrity_summary?.watermark || ''} ${teachingTestVariantLabel(attempt)}`.toLocaleLowerCase('uk-UA').includes(searchText)))
  const relatedAttempts = teachingReviewRelatedAttempts(detail?.attempts || [], detail?.attempt_history || [], current.id)
  const visibleRelated = relatedAttempts.filter(attempt => (!filterGroup || attempt.group_id === filterGroup) && (!filterStatus || attempt.status === filterStatus)
    && (!searchText || (attempt.student_name || '').toLocaleLowerCase('uk-UA').includes(searchText)))
  const exportable = visibleAttempts.filter(attempt => attempt.status === 'submitted')
  const checkedAttempts = exportable.filter(attempt => checked.has(attempt.id))
  const mayExport = Boolean(detail && current.can_review && !qa)
  const selectedAttempt = detail?.attempts.find(attempt => attempt.id === selected)
  const selectedQuestions = selectedAttempt?.questions || current.questions
  const existingGrade = selectedAttempt?.current_grade || selectedAttempt?.grade_snapshot
  const selectedDraft = selectedAttempt ? drafts[selectedAttempt.id] : undefined
  const hasDrafts = Object.keys(drafts).length > 0
  const staleDraft = Boolean(selectedAttempt && selectedDraft && selectedAttempt.version !== selectedDraft.version)
  const resultsApproved = current.approved_revision != null && current.approved_revision === current.review_revision && Boolean(current.results_finalized_at)
  const average = submitted.length ? submitted.reduce((sum, attempt) => sum + (attempt.score || 0), 0) / submitted.length : 0
  const unreviewedEssays = submitted.reduce((count, attempt) => count + (attempt.questions || current.questions).filter(question => question.kind === 'essay' && !attempt.question_results?.find(result => result.question_id === question.id)?.manual).length, 0)
  const actionState = useRef({ canReview, hasDrafts, closeConfirmed, canClose: Boolean(current.can_close), activeAttempts, submitted: submitted.length, approved, closed, unreviewedEssays, transferConfirmed, resultsApproved, qa, personalRetake })
  actionState.current = { canReview, hasDrafts, closeConfirmed, canClose: Boolean(current.can_close), activeAttempts, submitted: submitted.length, approved, closed, unreviewedEssays, transferConfirmed, resultsApproved, qa, personalRetake }
  const authoredQuestions = [...current.questions, ...(current.variants || []).flatMap(variant => variant.questions)]
  const questionsById = new Map(authoredQuestions.map(question => [question.id, question]))
  const errorCounts = new Map<string, { text: string; seen: number; incorrect: number }>()
  for (const attempt of submitted) {
    for (const result of attempt.question_results || []) {
      const question = questionsById.get(result.question_id)
      if (!question || question.kind === 'essay' && !result.manual) continue
      const stats = errorCounts.get(result.question_id) || { text: question.text, seen: 0, incorrect: 0 }
      stats.seen++
      if (result.points < result.max_points - 0.000001) stats.incorrect++
      errorCounts.set(result.question_id, stats)
    }
  }
  const errors = [...errorCounts].filter(([, stats]) => stats.incorrect > 0).sort(([, left], [, right]) => right.incorrect - left.incorrect).slice(0, 3)

  function clearExportSelection() { setChecked(new Set()); setShowExport(false); setExportMessage('') }

  async function exportReport(format: TeachingTestReportId) {
    if (!mayExport || exportAbort.current || !alive.current) return
    const item = TEACHING_TEST_REPORTS.find(report => report.id === format)
    const attempts = item?.scope === 'selected' ? checkedAttempts : exportable
    if (!attempts.length) return
    const request = new AbortController()
    exportAbort.current = request
    setExporting(true); setShowExport(false); setExportMessage('')
    try {
      await downloadTeachingTestReport(format, { title: current.title, courseTitle: courseTitle || current.course_title || 'Тест Xelay', maxPoints: current.max_points, finalized: resultsApproved, personalRetakePublished: personalRetake && retakePublished, groupNames, attempts }, request.signal)
    } catch (failure) {
      if (!request.signal.aborted) setExportMessage(failure instanceof Error ? failure.message : 'Не вдалося підготувати звіт.')
    } finally {
      if (exportAbort.current === request) {
        exportAbort.current = null
        if (alive.current) setExporting(false)
      }
    }
  }

  function changeMark(questionId: string, fields: Partial<ReviewMarkDraft>) {
    if (!selectedAttempt) return
    const result = selectedAttempt.question_results?.find(result => result.question_id === questionId)
    if (!result) return
    setApproved(false); setTransferConfirmed(false)
    setDrafts(value => {
      const draft: ReviewDraft = value[selectedAttempt.id] || { version: selectedAttempt.version, marks: {} }
      const mark = draft.marks[questionId] || { mode: result.mode, points: String(result.points), reason: result.reason || '' }
      return { ...value, [selectedAttempt.id]: { ...draft, marks: { ...draft.marks, [questionId]: { ...mark, ...fields } } } }
    })
  }
  async function saveReview() {
    if (!canReview || !selectedAttempt || !selectedDraft || !detail || lock.current || staleDraft) return
    lock.current = true; setBusy(true); setError(''); setMessage('')
    try {
      const marks = Object.entries(selectedDraft.marks).map(([question_id, mark]) => {
        const question = selectedQuestions.find(question => question.id === question_id)
        const maximum = question?.points || 0
        if (mark.reason.trim().length < 2) throw new Error('Додайте коротку причину до кожної зміненої оцінки.')
        if (mark.mode === 'custom' && (!mark.points.trim() || !Number.isFinite(Number(mark.points)) || Number(mark.points) < 0 || Number(mark.points) > maximum)) throw new Error(`Бали за запитання мають бути від 0 до ${maximum}.`)
        if (question?.rubric && teachingRubricScore(question.rubric, mark.rubric_levels || {}, maximum) == null) throw new Error('Оберіть рівень за кожним критерієм зміненого запитання.')
        return { question_id, mode: mark.mode, reason: mark.reason.trim(), ...(mark.mode === 'custom' ? { points: Number(mark.points) } : {}), ...(mark.rubric_levels ? { rubric_levels: mark.rubric_levels } : {}) }
      })
      const updated = await repository.mutate('save_review', { id: test.id, attempt_id: selectedAttempt.id, expected_user_id: userId, version: selectedDraft.version, marks })
      if (!alive.current) return
      receive(updated)
      setDrafts(value => Object.fromEntries(Object.entries(value).filter(([id]) => id !== selectedAttempt.id)))
      setMessage('Перевірку роботи збережено. Підсумок оновлено, бонуси будуть перераховані після затвердження всіх результатів.')
      await onChanged()
    } catch (failure) { if (alive.current) setError(failure instanceof Error && !failure.message.includes('TEST_') && !failure.message.includes('TEACHING_') ? failure.message : teachingTestError(failure)) }
    finally { lock.current = false; if (alive.current) setBusy(false) }
  }
  async function action(name: 'close_test' | 'finalize_results' | 'review_results' | 'qa_publish' | 'publish_retake') {
    const state = actionState.current
    if (!detail || lock.current || !state.canReview || !alive.current) return
    if (state.hasDrafts) { setError('Спочатку збережіть або скасуйте зміни у відкритих роботах.'); return }
    if (name === 'close_test' && (!state.canClose || !state.closeConfirmed || state.activeAttempts > 0 || !state.submitted)) return
    if (name === 'finalize_results' && (!state.approved || !state.closed || state.unreviewedEssays > 0)) return
    if (name === 'review_results' && (state.qa || state.personalRetake || !state.transferConfirmed || !state.resultsApproved)) return
    if (name === 'qa_publish' && (!state.qa || !state.transferConfirmed || !state.resultsApproved || state.submitted !== 1)) return
    if (name === 'publish_retake' && (!state.personalRetake || !state.transferConfirmed || !state.resultsApproved || state.submitted !== 1)) return
    lock.current = true; setBusy(true); setError(''); setMessage('')
    try {
      const updated = await repository.mutate(name, {
        id: test.id, expected_user_id: userId, version: detail.test.version,
        ...(name === 'close_test' ? { confirm_close_all: true } : {}),
        ...(name === 'qa_publish' ? { confirm_qa_publish: true } : {}),
        ...(name === 'publish_retake' ? { confirm_retake_publish: true, expected_grade_version: submitted[0]?.current_grade?.version ?? 0 } : {}),
      })
      if (!alive.current) return
      receive(updated); setApproved(false); setTransferConfirmed(false)
      const messages = {
        close_test: state.qa ? 'Доступ до тесту закрито. Затвердьте перевірку та опублікуйте тестовий бал.' : 'Доступ до тесту закрито. Тепер перевірте відповіді, окремо затвердьте результати й передайте бали в журнал.',
        finalize_results: state.qa ? 'Перевірку затверджено. Тепер можна опублікувати тестовий бал.' : 'Перевірку всіх відповідей затверджено. Рейтинг і бонуси перераховано за остаточними балами та часом.',
        review_results: 'Перевірені бали передано до журналу. Щоб показати нові бали студентам, опублікуйте їх у журналі.',
        qa_publish: 'Тестовий бал опубліковано. Його можна переглянути у власній спробі.',
        publish_retake: 'Результат повторної спроби опубліковано. У початковій колонці журналу збережено найкращий опублікований бал; нижчий результат його не зменшує.',
      }
      setMessage(messages[name])
      // The mutation already returned the current review. Refreshing the list
      // should never prevent opening the journal after a confirmed transfer.
      void onChanged()
    } catch (failure) { if (alive.current) setError(teachingTestError(failure)) }
    finally { lock.current = false; if (alive.current) setBusy(false) }
  }
  async function refresh() {
    if (lock.current) return
    lock.current = true; setBusy(true); setError('')
    await load(); lock.current = false; if (alive.current) setBusy(false)
  }
  function close() { if (hasDrafts) setConfirmDiscard(true); else onClose() }
  const journalGrades = submitted.flatMap(attempt => {
    if (!groupId || attempt.group_id !== groupId || !attempt.reviewed_at) return []
    const linkedGradeId = (attempt as TeachingTestAttempt & { grade_id?: unknown }).grade_id
    const id = typeof linkedGradeId === 'string' ? linkedGradeId : attempt.current_grade?.id
    const version = attempt.grade_version ?? attempt.current_grade?.version ?? 0
    return id ? [{ id, version }] : []
  })
  const journalTarget = groupId && journalGrades.length
    ? { courseId: current.course_id, groupId, title: current.title, grades: journalGrades }
    : undefined
  const canCreateRetake = onCreateRetake && !qa && !personalRetake && !current.can_grant_retake && !readonly && current.can_edit === true && current.status !== 'draft' && closed
    && current.questions.length > 0 && current.targets.some(target => target.group_id === groupId)
  function openJournal() {
    if (hasDrafts) { setError('Збережіть або скасуйте зміни в роботах перед переходом до журналу.'); return }
    onClose(); onOpenJournal?.(journalTarget)
  }
  return <TeachingModal wide guide={{ topic: 'test-review', label: 'Перевірка тесту' }} title={test.title} description={qa ? 'Перевірка власної спроби · ооо 1' : 'Перевірка відповідей, результати та журнал'} onClose={close} busy={busy}>
    <div className="teaching-tests">
      {error && <div role="alert" className="teaching-error"><p>{error}</p><div className="teaching-test-actions"><TeachingButton disabled={busy} onClick={() => void refresh()}><RefreshCw size={14} />Оновити дані, зберігши мої правки</TeachingButton></div></div>}
      {message && <p role="status" className="teaching-note">{message}</p>}
      {personalRetake && <p className="teaching-note" role="status">Повторна спроба №{current.retake_number} · {current.retake_parent_title || 'Початковий тест'}. Результат публікується окремим підтвердженням. У журналі одна початкова колонка й найкращий опублікований бал; попередні роботи залишаються в історії.</p>}
      {retakePublished && <p className="teaching-note" role="status">За цю спробу опубліковано {pointsText(current.retake_published_score)} із {current.max_points}. Найкращий опублікований бал у журналі: {pointsText(current.retake_best_published_score)}.</p>}
      {personalRetake && !readonly && current.can_review && current.require_access_code && onAccessCode && <TeachingButton disabled={busy || hasDrafts} onClick={() => { if (!lock.current && !hasDrafts && alive.current) onAccessCode(current) }}>Код доступу повторної спроби</TeachingButton>}
      {!personalRetake && current.can_grant_retake && onManageRetakes && <div className="teaching-test-confirm"><h4>Повторне проходження для окремого студента</h4><p>Оберіть студента, дати й конкретний або випадковий варіант. Попередні відповіді залишаться, а нижчий новий бал не зменшить уже опублікований результат.</p><TeachingButton disabled={busy || hasDrafts} onClick={() => { if (!lock.current && !hasDrafts && alive.current) onManageRetakes(current) }}>Повторні спроби та особисті умови</TeachingButton></div>}
      {canCreateRetake && onCreateRetake && <div className="teaching-test-confirm">
        <h4>Потрібна перездача?</h4>
        <p>Створіть окремий тест для вибраної підгрупи. Нові бали підуть в окрему колонку журналу, попередні відповіді й оцінки збережуться.</p>
        <TeachingButton disabled={busy || hasDrafts} onClick={() => { if (!lock.current && !hasDrafts && alive.current) onCreateRetake(current) }}><Plus size={16} />Підготувати перездачу</TeachingButton>
      </div>}
      {qaPublished && <p className="teaching-note" role="status">Опублікований тестовий бал · {pointsText(qaPublished.published_score)} із {current.max_points}</p>}
      {unreviewedEssays > 0 && <p role="status" className="teaching-note">Відкритих відповідей для ручної перевірки: {unreviewedEssays}. Перевірте їх перед затвердженням результатів і бонусів.</p>}
      {confirmDiscard && <div className="teaching-test-confirm"><h4>У роботах залишились незбережені правки</h4><p>Можна повернутися до перевірки або закрити вікно й відкинути ці правки.</p><div className="teaching-test-actions"><TeachingButton primary onClick={() => setConfirmDiscard(false)}>Продовжити перевірку</TeachingButton><TeachingButton onClick={onClose}>Відкинути правки й закрити</TeachingButton></div></div>}
      {loading ? <p role="status">Завантажуємо відповіді…</p> : <>
        <div className="teaching-test-review-overview"><div><span>Завершили роботу</span><strong>{submitted.length}<small> із {detail?.attempts.length || 0}, хто почав</small></strong></div><div><span>Середній бал за відповіді</span><strong>{pointsText(average)}<small> із {current.max_points}</small></strong></div><div><span>Завершення спроб</span><strong>{detail?.attempts.length ? Math.round(submitted.length / detail.attempts.length * 100) : 0}%</strong></div><div><span>Дата в журналі</span><strong>{teachingDate(current.journal_date || current.opens_at)}</strong><small>{current.work_type || 'Тест'}</small></div></div>
        <div className="teaching-test-heading"><p className="text-xs text-muted-foreground">{closed ? 'Доступ до тесту завершено.' : `Тест доступний до ${teachingDate(current.closes_at, true)}.`} Попередні бали вже показані нижче. Підсумок разом із бонусом обмежений {current.max_points} балами.</p><TeachingButton disabled={busy} onClick={() => void refresh()}><RefreshCw size={14} />Оновити відповіді</TeachingButton></div>
        {(detail?.attempts.length || relatedAttempts.length) ? <section className="teaching-test-results" aria-label="Результати тесту">
          <div className="teaching-test-results-heading"><div><span>ПІДСУМКИ ТЕСТУ</span><h3>Результати та відповіді</h3><p>Відкрийте роботу для перевірки або виберіть здані роботи для окремого звіту.</p></div><span className="teaching-badge">{resultsApproved ? 'Результати затверджено' : 'Попередні результати'}</span></div>
          <div className="teaching-test-results-filters">
            <TeachingField label="Пошук студента"><div className="teaching-test-results-search"><Search size={16} aria-hidden="true" /><input className={teachingInput} type="search" value={search} placeholder="Прізвище або код спроби" onChange={event => { setSearch(event.target.value); clearExportSelection() }} /></div></TeachingField>
            {groupNames.size > 1 && <TeachingField label="Група"><select className={teachingInput} value={filterGroup} onChange={event => { setFilterGroup(event.target.value); clearExportSelection() }}><option value="">Усі доступні групи</option>{groups.map(group => <option key={group.group_id} value={group.group_id}>{group.group_name}</option>)}</select></TeachingField>}
            <TeachingField label="Стан спроби"><select className={teachingInput} value={filterStatus} onChange={event => { setFilterStatus(event.target.value); clearExportSelection() }}><option value="">Усі спроби</option><option value="submitted">Здані</option><option value="in_progress">Виконуються</option></select></TeachingField>
          </div>
          {(visibleAttempts.length || visibleRelated.length) ? <div className="teaching-table-wrap teaching-test-review-table-wrap"><table className="teaching-table teaching-test-review-table"><thead><tr>
            {mayExport && <th className="teaching-test-review-select"><input type="checkbox" aria-label="Вибрати всі видимі здані роботи" disabled={!exportable.length || exporting} checked={exportable.length > 0 && checkedAttempts.length === exportable.length} ref={node => { if (node) node.indeterminate = checkedAttempts.length > 0 && checkedAttempts.length < exportable.length }} onChange={event => setChecked(event.target.checked ? new Set(exportable.map(attempt => attempt.id)) : new Set())} /></th>}
            <th>Студент і місце</th><th>Варіант</th><th>Час</th><th>Автоматично</th><th>За перевіркою</th><th>Бонус</th><th>Разом</th><th>Стан</th><th>Робота</th>
          </tr></thead><tbody>{visibleAttempts.map(attempt => <tr key={attempt.id} data-selected={selected === attempt.id}>
            {mayExport && <td className="teaching-test-review-select"><input type="checkbox" aria-label={`Вибрати роботу · ${attempt.student_name || attempt.id.slice(-8)}`} disabled={attempt.status !== 'submitted' || exporting} checked={checked.has(attempt.id)} onChange={event => setChecked(previous => { const next = new Set(previous); if (event.target.checked) next.add(attempt.id); else next.delete(attempt.id); return next })} /></td>}
            <td className="teaching-test-review-student"><strong>{attempt.student_name || 'Учасник групи'}</strong><small className="block text-muted-foreground">{groupNames.get(attempt.group_id) || 'Група'} · Спроба №{attempt.attempt_number || attempt.retake_number || 1} · {attempt.id.slice(-8).toUpperCase()}</small><div className="teaching-test-review-rank">{attempt.status === 'submitted' ? <span>{attempt.rank || rankById.get(attempt.id)} місце</span> : <span>Виконує</span>}{attempt.bonus_winner && <span className="teaching-badge"><Trophy size={12} />Призове місце</span>}{attempt.integrity_summary && <span className="teaching-badge">{INTEGRITY_STATUS[attempt.integrity_summary.status || 'none']} · {attempt.integrity_summary.events} подій</span>}{drafts[attempt.id] && <span className="teaching-badge">Є правки</span>}</div></td>
            <td>{teachingTestVariantLabel(attempt)}</td><td className="teaching-test-review-time">{elapsedText(attempt.elapsed_seconds)}</td><td>{pointsText(attempt.auto_score)}</td><td>{pointsText(attempt.score)}</td><td>{resultsApproved ? `+${pointsText(attempt.bonus_score || 0)}` : 'Після перевірки'}</td><td><strong>{pointsText(resultsApproved ? attempt.final_score : attempt.score)}</strong><small className="block text-muted-foreground">із {current.max_points}</small></td><td>{qa && attempt.grade_published_at ? 'Тестовий бал опубліковано' : teachingTestReportResultStatus(attempt, resultsApproved, personalRetake && retakePublished)}{attempt.review_note && <p className="mt-2 text-xs text-muted-foreground">{attempt.review_note}</p>}</td><td><TeachingButton disabled={busy} onClick={() => setSelected(attempt.id)}>{selected === attempt.id ? 'Відкрито' : 'Перевірити'}</TeachingButton></td>
          </tr>)}{visibleRelated.map(attempt => <tr key={attempt.id}>
            {mayExport && <td />}
            <td><strong>{attempt.student_name || 'Учасник групи'}</strong><small className="block text-muted-foreground">{groupNames.get(attempt.group_id) || 'Група'} · Спроба №{attempt.attempt_number || attempt.retake_number || 1}</small></td>
            <td>{teachingTestVariantLabel(attempt)}</td><td>{teachingDate(attempt.submitted_at || attempt.started_at, true)}</td>
            <td colSpan={3}>Окрема спроба · перевірка та публікація у її роботі</td>
            <td>{pointsText(attempt.grade_published_at ? attempt.published_score : attempt.score)}</td>
            <td>{attempt.status === 'submitted' ? attempt.grade_published_at ? 'Бал опубліковано' : 'Роботу здано' : 'Виконує'}</td>
            <td><TeachingButton disabled={busy || hasDrafts || !onOpenRelatedTest} onClick={() => onOpenRelatedTest?.(attempt.test_id)}>Відкрити спробу №{attempt.attempt_number || attempt.retake_number || 1}</TeachingButton></td>
          </tr>)}</tbody></table></div> : <TeachingEmpty icon={<Search size={22} />} title="Робіт за фільтрами немає" description="Змініть групу, стан або пошуковий запит." />}
          {mayExport && <div className="teaching-test-export-bar" data-teaching-guide="review-exports">
            <div className="teaching-test-export-control">
              <button type="button" ref={exportTrigger} className="teaching-button teaching-button-primary" disabled={!exportable.length || exporting} aria-expanded={showExport} onClick={() => setShowExport(value => !value)}><Download size={16} />{exporting ? 'Готуємо файл…' : 'Експортувати'}<ChevronDown size={14} aria-hidden="true" /></button>
              {showExport && <div className="teaching-test-export-menu" role="group" aria-label="Формати експорту" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setShowExport(false); exportTrigger.current?.focus() } }}><p>Здані роботи за фільтрами</p>{TEACHING_TEST_REPORTS.map((report, index) => <div key={report.id}>{report.scope === 'selected' && TEACHING_TEST_REPORTS[index - 1]?.scope !== 'selected' && <p>Тільки вибрані роботи</p>}<button type="button" disabled={report.scope === 'selected' && !checkedAttempts.length} onClick={() => void exportReport(report.id)}>{report.label}</button></div>)}</div>}
            </div>
            <TeachingSectionHelp topic="test-review" step="exports" label="Експорт відповідей" iconOnly />
            <p>Здано за фільтрами: {exportable.length} · вибрано: {checkedAttempts.length}{hasDrafts ? ' · У файлі лише збережена перевірка.' : ''}</p>
            {exportMessage && <p className="teaching-error" role="alert">{exportMessage}</p>}
          </div>}
        </section> : <TeachingEmpty icon={<FileCheck2 size={25} />} title="Відповідей поки немає" description="Тут з’являться спроби студентів із вибраних груп і підгруп." />}
        {errors.length > 0 && <section className="teaching-test-review-errors"><h3>Запитання, які варто розібрати з групою</h3>{errors.map(([id, stats]) => <div key={id}><p><TeachingTestContent text={stats.text} /></p><span>Помилки у {stats.incorrect} із {stats.seen} робіт із цим запитанням</span></div>)}</section>}
        <p className="text-xs leading-relaxed text-muted-foreground">Рейтинг спочатку враховує бали за правильність, потім час виконання. Призові місця та бонуси визначаються після затвердження перевірки.</p>
        {selectedAttempt && <section data-teaching-guide="review-answers" className="teaching-test-section teaching-test-review-work"><div className="teaching-test-heading"><div><h3>{selectedAttempt.student_name || 'Робота студента'}</h3><p className="text-sm text-muted-foreground">{teachingTestVariantLabel(selectedAttempt)}</p><p>Автоматично {pointsText(selectedAttempt.auto_score)} · за перевіркою {pointsText(selectedAttempt.score)} із {current.max_points}</p></div><span className="teaching-badge">{selectedAttempt.status === 'submitted' ? 'Відповіді зафіксовано' : 'Студент ще виконує роботу'}</span></div>
          {selectedAttempt.integrity_summary && <TeachingIntegrityReport key={selectedAttempt.id} testId={selectedAttempt.test_id} attemptId={selectedAttempt.id} userId={userId} repository={repository}/>}
          {selectedAttempt.completion_reason === 'tab_switch' && <p className="teaching-note">Роботу здано після виходу з тесту за умовами викладача.</p>}
          {current.discourage_capture && <p className="text-xs text-muted-foreground">Позначка спроби на екрані <code>{selectedAttempt.integrity_summary?.watermark || formatTeachingTestWatermark(selectedAttempt)}</code></p>}
          {!qa && existingGrade?.id && <p className="teaching-note">У журналі вже є оцінка. Чернетка {existingGrade.draft_absent ? 'Н' : pointsText(existingGrade.draft_score)}, опубліковано {existingGrade.published_absent ? 'Н' : pointsText(existingGrade.published_score)}. {personalRetake ? 'Публікація повторної спроби підвищить її лише за кращого результату. Незбережені зміни журналу спочатку потрібно завершити окремо.' : 'Після підтвердження перевірки й перенесення результат тесту оновить чернетку цієї оцінки.'}</p>}
          {staleDraft && <div className="teaching-test-confirm"><h4>Робота вже оновилася</h4><p>Ваші правки збережені у формі. Звірте їх з актуальними відповідями й оцінками нижче, потім підтвердьте застосування до нової версії.</p><TeachingButton disabled={busy} onClick={() => setDrafts(value => ({ ...value, [selectedAttempt.id]: { ...value[selectedAttempt.id], version: selectedAttempt.version } }))}>Застосувати мої правки до оновленої роботи</TeachingButton></div>}
          <div className="teaching-test-review-details">{selectedQuestions.map((question, index) => {
            const result = selectedAttempt.question_results?.find(result => result.question_id === question.id)
            const mark = selectedDraft?.marks[question.id]
            const mode = mark?.mode || result?.mode || 'auto'
            const effectivePoints = mark ? mode === 'full' ? question.points : mode === 'zero' ? 0 : mode === 'auto' ? result?.automatic_points || 0 : Number(mark.points) : result?.points
            const status = effectivePoints == null || question.kind === 'essay' && !mark && !result?.manual ? 'pending' : effectivePoints >= question.points - 0.000001 ? 'full' : effectivePoints <= 0 ? 'zero' : 'partial'
            const history = selectedAttempt.review_history?.filter(event => event.question_id === question.id) || []
            return <article key={question.id} className="teaching-test-review-question" data-result={status}>
              <div className="teaching-test-heading"><span className="teaching-badge">{index + 1} · {TEST_QUESTION_LABELS[question.kind]}</span><span className="teaching-test-review-result" data-result={status}>{status === 'full' ? 'Правильно' : status === 'zero' ? 'Неправильно' : status === 'partial' ? 'Частково правильно' : 'Очікує перевірки'} · {pointsText(effectivePoints)} із {question.points}</span></div><h4 className="mt-3"><TeachingTestContent text={question.text} /></h4>
              <TeachingTestQuestionImages images={question.images} />
              <div className="teaching-test-review-answer-grid"><div><strong>Відповідь студента</strong><ReviewAnswer question={question} answer={selectedAttempt.answers[question.id]} /></div><div><strong>{question.kind === 'essay' ? 'Спосіб оцінювання' : 'Правильна відповідь'}</strong><ReviewAnswer question={question} correct /></div></div>
              {result && <div className="teaching-test-review-mark-summary"><span>Автоматично {pointsText(result.automatic_points)} із {result.max_points}</span><span>{result.manual ? 'Ручна перевірка викладача' : 'Автоматична перевірка'}{result.reason ? ` · ${result.reason}` : ''}</span></div>}
              {question.rubric && <div className="space-y-3"><TeachingRubricAssessment rubric={question.rubric} value={mark?.rubric_levels || result?.rubric_levels || {}} maximum={question.points} disabled={busy || !canReview || selectedAttempt.status !== 'submitted'} onChange={canReview ? levels => changeMark(question.id, { rubric_levels: levels, mode: 'custom', points: String(teachingRubricScore(question.rubric!, levels, question.points) ?? ''), reason: mark?.reason || result?.reason || 'Оцінено за критеріями' }) : undefined} /><TeachingField label="Пояснення оцінки за критеріями"><input className={teachingInput} maxLength={2000} disabled={busy || !canReview || selectedAttempt.status !== 'submitted'} value={mark?.reason || result?.reason || ''} onChange={event => changeMark(question.id, { reason: event.target.value })} /></TeachingField></div>}
              {canReview && selectedAttempt.status === 'submitted' && result && !question.rubric && <fieldset disabled={busy} className="teaching-test-review-mark"><TeachingField label="Результат перевірки"><select className={teachingInput} value={mode} onChange={event => { const nextMode = event.target.value as ReviewMode; changeMark(question.id, { mode: nextMode, points: String(nextMode === 'full' ? question.points : nextMode === 'zero' ? 0 : nextMode === 'auto' ? result.automatic_points : manualPointsDefault(result.points, question.points)), ...(nextMode === 'auto' && !mark?.reason ? { reason: 'Повернено автоматичну перевірку' } : {}) }) }}><option value="auto" disabled={question.kind === 'essay'}>Автоматичний результат</option><option value="full">Правильно, повний бал</option><option value="zero">Неправильно, 0 балів</option><option value="custom">Частково правильно, свої бали</option></select></TeachingField>{mode === 'custom' && <TeachingField label={`Балів від 0 до ${question.points}`}><input className={teachingInput} type="number" min="0" max={question.points} step="0.01" value={mark?.points ?? result.points} onChange={event => changeMark(question.id, { points: event.target.value })} /></TeachingField>}<TeachingField label="Причина зміни" hint="Зберігається в історії перевірки цієї роботи."><input className={teachingInput} maxLength={2000} value={mark?.reason ?? result.reason ?? ''} placeholder="Наприклад, відповідь правильна за змістом" onChange={event => changeMark(question.id, { reason: event.target.value })} /></TeachingField></fieldset>}
              {history.length > 0 && <details className="teaching-test-review-history"><summary><History size={14} />Історія перевірки · {history.length}</summary>{history.map(event => <div key={event.id}><p>{pointsText(event.old_points)} → {pointsText(event.new_points)} балів · {event.actor_name}</p><small>{teachingDate(event.created_at, true)} · {event.reason}</small></div>)}</details>}
            </article>
          })}</div>
          {canReview && selectedDraft && <div className="teaching-test-review-save"><p>Правки цієї роботи очікують збереження.</p><div className="teaching-test-actions"><TeachingButton disabled={busy} onClick={() => setDrafts(value => Object.fromEntries(Object.entries(value).filter(([id]) => id !== selectedAttempt.id)))}>Скасувати правки роботи</TeachingButton><TeachingButton primary busy={busy} disabled={staleDraft} onClick={() => void saveReview()}><Save size={15} />Зберегти перевірку роботи</TeachingButton></div></div>}
        </section>}
        {canReview && submitted.length > 0 && <section className="teaching-test-review-bulk">
          {!closed && <div data-teaching-guide="review-readiness" className="teaching-test-confirm" role="status"><h4>Чому підтвердження поки недоступне</h4><p>Здавання роботи окремими студентами не завершує строк доступу для решти. Перевірку й бонуси можна затвердити після {Number.isFinite(readyAt) ? teachingDate(new Date(readyAt).toISOString(), true) : 'оновлення даних тесту'}. Враховано також пізніші індивідуальні терміни.</p>{activeAttempts > 0 && <p>Зараз виконують тест: {activeAttempts}. Їхні спроби не перериватимуться.</p>}{current.can_close && <TeachingButton disabled={busy || hasDrafts} onClick={() => { setShowClose(value => !value); setCloseConfirmed(false) }}>{showClose ? 'Скасувати дострокове закриття' : 'Завершити приймання робіт раніше'}</TeachingButton>}{showClose && current.can_close && <div className="mt-3"><p>Це закриє тест для всіх його груп, підгруп та індивідуальних умов. Студенти, які ще не почали, більше не зможуть пройти його. Збережені відповіді залишаться; оцінки й бонуси затверджуються окремо. Відновити приймання цією кнопкою не можна.</p><label className="teaching-check"><input type="checkbox" checked={closeConfirmed} disabled={busy || hasDrafts || activeAttempts > 0} onChange={event => setCloseConfirmed(event.target.checked)} />Підтверджую закриття доступу до всього тесту</label><TeachingButton primary busy={busy} disabled={!closeConfirmed || hasDrafts || activeAttempts > 0} onClick={() => void action('close_test')}>Закрити доступ і перейти до перевірки</TeachingButton>{activeAttempts > 0 && <p>Спочатку дочекайтеся завершення поточних спроб, потім оновіть відповіді.</p>}</div>}</div>}
          {hasDrafts && <p className="teaching-note" role="status">Для підтвердження збережіть або скасуйте незбережені правки в роботах.</p>}
          <div data-teaching-guide="review-approve" className="teaching-test-confirm">
            <h4>{qa ? '1. Затвердити перевірку' : '1. Затвердити перевірку всіх робіт'}</h4>
            <p>{qa ? 'Звірте збережену відповідь і бали за неї.' : 'Збережені ручні оцінки та автоматичні результати решти запитань стануть основою рейтингу. Бонуси будуть перераховані за цими балами й часом виконання.'}</p>
            {resultsApproved && <p className="teaching-test-review-approved"><CheckCircle2 size={16} />{qa ? 'Перевірку затверджено' : 'Перевірку затверджено, бонуси розраховано'}</p>}
            <label className="teaching-check"><input type="checkbox" checked={approved} disabled={busy || hasDrafts || !closed || unreviewedEssays > 0} onChange={event => setApproved(event.target.checked)} />{qa ? 'Я перевірив відповідь і тестовий бал' : 'Я перевірив результати та наявні оцінки в журналі'}</label>
            <TeachingButton primary busy={busy} disabled={!approved || !closed || hasDrafts || unreviewedEssays > 0} onClick={() => void action('finalize_results')}><Trophy size={16} />{qa ? 'Затвердити тестовий результат' : resultsApproved ? 'Оновити підтвердження та звірити журнал' : 'Затвердити всі відповіді й перерахувати бонуси'}</TeachingButton>
            {!closed && <p>Затвердження стане доступним після завершення строку тесту.</p>}
          </div>
          <div data-teaching-guide="review-transfer" className="teaching-test-confirm">
            <h4>{qa ? '2. Опублікувати тестовий бал' : personalRetake ? '2. Опублікувати результат повторної спроби' : '2. Передати всі оцінки в журнал'}</h4>
            {qa
              ? <p>Результат буде видно автору у власній спробі. Бал зберігається окремо від журналу.</p>
              : personalRetake ? <p>Студент побачить результат цієї спроби. У початковій колонці журналу оновиться лише кращий опублікований бал. Нижчий бал залишиться в історії без зниження оцінки; нова колонка не створюється.</p>
              : <p>Перевірені результати потраплять у колонку «{current.work_type || 'Тест'}» за {teachingDate(current.journal_date || current.opens_at)}. Після перенесення їх можна опублікувати в журналі для студентів.</p>}
            <label className="teaching-check"><input type="checkbox" checked={transferConfirmed} disabled={busy || !resultsApproved || hasDrafts} onChange={event => setTransferConfirmed(event.target.checked)} />{qa ? 'Підтверджую публікацію тестового бала' : personalRetake ? 'Підтверджую публікацію цієї спроби зі збереженням найкращого опублікованого бала' : 'Підтверджую перенесення всіх перевірених результатів у чернетки журналу'}</label>
            <TeachingButton primary busy={busy} disabled={!transferConfirmed || !resultsApproved || hasDrafts || (qa || personalRetake) && submitted.length !== 1} onClick={() => void action(qa ? 'qa_publish' : personalRetake ? 'publish_retake' : 'review_results')}><ClipboardCheck size={16} />{qa ? 'Опублікувати тестовий бал' : personalRetake ? 'Опублікувати результат повторної спроби' : 'Передати всі оцінки в журнал'}</TeachingButton>
          </div>
        </section>}
        {!qa && !personalRetake && onOpenJournal && (journalTarget ? <div className="teaching-test-confirm">
          <h4>3. Опублікувати бали для студентів</h4>
          <p>У журналі відкриється колонка цього тесту для групи «{groupNames.get(journalTarget.groupId) || 'поточна група'}». Перегляньте чернетки й підтвердьте публікацію.</p>
          <TeachingButton primary disabled={busy} onClick={openJournal}><ClipboardCheck size={16} />Відкрити колонку тесту в журналі</TeachingButton>
        </div> : <TeachingButton disabled={busy} onClick={openJournal}><ClipboardCheck size={16} />Відкрити журнал групи</TeachingButton>)}
        {personalRetake && onOpenJournal && <TeachingButton disabled={busy} onClick={openJournal}><ClipboardCheck size={16} />Відкрити початкову колонку в журналі</TeachingButton>}
      </>}
    </div>
  </TeachingModal>
}
