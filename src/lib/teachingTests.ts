import type { IntegrityPolicy, IntegrityReport } from './teachingIntegrity'
import { supabase } from './supabase'
import { teachingTestRequest } from './teachingTestRequest'
import { teachingError } from './teaching'
import { teachingExamRequest } from './teachingExam'
import { teachingSebRequest } from './teachingSeb'
import type { TeachingRubric } from './teachingRubrics'

export type TeachingTestQuestionKind = 'choice' | 'boolean' | 'sorting' | 'sequence' | 'sequence_select' | 'multiple' | 'short_text' | 'numerical' | 'calculated' | 'cloze' | 'essay'
export type TeachingTestOption = { id: string; text: string; images?: TeachingTestQuestionImage[] }
export type TeachingTestQuestionImage = {
  id: string; mime_type: 'image/jpeg'; alt: string
}
export type TeachingTestQuestion = {
  id: string; kind: TeachingTestQuestionKind; text: string; points: number; time_limit_seconds: number | null
  partial_credit: boolean; options: TeachingTestOption[]; buckets: TeachingTestOption[]
  answer?: string | string[] | Record<string, string>
  selection_count?: number
  tolerance?: number; case_sensitive?: boolean
  gaps?: { id: string; answers: string[] }[]
  calculation?: { formula: string; variables: { name: string; min: number; max: number; step: number }[] }
  rubric?: TeachingRubric | null
  source_bank_id?: string; source_bank_version?: number
  images?: TeachingTestQuestionImage[]
}
export type TeachingTestVariant = { id: string; title: string; questions: TeachingTestQuestion[] }
export type TeachingTestOverride = {
  user_id: string; group_id: string; opens_at: string | null; closes_at: string | null; duration_seconds: number | null
  excluded?: boolean; exclusion_reason?: string
}
export type TeachingTestRetakeGrant = {
  id: string; child_test_id: string; user_id: string; group_id: string; source_attempt_id: string
  attempt_id?: string | null; retake_number: number; variant_choice: string; revoked_at?: string | null
  opens_at: string; closes_at: string; duration_seconds: number; created_at: string
  started_at?: string | null; expires_at?: string | null; status: string; published_at?: string | null
  published_attempt_score?: number | null; published_best_score?: number | null
}
export type TeachingTestAdmission = { allowed: boolean; reason: string }
export type TeachingTestResetPolicy = 'keep' | 'all_completed' | 'selected_completed'
export type TeachingTestPublicationDraft = {
  version: number; base_version: number; saved_at: string; definition: TeachingTest
  change_kind: 'settings' | 'definition'
}
export type TeachingTestRepublishCandidate = {
  user_id: string; group_id: string; student_name: string; source_attempt_id: string
  started_at: string; expires_at: string; status: 'in_progress' | 'submitted'
  eligible: boolean; reason: 'active' | 'pending_retake' | 'not_admitted' | null
}
export type TeachingTestRepublishRequest = {
  id: string; version: number; expected_user_id: string; draft_version: number; request_id: string
  confirm_republish: true; reset_policy: TeachingTestResetPolicy; selected_attempt_ids?: string[]
  extend_active_attempts: boolean
}
export type TeachingTestRepublishResult = {
  request_id: string; change_kind: 'settings' | 'definition'; created_retakes: number
  extended_active_attempts: number; skipped_active: number; skipped_pending: number
  new_grade_columns: number; same_grade_scale: boolean
  skipped_ineligible?: number
}
export type TeachingTestTarget = { group_id: string; audience_mode: 'all' | 'subgroups'; subgroup_ids: string[]; student_ids?: string[] | null }
export type TeachingTest = {
  integrity?: IntegrityPolicy
  id: string; course_id: string; course_title?: string; title: string; description: string; status: 'draft' | 'published' | 'closed'
  opens_at: string; closes_at: string; duration_seconds: number; max_points: number; category: string; journal_date: string; work_type: string
  allow_skip: boolean; allow_return: boolean; question_timer_policy: 'continue' | 'lock_on_leave'; restrict_copy: boolean
  bonus_percent: 0 | 10 | 20; bonus_points: number; targets: TeachingTestTarget[]; questions: TeachingTestQuestion[]
  question_count: number; version: number; has_attempts: boolean; results_finalized_at: string | null; review_revision: number; approved_revision: number | null
  can_edit?: boolean; can_review?: boolean; can_close?: boolean; can_republish?: boolean; closed_early_at?: string | null; created_at?: string
  my_admission?: TeachingTestAdmission
  my_archived?: boolean
  my_attempt?: { id: string; status: 'in_progress' | 'submitted'; submitted_at: string | null; published_score?: number | null; published_absent?: boolean; grade_published_at?: string | null } | null
  shuffle_questions?: boolean; shuffle_answers?: boolean; draw_count?: number | null; overrides?: TeachingTestOverride[]
  results_ready_at?: string
  require_access_code?: boolean; restrict_tab_switch?: boolean; discourage_capture?: boolean; allow_external_links?: boolean
  /** Write-only draft input. Never returned in a student test or persisted in public definitions. */
  exam_exit_code?: string
  exam_launch?: 'manual' | 'managed'; exam_exit_policy?: 'after_submit' | 'teacher_code'; testing_mode?: 'standard' | 'exam'; exam_configured?: boolean; exam_browser_keys?: string[]
  qa_own_attempt?: boolean; qa_can_enable?: boolean; qa_can_start?: boolean
  variants?: TeachingTestVariant[]
  base_variant_title?: string
  can_grant_retake?: boolean; retake_grants?: TeachingTestRetakeGrant[]
  is_personal_retake?: boolean; retake_parent_id?: string; retake_parent_title?: string; retake_number?: number
  retake_published_at?: string | null; retake_published_score?: number | null; retake_best_published_score?: number | null
  publication_draft?: TeachingTestPublicationDraft | null
  publication_family_id?: string; publication_revision?: number; current_publication_id?: string
  publication_alias_ids?: string[]
  previous_revisions?: { id: string; revision: number; title: string; status: 'draft' | 'published' | 'closed'; max_points: number; opens_at: string; closes_at: string; created_at: string; attempts: number }[]
}
export type TeachingTestAttempt = {
  integrity_summary?: { status?: IntegrityReport['status']; policy: IntegrityPolicy; watermark: string; events: number; decision: string; last_seen: string; expires_at: string }
  id: string; test_id: string; group_id: string; user_id: string; student_name?: string
  status: 'in_progress' | 'submitted'; started_at: string; expires_at: string; submitted_at: string | null
  current_index: number; answers: Record<string, string | string[] | Record<string, string>>
  opened_at: Record<string, string>; locked: string[]; version: number; elapsed_seconds?: number
  auto_score?: number; score?: number; bonus_score?: number; final_score?: number; reviewed_at?: string | null; review_note?: string; grade_version?: number | null
  question_results?: TeachingTestQuestionResult[]; review_history?: TeachingTestReviewEvent[]; rank?: number | null; bonus_winner?: boolean
  grade_snapshot?: TeachingTestGradeSnapshot | null; current_grade?: TeachingTestGradeSnapshot | null
  question_expires_at?: string | null; current_question?: TeachingTestQuestion | null
  published_score?: number | null; published_absent?: boolean; published_comment?: string; grade_published_at?: string | null
  questions?: TeachingTestQuestion[]; question_count?: number; requires_manual_review?: boolean; practice_score?: number
  published_rubrics?: { question_id: string; text: string; rubric: TeachingRubric; levels: Record<string, string>; points: number; maximum: number }[]
  tab_exit_count?: number; completion_reason?: 'tab_switch' | null
  watermark_surname?: string | null; attempt_number?: number
  variant_id?: string | null; variant_title?: string | null; variant_number?: number | null
  retake_number?: number
}
export function formatTeachingTestWatermark(attempt: Pick<TeachingTestAttempt, 'id' | 'watermark_surname' | 'attempt_number'>) {
  const surname = attempt.watermark_surname?.trim()
  return [surname || 'Xelay', `Спроба №${attempt.attempt_number ?? 1}`, attempt.id.slice(-8).toUpperCase()].join(' · ')
}
export type TeachingTestReviewMode = 'auto' | 'full' | 'zero' | 'custom'
export type TeachingTestGradeSnapshot = { id: string | null; version: number; draft_score?: number | null; draft_comment?: string; draft_absent?: boolean; published_score?: number | null; published_absent?: boolean }
export type TeachingTestQuestionResult = { question_id: string; automatic_points: number; points: number; max_points: number; manual: boolean; mode: TeachingTestReviewMode; reason: string; reviewed_at?: string | null; reviewed_by?: string | null; rubric_levels?: Record<string, string> }
export type TeachingTestReviewEvent = { id: string; question_id: string; old_points: number; new_points: number; mode: TeachingTestReviewMode; reason: string; actor_name: string; created_at: string }
export type TeachingTestAccessCode = { current: string | null; previous: string | null; rotated_at: string | null }
export type TeachingTestAttemptHistory = Pick<TeachingTestAttempt, 'id' | 'test_id' | 'group_id' | 'user_id' | 'student_name' | 'status' | 'started_at' | 'expires_at' | 'submitted_at' | 'version' | 'retake_number' | 'attempt_number' | 'variant_title' | 'variant_number' | 'published_score' | 'published_absent' | 'grade_published_at' | 'score' | 'final_score'>
export type TeachingTestDetail = {
  integrity_report?: IntegrityReport
  integrity_ack?: boolean
  integrity_snapshot_ack?: boolean
  integrity_snapshot?: { jpeg: string; expires_at: string }
  test: TeachingTest; attempt: TeachingTestAttempt | null; attempts: TeachingTestAttempt[]; server_now: string; practice?: boolean
  access_code?: TeachingTestAccessCode; access_error?: string
  attempt_history?: TeachingTestAttemptHistory[]
  republish_candidates?: TeachingTestRepublishCandidate[]
  republish_result?: TeachingTestRepublishResult
}
export type TeachingTestList = { tests: TeachingTest[]; server_now: string }
type TeachingTestAttemptAction = 'start' | 'save_answer' | 'navigate' | 'finish' | 'record_tab_exit'
export interface TeachingTestRepository {
  archive?(action: 'archive' | 'archive_all' | 'restore', input: { groupId: string; courseId?: string; userId: string; attemptId?: string }): Promise<TeachingTestList>
  list(courseId?: string, groupId?: string): Promise<TeachingTestList>
  detail(testId: string): Promise<TeachingTestDetail>
  mutate(action: TeachingTestAttemptAction | 'integrity_snapshot' | 'integrity_snapshot_view' | 'record_integrity' | 'integrity_report' | 'integrity_review' | 'integrity_appeal' | 'save_test' | 'save_override' | 'grant_retake' | 'publish_retake' | 'close_test' | 'save_review' | 'finalize_results' | 'review_results' | 'qa_publish' | 'read_access_code' | 'rotate_access_code' | 'save_published_draft' | 'discard_published_draft' | 'republish_test', payload: Record<string, unknown>): Promise<TeachingTestDetail>
  qaStudent?(action: TeachingTestAttemptAction | 'detail', payload: Record<string, unknown>): Promise<TeachingTestDetail>
}
export function teachingTestError(error: unknown): string {
  const message = error instanceof Error ? error.message : String((error as { message?: string })?.message || '')
  const known: Record<string, string> = {
    TEST_INTEGRITY_PREFLIGHT_REQUIRED: 'Прочитай умови контролю та перевір камеру перед початком.',
    TEST_INTEGRITY_EXPIRED: 'Строк зберігання журналу завершився.',
    TEST_INTEGRITY_CONFIG_INVALID: 'Перевір налаштування контролю тесту.',
    TEST_INTEGRITY_SEB_REQUIRED: 'Максимальний захист потребує автоматичного запуску SEB.',
    TEST_INTEGRITY_LIMIT: 'Ліміт подій журналу досягнуто. Повідом викладача.',
    TEST_MFA_REQUIRED: 'Підтвердь другий фактор у Xelay та повтори запуск.',
    TEST_SEB_LAUNCH_EXPIRED: 'Посилання вже використане або застаріло. Відкрий тест із Xelay ще раз.',
    TEST_SEB_SESSION_EXPIRED: 'Захищений вхід завершився. Запусти SEB із Xelay ще раз.',
    TEST_SEB_EXIT_LOCKED: 'Спочатку здай роботу. Якщо вихід захищений кодом, звернися до викладача.',
    TEST_SEB_EXIT_CODE_INVALID: 'Код виходу: від 6 до 32 латинських літер або цифр, без пробілів.',
    TEST_SEB_EXIT_CODE_LOCKED: 'SEB уже запущено або є спроби. Код виходу цієї роботи змінювати не можна; створіть новий тест.',
    COURSE_MODULE_LOCKED: 'Спочатку виконайте умови відкриття тесту у модулях курсу.',
    COURSE_MODULE_LECTURE_TEST_REQUIRED: 'Цей тест прив’язаний до опублікованої лекції. Спочатку від’єднайте тест або зніміть лекцію з публікації.',
    TEST_CONFLICT: 'Дані вже змінилися. Оновіть тест і повторіть дію.',
    TEST_DRAFT_CONFLICT: 'Чернетка або опублікований тест змінилися. Оновіть дані перед повторною публікацією.',
    TEST_REPUBLISH_SELECTION_CHANGED: 'Вибрані спроби змінилися. Оновіть список і перевірте вибір студентів.',
    TEST_REPUBLISH_CONFIRM_REQUIRED: 'Підтвердьте повторну публікацію та оберіть, кому дозволити нову спробу.',
    TEST_ATTEMPT_CHANGED: 'Ця вкладка належить іншій спробі. Закрийте її та відкрийте потрібну роботу з групи; нова спроба не була змінена.',
    TEST_RETAKE_SOURCE_CHANGED: 'Попередня спроба студента змінилася. Оновіть спроби й дозволи, звірте роботу та підтвердьте новий дозвіл ще раз.',
    TEST_RETAKE_ACTIVE_ATTEMPT: 'Студент ще виконує попередню роботу. Дочекайтеся її завершення або спливу часу.',
    TEST_RETAKE_PENDING: 'Для студента вже є незавершений дозвіл на повторну спробу. Оновіть спроби й дозволи.',
    TEST_RETAKE_IMMUTABLE: 'Це особиста повторна спроба. Її запитання й умови зафіксовані, а опублікований результат збережений в історії.',
    TEST_RETAKE_PENDING_GRADE: 'У початковій клітинці журналу є неопубліковані зміни. Спочатку завершіть їх у журналі, потім оновіть перевірку повторної спроби.',
    TEST_STUDENTS_INVALID: 'Оберіть чинних учасників вибраної групи або підгрупи. Список студентів не може бути порожнім.',
    TEST_HAS_ATTEMPTS: 'Студенти вже почали тест. Змінювати його одержувачів зараз не можна.',
    TEST_FORBIDDEN: 'Цей тест або дія недоступні вашому акаунту.',
    TEST_NOT_ADMITTED: 'Викладач поки не допустив вас до цього тесту. Зверніться до викладача.',
    TEST_INVALID_INPUT: 'Перевірте запитання, відповіді, бали, час і отримувачів.',
    TEST_DEVICE_REQUIRED: 'Для цієї спроби потрібні чинний вхід і доступне сховище браузера. Локальна копія відповідей доступна після відновлення входу.',
    TEST_DEVICE_MISMATCH: 'Цю спробу закріплено за іншим сеансом браузера. Продовжуйте на пристрої, де почали роботу, або зверніться до викладача.',
    TEST_EXAM_BROWSER_REQUIRED: 'Відкрийте тест у Safe Exam Browser з конфігурацією від викладача.',
    TEST_EXAM_CONFIG_REQUIRED: 'Додайте Browser Exam Key з підготовленої конфігурації Safe Exam Browser.',
    TEST_EXAM_CONFIG_INVALID: 'Перевірте Browser Exam Key. Кожен ключ має містити 64 шістнадцяткові символи.',
    TEST_EXAM_REQUEST_EXPIRED: 'Перевірте час на пристрої та повторіть запит. Час тесту визначає сервер.',
    TEST_EXAM_UNAVAILABLE: 'Не вдалося підтвердити екзаменаційний браузер. Перевірте з’єднання й повторіть спробу.',
    TEST_IMMUTABLE: 'Студенти вже почали проходження. Створіть окремий тест для інших умов.',
    TEST_QA_DRAFT_REQUIRED: 'Спочатку збережіть тестову чернетку, а потім відкрийте її й опублікуйте.',
    TEST_NOT_OPEN: 'Тест ще не відкрито або час доступу вже завершився.',
    TEST_CODE_INVALID: 'Цей код не підходить. Попросіть викладача надати чинний код.',
    TEST_CODE_RATE_LIMITED: 'Забагато спроб введення коду. Зачекайте кілька хвилин і спробуйте ще раз.',
    TEST_CODE_UNAVAILABLE: 'Викладач ще не створив код доступу.',
    TEST_ANSWER_LOCKED: 'Час цього запитання завершився або відповідь уже зафіксована.',
    TEST_REQUEST_TIMEOUT: 'Сервер не відповів вчасно. Відповідь залишилась у локальній копії. Перевірте стан збереження; таймер продовжує відлік.',
    TEST_NAVIGATION_BLOCKED: 'Перехід заборонений правилами цього тесту.',
    TEST_RESULTS_NOT_READY: 'Результати можна підготувати після закриття тесту.',
    TEST_REVIEW_REQUIRED: 'Спочатку підготуйте результати та перевірте відповіді.',
    TEST_GRADE_CONFLICT: 'Бали в журналі змінилися після підтвердження перевірки. Оновіть результати, перевірте зміни й підтвердьте їх ще раз.',
    TEST_TARGET_HAS_GRADES: 'У колонці цієї групи вже є оцінки або історія. Залиште групу серед отримувачів, щоб зберегти ці дані.',
    TEST_REVIEW_REASON_REQUIRED: 'Поясніть зміну оцінювання — щонайменше два символи.',
    TEST_MANUAL_REVIEW_REQUIRED: 'Перевірте відкриті відповіді та оцініть їх за критеріями перед затвердженням результатів.',
    TEST_OVERRIDE_STARTED: 'Студент уже почав роботу. Умови цієї спроби зафіксовані.',
    TEST_CLOSE_CONFIRM_REQUIRED: 'Підтвердьте дострокове закриття тесту.',
    TEST_ACTIVE_ATTEMPTS: 'Студенти ще виконують тест. Дочекайтеся завершення їхніх спроб.',
    TEST_NO_SUBMITTED_ATTEMPTS: 'Поки немає зданих робіт для перевірки.',
  }
  return Object.entries(known).find(([code]) => message.includes(code))?.[1]
    || (message.includes('TEACHING_') ? teachingError(error) : 'Не вдалося підтвердити дію. Оновіть дані та перевірте з’єднання.')
}
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await teachingTestRequest(signal => {
    const request = supabase.rpc(name, args)
    // Local isolated repositories may expose a Promise instead of PostgREST.
    return typeof request.abortSignal === 'function' ? request.abortSignal(signal) : request
  })
  if (error?.message?.includes('TEST_EXAM_BROWSER_REQUIRED')) {
    if (name === 'xelay_teaching_test') return teachingExamRequest('detail', { id: args.p_test_id })
    if (name === 'xelay_teaching_test_mutate') return teachingExamRequest(String(args.p_action), args.p_payload as Record<string, unknown>)
  }
  if (error) throw error
  return data as T
}
export function createSupabaseTeachingTestRepository(): TeachingTestRepository {
  async function mutate(name: string, action: string, payload: Record<string, unknown>) {
    if (action === 'integrity_snapshot') return teachingSebRequest(action, payload)
    if (action === 'integrity_snapshot_view') {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw Error('TEST_FORBIDDEN')
      const response = await fetch('/api/teaching-seb', { method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token }, body: JSON.stringify({ action, payload }) })
      const value = await response.json()
      if (!response.ok) throw Error(value.error || 'TEST_EXAM_UNAVAILABLE')
      return value
    }
    const detail = await rpc<TeachingTestDetail>(name, { p_action: action, p_payload: payload })
    if (detail.access_error) throw new Error(detail.access_error)
    return detail
  }
  return {
    async archive(action, input) {
      const result = await rpc<TeachingTestList & { archive_user_id: string }>('xelay_student_test_archive', {
        p_action: action, p_group_id: input.groupId, p_course_id: input.courseId || null,
        p_expected_user_id: input.userId, p_attempt_id: input.attemptId || null,
      })
      if (!result || result.archive_user_id !== input.userId || !Array.isArray(result.tests)) throw new Error('STUDENT_TEST_ARCHIVE_INVALID_RESPONSE')
      return result
    },
    list: (courseId, groupId) => rpc('xelay_teaching_tests', { p_course_id: courseId || null, p_group_id: groupId || null }),
    detail: testId => rpc('xelay_teaching_test', { p_test_id: testId }),
    mutate: (action, payload) => mutate('xelay_teaching_test_mutate', action, payload),
    qaStudent: (action, payload) => mutate('xelay_teaching_test_qa', action, payload),
  }
}
