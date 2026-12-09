import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { ArrowDownToLine, ArrowRight, BookOpen, BrainCircuit, Check, ChevronLeft, ChevronRight, Clock3, FileText, History, Layers3, Lightbulb, Loader2, Maximize2, MessageCircle, MoreHorizontal, PanelLeftClose, PenLine, Play, Plus, RotateCcw, Send, ShieldCheck, Sparkles, Square, SquarePen, Target, X } from 'lucide-react'
import type { MaxStudioCapture } from '../../lib/maxStudio'
import { beginTutorMistakeReview, canUseTutorCaptures, createTutorDemo, createTutorStorageBoundary, emptyTutorProgress, exportTutorRun, isTutorSocialPrompt, parseScopedTutorState, parseTutorState, receiveTutorBundle, storeScopedTutorState, tutorQuizResult, validateTutorRequest, type MaxTutorRequest, type MaxTutorScope, type MaxTutorTransport, type TutorMode, type TutorProgress, type TutorRun, type TutorSource, type TutorState, type TutorStorageBoundary, type TutorStudyFormat } from '../../lib/maxTutor'
import { advanceTutorSelectedContext, buildTutorPersonalFollowUp, createMaxTutorLocalClient, makeTutorOwnSources, parseTutorLocalDraft, type MaxTutorLocalModel, type MaxTutorLocalStatus } from '../../lib/maxTutorLocalClient'
import { inferTutorConversationMode, restoreTutorConversationReference, storeTutorConversationReference, tutorConversationRunIds, tutorConversationRuns, tutorConversationScrollTarget } from '../../lib/maxTutorConversation'
import type { MaxTutorProgressPhase } from '../../lib/maxTutorProgress'
import { sendMaxTutorCoachEvent } from '../../lib/maxTutorCoach'
import { MaxTutorStudyActivity } from './MaxTutorStudyActivity'
import { MaxTutorPlanActivity } from './MaxTutorPlanActivity'
import { MaxTutorQuizWorkspace } from './MaxTutorQuizWorkspace'
import { MaxTutorVoiceControls } from './MaxTutorVoiceControls'
import { MaxTutorWelcomeScene } from './MaxTutorWelcomeScene'
import {StudentGroupMaterialPicker} from './StudentGroupMaterialPicker'
import type {StudentGroupMaterialsClient,StudentMaterialPreview} from '../../lib/studentGroupMaterials'
import { XelayMini } from '../XelayMini'
import './maxTutorAssistant.css'

const load = (boundary: TutorStorageBoundary) => { try { return parseScopedTutorState(localStorage.getItem(boundary.storageKey), boundary) } catch { return parseTutorState(null) } }
const uid = () => `run-${crypto.randomUUID()}`
const time = (value: string) => new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Kyiv' }).format(new Date(value))
function download(run: TutorRun) { const url = URL.createObjectURL(new Blob([exportTutorRun(run)], { type: 'application/json;charset=utf-8' })), a = document.createElement('a'); a.href = url; a.download = 'xelay-miy-navchalnyy-material.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000) }
type TutorActivityChoice = { id: string; mode: TutorMode; studyFormat?: TutorStudyFormat; title: string; description: string; icon: typeof Target; placeholder: string; menu?: boolean }
const ACTIVITY_CHOICES: readonly TutorActivityChoice[] = [
  { id: 'quiz', mode: 'quiz', title: 'Тест', description: 'Запитання з поясненнями та розбором помилок', icon: Target, placeholder: 'З якої теми зробимо тест?' },
  { id: 'cards', mode: 'cards', title: 'Картки', description: 'Короткі запитання й відповіді для повторення', icon: Layers3, placeholder: 'Що хочеш запам’ятати?' },
  { id: 'plan', mode: 'plan', title: 'План підготовки', description: 'Послідовні кроки й завдання у твоєму темпі', icon: Clock3, placeholder: 'До чого готуєшся і скільки маєш часу?' },
  { id: 'true_false', mode: 'quiz', studyFormat: 'true_false', title: 'Правда чи неправда', description: 'Перевір твердження й розбери пояснення', icon: Check, placeholder: 'Яку тему перевіримо?' },
  { id: 'gap_fill', mode: 'explain', studyFormat: 'gap_fill', title: 'Пропуски', description: 'Пригадай потрібні слова й поняття', icon: PenLine, placeholder: 'З якої теми зробимо вправу з пропусками?' },
  { id: 'smart_text', mode: 'explain', studyFormat: 'smart_text', title: 'Інтерактивний урок', description: 'Короткі кроки, терміни та перевірка розуміння', icon: BookOpen, placeholder: 'Яку тему хочеш вивчити?' },
  { id: 'written', mode: 'explain', studyFormat: 'written', title: 'Письмове тренування', description: 'Власна відповідь, критерії й приклад для порівняння', icon: FileText, placeholder: 'Які питання відпрацюємо письмово?' },
  { id: 'exercise', mode: 'explain', studyFormat: 'exercise', title: 'Практична вправа', description: 'Спробуй сам і порівняй з поясненим розв’язанням', icon: Target, placeholder: 'Яку навичку потренуємо?' },
  { id: 'podcast', mode: 'explain', studyFormat: 'podcast', title: 'Навчальний діалог', description: 'Пояснення у формі розмови з озвученням браузером', icon: MessageCircle, placeholder: 'Про що поговоримо в навчальному діалозі?' },
  { id: 'math', menu: false, mode: 'math', title: 'Розбір задачі', description: 'Покрокове пояснення та навчальний графік', icon: BrainCircuit, placeholder: 'Яку задачу розберемо?' },
  { id: 'explain', menu: false, mode: 'explain', title: 'Пояснення', description: 'Складна тема простими словами', icon: Lightbulb, placeholder: 'Що хочеш зрозуміти?' },
]
type TutorSheet = 'start' | 'actions' | 'formats' | 'sources' | 'history'
type OutgoingTutorTurn = { request: MaxTutorRequest; status: 'queued' | 'working' | 'failed' | 'stopped'; phases: MaxTutorProgressPhase[]; error?: string }
const phaseLabels: Record<MaxTutorProgressPhase, string> = { sending: 'Надсилаємо повідомлення', preparing: 'Готуємо запит і перевіряємо доступ', generating: 'Xelay Mini готує відповідь', validating: 'Перевіряємо формат відповіді', saving: 'Зберігаємо розмову' }
const scrollOptions = () => ({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' as const : 'smooth' as const, block: 'nearest' as const })
export type MaxTutorCoachAction = { id: string; type: 'assistant' | 'cards' | 'quiz' | 'plan' | 'mistakes' | 'research'; prompt?: string; source?: { title: string; text: string }; runId?: string; planStepId?: string; fresh?: boolean; studyFormat?: TutorStudyFormat; open?: 'start' | 'formats' | 'sources' | 'history' }
export type MaxTutorSaveState = { saving: boolean; error: string }
export type MaxTutorAssistantProps = { planId?: string; enabled?: boolean; transport?: MaxTutorTransport; scope?: MaxTutorScope; capturedSources?: readonly MaxStudioCapture[]; capturedSourcesScope?: MaxTutorScope; coachAction?: MaxTutorCoachAction; localMode?: boolean; productionMode?: boolean; profileDisplayName?: string; startView?: boolean; onOpenPreparation?: () => void; initialState?: TutorState; onStateChange?: (state: TutorState) => void; onWorkspaceState?: (state: TutorState) => void; saveState?: MaxTutorSaveState; onProgressChange?: (runId: string, progress: TutorProgress) => void; resolveGeneratedRun?: (request: MaxTutorRequest) => TutorRun | undefined; groupMaterials?: StudentGroupMaterialsClient }
export function MaxTutorAssistant({ planId = 'max', enabled = true, transport, scope, capturedSources = [], capturedSourcesScope, coachAction, localMode = false, productionMode = false, profileDisplayName, startView = false, onOpenPreparation, initialState, onStateChange, onWorkspaceState, saveState, onProgressChange, resolveGeneratedRun, groupMaterials }: MaxTutorAssistantProps) {
  const boundary = createTutorStorageBoundary(scope), safeCaptures = canUseTutorCaptures(boundary, scope, capturedSourcesScope) ? capturedSources : []
  // Account and session switches unmount all private requests and local drafts.
  return <ScopedMaxTutorAssistant planId={planId} key={boundary.runtimeKey} enabled={enabled} boundary={boundary} transport={boundary.mode === 'live' ? transport : undefined} capturedSources={safeCaptures} scope={scope} coachAction={coachAction} localMode={localMode} productionMode={productionMode} profileDisplayName={profileDisplayName} startView={startView} onOpenPreparation={onOpenPreparation} initialState={initialState} onStateChange={onStateChange} onWorkspaceState={onWorkspaceState} saveState={saveState} onProgressChange={onProgressChange} resolveGeneratedRun={resolveGeneratedRun} groupMaterials={boundary.mode === 'live' ? groupMaterials : undefined} />
}
function ScopedMaxTutorAssistant({ planId, enabled, transport, capturedSources, boundary, scope, coachAction, localMode, productionMode, profileDisplayName, startView, onOpenPreparation, initialState, onStateChange, onWorkspaceState, saveState, onProgressChange, resolveGeneratedRun, groupMaterials }: { planId: string; enabled: boolean; transport?: MaxTutorTransport; capturedSources: readonly MaxStudioCapture[]; boundary: TutorStorageBoundary; scope?: MaxTutorScope; coachAction?: MaxTutorCoachAction; localMode: boolean; productionMode: boolean; profileDisplayName?: string; startView: boolean; onOpenPreparation?: () => void; initialState?: TutorState; onStateChange?: (state: TutorState) => void; onWorkspaceState?: (state: TutorState) => void; saveState?: MaxTutorSaveState; onProgressChange?: (runId: string, progress: TutorProgress) => void; resolveGeneratedRun?: (request: MaxTutorRequest) => TutorRun | undefined; groupMaterials?: StudentGroupMaterialsClient }) {
  const [state, setState] = useState<TutorState>(() => parseTutorState(null)), [hydrated, setHydrated] = useState(false)
  const [prompt, setPrompt] = useState(''), [note, setNote] = useState(''), [selected, setSelected] = useState<string[]>([]), [attachments, setAttachments] = useState<TutorSource[]>([]), [attachmentWarnings, setAttachmentWarnings] = useState<string[]>([]), [scrollRevision, setScrollRevision] = useState(0)
  const [sheet, setSheet] = useState<TutorSheet | null>(null), [sheetClosing, setSheetClosing] = useState(false), [sourcePane, setSourcePane] = useState<'note' | 'excerpts' | 'group' | null>(null), [selectedFormat, setSelectedFormat] = useState<string | null>(null)
  const [startCard, setStartCard] = useState<'quick' | 'exam'>('quick'), [startMode, setStartMode] = useState<'lesson' | 'chat'>('lesson')
  const [loading, setLoading] = useState(false), [readingFiles, setReadingFiles] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [outgoing, setOutgoing] = useState<OutgoingTutorTurn[]>([])
  const queuedRequests = useRef<MaxTutorRequest[]>([])
  const [consent, setConsent] = useState(false), [reuseSources, setReuseSources] = useState(false), [explicitSources, setExplicitSources] = useState<TutorSource[] | null>(null), [completedRuns, setCompletedRuns] = useState<string[]>([])
  const [useMaterials, setUseMaterials] = useState(true)
  const controller = useRef<AbortController | null>(null), fileController = useRef<AbortController | null>(null), sequence = useRef(0), alive = useRef(true), latest = useRef(state), composer = useRef<HTMLTextAreaElement>(null), fileInput = useRef<HTMLInputElement>(null), end = useRef<HTMLDivElement>(null), stream = useRef<HTMLDivElement>(null), consentSignature = useRef('')
  const latestSaveState = useRef(saveState); latestSaveState.current = saveState
  const newConversationDisabled = loading || Boolean(saveState?.saving)
  const newConversationTitle = loading ? 'Дочекайся відповіді або зупини її перед новим чатом.' : saveState?.saving ? 'Зберігаємо відповіді. Новий чат буде доступний за мить.' : 'Почати новий чат. Попередній залишиться в історії.'
  const draftLatest = useRef({ version: 1 as const, prompt, note, mode: 'explain' as TutorMode, selected, completedRuns })
  latest.current = state; draftLatest.current = { version: 1, prompt, note, mode: 'explain', selected, completedRuns }
  const draftKey = boundary.storageKey + ':draft:v1', formatKey = draftKey + ':format', conversationKey = draftKey + ':conversation'
  const dialog = useRef<HTMLDialogElement>(null), noteInput = useRef<HTMLTextAreaElement>(null), attachButton = useRef<HTMLButtonElement>(null), historyButton = useRef<HTMLButtonElement>(null), returnFocus = useRef<HTMLElement | null>(null), sheetTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const choices = ACTIVITY_CHOICES.filter(choice => planId === 'max' || ['chat', 'explain', 'quiz', 'cards'].includes(choice.mode) && !choice.studyFormat)
  const format = choices.find(choice => choice.id === selectedFormat)
  const availableSources = reuseSources && explicitSources ? explicitSources.map(source => ({ ...source })) : [...makeTutorOwnSources(note, capturedSources, selected), ...attachments]
  const availableSignature = JSON.stringify(availableSources)
  const currentSources = useMaterials ? availableSources : []
  const sourceSignature = JSON.stringify(currentSources)
  const thread = useMemo(() => tutorConversationRuns(state), [state]), activeRun = state.runs.find(run => run.id === state.activeRunId)
  const messages = useMemo(() => [...state.runs].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), [state.runs])
  const personalName = typeof profileDisplayName === 'string' ? profileDisplayName.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 60) : ''
  const greetingHour = Number(new Intl.DateTimeFormat('uk-UA', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Kyiv' }).format(new Date()))
  const greeting = greetingHour < 5 ? 'доброї ночі' : greetingHour < 12 ? 'доброго ранку' : greetingHour < 18 ? 'добрий день' : 'добрий вечір'
  useEffect(() => { consentSignature.current = ''; setConsent(false) }, [sourceSignature])
  useEffect(() => { setUseMaterials(true) }, [availableSignature])
  function commit(update: (current: TutorState) => TutorState) { const next = update(latest.current); latest.current = next; setState(next) }
  useLayoutEffect(() => {
    alive.current = true
    let draft = parseTutorLocalDraft(null); try { draft = parseTutorLocalDraft(localStorage.getItem(draftKey)) } catch { /* Blocked storage leaves a usable unsaved composer. */ }
    setPrompt(draft.prompt); setNote(draft.note); setSelected(draft.selected); setCompletedRuns(draft.completedRuns)
    try { const choice = localStorage.getItem(formatKey); setSelectedFormat(ACTIVITY_CHOICES.some(item => item.id === choice) ? choice : null) } catch { /* A format choice is optional. */ }
    const flush = () => { try { localStorage.setItem(draftKey, JSON.stringify(draftLatest.current)) } catch { /* The visible save warning is handled while mounted. */ } }
    window.addEventListener('pagehide', flush)
    return () => { alive.current = false; controller.current?.abort(); fileController.current?.abort(); if (sheetTimer.current) clearTimeout(sheetTimer.current); sequence.current++; flush(); window.removeEventListener('pagehide', flush) }
  }, [draftKey])
  useEffect(() => { if (hydrated) try { localStorage.setItem(draftKey, JSON.stringify(draftLatest.current)) } catch { setError('Чернетка не збереглася на цьому пристрої. Скопіюй важливий текст перед закриттям сторінки.') } }, [prompt, note, selected, completedRuns, hydrated, draftKey])
  useLayoutEffect(() => {
    let restored = productionMode ? parseTutorState(JSON.stringify(initialState || { version: 1, runs: [], activeRunId: '' })) : load(boundary)
    if (productionMode) try { restored = restoreTutorConversationReference(restored, localStorage.getItem(conversationKey), boundary.userId) } catch { /* Cloud data remains authoritative if UI storage is blocked. */ }
    latest.current = restored; setState(restored); setHydrated(true)
    const flush = () => { try { localStorage.setItem(boundary.storageKey, storeScopedTutorState(latest.current, boundary)); if (productionMode) { const reference = storeTutorConversationReference(latest.current, boundary.userId); if (reference) localStorage.setItem(conversationKey, reference) } } catch { /* Mounted writes surface errors below. */ } }
    window.addEventListener('pagehide', flush)
    return () => { controller.current?.abort(); sequence.current++; flush(); window.removeEventListener('pagehide', flush) }
  }, [boundary.storageKey])
  useEffect(() => { if (hydrated) try { localStorage.setItem(boundary.storageKey, storeScopedTutorState(state, boundary)) } catch { setError('Не вдалося зберегти розмову на пристрої. Завантаж важливу відповідь кнопкою під нею.') } }, [state, hydrated, boundary.storageKey])
  useEffect(() => { if (hydrated && productionMode) try { const reference = storeTutorConversationReference(state, boundary.userId); if (reference) localStorage.setItem(conversationKey, reference) } catch { /* Only the optional UI selection is unavailable; cloud answers are unchanged. */ } }, [state.activeRunId, hydrated, productionMode, conversationKey, boundary.userId])
  const stateChange = useRef(onStateChange), workspaceState = useRef(onWorkspaceState); stateChange.current = onStateChange; workspaceState.current = onWorkspaceState
  useEffect(() => { if (hydrated) { stateChange.current?.(state); workspaceState.current?.(state) } }, [state, hydrated])
  const previousTransport = useRef(transport)
  useLayoutEffect(() => {
    const root = stream.current?.closest?.('.mta-chat') as HTMLElement | null
    if (!root || !window.visualViewport) return
    const viewport = window.visualViewport
    const fit = () => {
      if (!root.isConnected || window.innerWidth > 700) { root.style.removeProperty('--mta-chat-height'); return }
      const top = Math.min(160, Math.max(0, root.getBoundingClientRect().top - viewport.offsetTop))
      root.style.setProperty('--mta-chat-height', `${Math.max(180, viewport.height - top - 12)}px`)
    }
    fit(); viewport.addEventListener('resize', fit); viewport.addEventListener('scroll', fit)
    window.addEventListener('resize', fit)
    return () => { viewport.removeEventListener('resize', fit); viewport.removeEventListener('scroll', fit); window.removeEventListener('resize', fit); root.style.removeProperty('--mta-chat-height') }
  }, [])
  useEffect(() => { if (previousTransport.current !== transport) { queuedRequests.current = []; controller.current?.abort(); controller.current = null; sequence.current++; setLoading(false); setOutgoing(turns => turns.map(turn => ['working', 'queued'].includes(turn.status) ? { ...turn, status: 'stopped' } : turn)); previousTransport.current = transport } }, [transport])
  useEffect(() => { if (!enabled) { queuedRequests.current = []; controller.current?.abort(); fileController.current?.abort(); controller.current = null; sequence.current++; setLoading(false); setReadingFiles(false); setOutgoing(turns => turns.map(turn => ['working', 'queued'].includes(turn.status) ? { ...turn, status: 'stopped' } : turn)) } }, [enabled])
  useEffect(() => { if (loading || outgoing.length || thread.length && tutorConversationScrollTarget(activeRun) === 'end') stream.current?.scrollTo({ top: stream.current.scrollHeight, behavior: scrollOptions().behavior }) }, [thread.length, outgoing.length, loading, state.activeRunId, scrollRevision])
  function focusComposer() { composer.current?.focus(); composer.current?.scrollIntoView(scrollOptions()) }
  function updateProgress(runId: string, update: (progress: TutorProgress) => TutorProgress) {
    if (!alive.current || !enabled) return
    const base = latest.current.runs.find(run => run.id === runId); if (!base) return
    const progress = update(base.progress); if (progress === base.progress) return
    commit(current => ({ ...current, runs: current.runs.map(run => run.id === runId ? { ...run, progress } : run) }))
    // Every inline run keeps its original ID, including earlier tests in a chat.
    onProgressChange?.(runId, progress)
    if (!base.demo && base.progress.submitted.length !== progress.submitted.length) { const quiz = tutorQuizResult(base.bundle, progress); sendMaxTutorCoachEvent(scope, { type: 'quiz', runId, total: quiz.total, answered: quiz.answered, correct: quiz.correct, weakQuestionIds: quiz.mistakes }) }
    if (!base.demo && base.bundle.plan.length && JSON.stringify(base.progress.doneTasks) !== JSON.stringify(progress.doneTasks)) { const total = base.bundle.plan.reduce((sum, block) => sum + block.tasks.length, 0), done = base.bundle.plan.reduce((sum, block) => sum + block.tasks.filter((_, index) => progress.doneTasks.includes(`${block.id}:${index}`)).length, 0); sendMaxTutorCoachEvent(scope, { type: 'plan', planId: `tutor-${runId.slice(0, 73)}`, done, total }) }
  }
  function addRun(value: TutorRun) {
    setExplicitSources(previous => advanceTutorSelectedContext(previous, { type: 'generated' }))
    if (!value.demo && value.bundle.mode !== 'chat') sendMaxTutorCoachEvent(scope, { type: 'ready', runId: value.id, mode: value.bundle.mode })
    commit(current => ({ ...current, runs: [value, ...current.runs.filter(run => run.id !== value.id)].slice(0, 12), activeRunId: value.id }))
    setError(''); setNotice(value.demo ? 'Це окремий підготовлений приклад. Жодного запиту до моделі не було.' : '')
  }
  async function generate() {
    if (!alive.current || !enabled || !transport || readingFiles) return
    if (queuedRequests.current.length >= 5) { setError('У черзі вже п’ять повідомлень. Дочекайся відповіді.'); return }
    const mode = format?.mode || (isTutorSocialPrompt({ mode: 'chat', prompt }) ? 'chat' : inferTutorConversationMode(prompt, currentSources.length)), social = isTutorSocialPrompt({ mode, prompt })
    if (planId !== 'max' && !['chat', 'explain', 'quiz', 'cards'].includes(mode)) { setError('Плани з тестами для кожного кроку та розширені заняття доступні у Максі. У Плюсі можна спілкуватися, створювати тести й картки.'); return }
    if (!social && currentSources.length && (!consent || consentSignature.current !== sourceSignature)) { setError('Дозволь використати обрані матеріали. Повідомлення й обмежений контекст цієї розмови також передаються моделі.'); openSheet('sources', attachButton.current); return }
    let request: MaxTutorRequest
    try {
      const sources = social ? [] : currentSources.map(source => ({ ...source })), conversationRunIds = tutorConversationRunIds(latest.current)
      if (!sources.length && /(?:за\s+мо[їіи][мх]?\s+(?:конспект|матеріал)|(?:цей|цей самий|мій|мой|этот)\s+(?:файл|конспект|документ))/iu.test(prompt)) { setError('Для цього запиту додай конспект, який згадуєш, або просто напиши тему — матеріали не обов’язкові.'); openSheet('sources', attachButton.current); return }
      request = validateTutorRequest({ requestId: uid(), mode, prompt, sources, ...(conversationRunIds.length ? { conversationRunIds } : {}), ...(format?.studyFormat ? { studyFormat: format.studyFormat } : {}) })
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Перевір повідомлення й обрані матеріали.'); return }
    // The submitted turn exists before the network request, independently of the composer.
    setOutgoing(turns => [...turns, { request, status: controller.current ? 'queued' as const : 'working' as const, phases: ['sending' as const] }].slice(-12)); setPrompt(''); setSelectedFormat(null)
    if (controller.current) queuedRequests.current.push(request)
    else await executeRequest(request)
  }
  async function executeRequest(request: MaxTutorRequest) {
    if (!alive.current || !enabled || !transport || controller.current) return
    let completed = false
    const current = ++sequence.current, abort = new AbortController(); controller.current = abort; setLoading(true); setError(''); setNotice('')
    setOutgoing(turns => turns.map(turn => turn.request.requestId === request.requestId ? { ...turn, status: 'working', phases: ['sending'], error: undefined } : turn))
    const timeout = setTimeout(() => abort.abort(), productionMode ? 65000 : 45000)
    try {
      const bundle = await receiveTutorBundle(transport, request, { signal: abort.signal, onProgress: phase => { if (!abort.signal.aborted && current === sequence.current && alive.current) setOutgoing(turns => turns.map(turn => turn.request.requestId === request.requestId ? { ...turn, phases: turn.phases.includes(phase) ? turn.phases : [...turn.phases, phase] } : turn)) } })
      if (abort.signal.aborted || current !== sequence.current || !alive.current) return
      const saved = resolveGeneratedRun?.(request)
      addRun(saved && saved.id === request.requestId && JSON.stringify(saved.bundle) === JSON.stringify(bundle) ? saved : { id: request.requestId, createdAt: new Date().toISOString(), demo: false, request, bundle, progress: emptyTutorProgress(bundle) })
      completed = true
      setOutgoing(turns => turns.filter(turn => turn.request.requestId !== request.requestId))
    } catch (failure) { if (current === sequence.current && alive.current) setOutgoing(turns => turns.map(turn => turn.request.requestId === request.requestId ? { ...turn, status: abort.signal.aborted ? 'stopped' : 'failed', error: abort.signal.aborted ? 'Очікування зупинено. Повідомлення залишилося в розмові.' : failure instanceof Error && (failure.name === 'MaxTutorLocalClientError' || failure.name === 'MaxTutorProductionError') ? failure.message : 'Відповідь не надійшла. Можна повторити цей самий запит.' } : turn)) }
    finally { clearTimeout(timeout); if (current === sequence.current && alive.current) {
      setLoading(false); controller.current = null
      if (completed) {
        const next = queuedRequests.current.shift()
        if (next) {
          // Resolve conversation references only after the preceding answer is saved.
          const request = { ...next, conversationRunIds: tutorConversationRunIds(latest.current) }
          setOutgoing(turns => turns.map(turn => turn.request.requestId === request.requestId ? { ...turn, request } : turn))
          void executeRequest(request)
        }
      } else {
        queuedRequests.current = []
        setOutgoing(turns => turns.map(turn => turn.status === 'queued' ? { ...turn, status: 'stopped', error: 'Чергу призупинено. Повідомлення не надсилалося; можна повторити його вручну.' } : turn))
      }
    } }
  }
  function cancel() { queuedRequests.current = []; controller.current?.abort(); controller.current = null; sequence.current++; setLoading(false); setOutgoing(turns => turns.map(turn => ['working', 'queued'].includes(turn.status) ? { ...turn, status: 'stopped', error: 'Очікування зупинено. Повідомлення залишилося в розмові.' } : turn)) }
  function editOutgoing(turn: OutgoingTutorTurn) { if (loading) return; setPrompt(turn.request.prompt); setSelectedFormat(ACTIVITY_CHOICES.find(choice => choice.mode === turn.request.mode && choice.studyFormat === turn.request.studyFormat)?.id || null); setOutgoing(turns => turns.filter(value => value.request.requestId !== turn.request.requestId)); focusComposer() }
  function followUp(run: TutorRun, next: TutorMode) {
    if (loading || !enabled) return
    commit(current => ({ ...current, activeRunId: run.id }))
    setExplicitSources(previous => advanceTutorSelectedContext(previous, { type: 'follow_up', request: run.request })); setReuseSources(true); setConsent(false)
    setSelectedFormat(ACTIVITY_CHOICES.some(choice => choice.mode === next) ? next : null); setPrompt(buildTutorPersonalFollowUp(run, next)); focusComposer()
  }
  function finishQuiz(runId: string) {
    const run = latest.current.runs.find(value => value.id === runId); if (!run) return
    const result = tutorQuizResult(run.bundle, run.progress); if (!result.total || result.answered !== result.total) return
    setCompletedRuns(ids => [runId, ...ids.filter(id => id !== runId)].slice(0, 12))
    if (!run.demo) sendMaxTutorCoachEvent(scope, { type: 'quiz', runId, total: result.total, answered: result.answered, correct: result.correct, weakQuestionIds: result.mistakes })
  }
  function openHistory(runId: string) { if (loading) return; fileController.current?.abort(); fileController.current = null; setReadingFiles(false); setOutgoing([]); commit(current => ({ ...current, activeRunId: runId })); setScrollRevision(value => value + 1); closeSheet(false); setConsent(false); setExplicitSources(previous => advanceTutorSelectedContext(previous, { type: 'history' })); setReuseSources(false); setNotice('Відкрито збережену розмову. Її матеріали не надсилаються автоматично.') }
  function newConversation() { if (!alive.current || loading || controller.current || latestSaveState.current?.saving) return; fileController.current?.abort(); fileController.current = null; setReadingFiles(false); setOutgoing([]); commit(current => ({ ...current, activeRunId: '' })); setPrompt(''); setNote(''); setSelected([]); setAttachments([]); setAttachmentWarnings([]); setExplicitSources(null); closeSheet(false, composer.current); setSourcePane(null); consentSignature.current = ''; setConsent(false); setReuseSources(false); setSelectedFormat(null); setError(''); setNotice(''); focusComposer() }
  useEffect(() => {
    if (!coachAction) return
    if (coachAction.runId) { if (latest.current.runs.some(run => run.id === coachAction.runId)) openHistory(coachAction.runId); return }
    if (coachAction.fresh) { fileController.current?.abort(); fileController.current = null; setReadingFiles(false); commit(current => ({ ...current, activeRunId: '' })); setNote(''); setSelected([]); setAttachments([]); setAttachmentWarnings([]); setExplicitSources(null); setReuseSources(false); setSelectedFormat(null); setError(''); setNotice(''); consentSignature.current = ''; setConsent(false) }
    if (coachAction.prompt || coachAction.source || coachAction.fresh) {
      if (typeof coachAction.prompt === 'string') setPrompt(coachAction.prompt.slice(0, 2400)); else if (coachAction.fresh) setPrompt(coachAction.type === 'plan' ? 'Склади план підготовки з тестом до кожного кроку. Теми: ' : '')
      if (coachAction.source && typeof coachAction.source.text === 'string' && typeof coachAction.source.title === 'string') { setNote([coachAction.source.title, coachAction.source.text].join('\n\n').slice(0, 12000)); setSelected([]); setAttachments([]); setAttachmentWarnings([]); setExplicitSources(null); setReuseSources(false) }
      setConsent(false); consentSignature.current = ''; setSelectedFormat(coachAction.studyFormat ? ACTIVITY_CHOICES.find(choice => choice.studyFormat === coachAction.studyFormat)?.id || null : ACTIVITY_CHOICES.some(choice => choice.id === coachAction.type) ? coachAction.type : null); focusComposer(); if (coachAction.open) { if (coachAction.open === 'sources') setSourcePane('note'); openSheet(coachAction.open, attachButton.current) } return
    }
    if (['quiz', 'cards', 'plan'].includes(coachAction.type)) { if (activeRun) followUp(activeRun, coachAction.type as TutorMode); else { setPrompt(coachAction.type === 'quiz' ? 'Створи тренувальний тест на тему: ' : coachAction.type === 'cards' ? 'Створи картки для повторення на тему: ' : 'Склади план підготовки до іспиту з тестом до кожної теми.'); focusComposer() } }
    else if (coachAction.type === 'mistakes' && activeRun) followUp(activeRun, 'explain')
    else focusComposer()
    if (coachAction.studyFormat) setSelectedFormat(ACTIVITY_CHOICES.find(choice => choice.studyFormat === coachAction.studyFormat)?.id || null)
    if (coachAction.open) { if (coachAction.open === 'sources') setSourcePane('note'); openSheet(coachAction.open, attachButton.current) }
  }, [coachAction?.id])
  useEffect(() => { if (hydrated) try { if (selectedFormat) localStorage.setItem(formatKey, selectedFormat); else localStorage.removeItem(formatKey) } catch { /* Saving a format choice never blocks a conversation. */ } }, [selectedFormat, hydrated, formatKey])
  function openSheet(next: TutorSheet, opener?: HTMLElement | null) {
    if (sheetTimer.current) { clearTimeout(sheetTimer.current); sheetTimer.current = null }
    if (!sheet && opener) returnFocus.current = opener
    setSheetClosing(false); setSheet(next)
  }
  function closeSheet(restore = true, focus?: HTMLElement | null) {
    if (!sheet) { if (focus) focus.focus(); return }
    if (sheetTimer.current) clearTimeout(sheetTimer.current)
    const target = focus || (restore ? returnFocus.current : null)
    setSheetClosing(true)
    sheetTimer.current = setTimeout(() => { if (!alive.current) return; dialog.current?.close(); setSheet(null); setSheetClosing(false); sheetTimer.current = null; target?.focus(); returnFocus.current = null }, 280)
  }
  function openPreparationFromSheet() {
    if (!onOpenPreparation) return
    // The destination can suspend and hide this subtree immediately. Release
    // the browser's modal top layer before navigation, not after an animation.
    if (sheetTimer.current) { clearTimeout(sheetTimer.current); sheetTimer.current = null }
    dialog.current?.close(); setSheet(null); setSheetClosing(false); returnFocus.current = null
    onOpenPreparation()
  }
  useEffect(() => {
    if (!sheet) return
    const modal = dialog.current
    if (!modal) return
    const anchor = sheet === 'history' ? historyButton.current : attachButton.current
    const bounds = anchor?.getBoundingClientRect?.(), width = typeof window.innerWidth === 'number' ? window.innerWidth : 1024, height = typeof window.innerHeight === 'number' ? window.innerHeight : 768
    if (bounds && modal.style) { modal.style.setProperty('--mta-popover-left', Math.max(14, Math.min(bounds.left, width - (sheet === 'sources' ? 520 : 360) - 14)) + 'px'); modal.style.setProperty('--mta-popover-bottom', Math.max(14, height - bounds.top + 10) + 'px'); modal.style.setProperty('--mta-popover-top', Math.max(14, bounds.bottom + 10) + 'px') }
    if (!modal.open) modal.showModal()
    const focusable = modal.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex="0"]')
    ;(focusable || modal).focus()
    return () => { if (modal.open) modal.close() }
  }, [sheet])
  function trapSheetFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'Escape') { event.preventDefault(); closeSheet(); return }
    if (event.key !== 'Tab') return
    const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]):not([hidden]), textarea:not([disabled]), [tabindex="0"]') || []).filter(control => control.getClientRects().length > 0)
    if (!controls.length) { event.preventDefault(); dialog.current?.focus(); return }
    const first = controls[0], last = controls[controls.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }
  function chooseFormat(id: string) {
    if (!ACTIVITY_CHOICES.some(choice => choice.id === id)) return
    setSelectedFormat(id); closeSheet(false, composer.current)
  }
  async function attachFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []); event.target.value = ''
    if (!files.length || loading || readingFiles || !enabled || fileController.current) return
    const abort = new AbortController(); fileController.current = abort; setReadingFiles(true); setError('')
    try {
      const { readMaxTutorAttachments } = await import('../../lib/maxTutorAttachments')
      const result = await readMaxTutorAttachments(files, { signal: abort.signal })
      if (!alive.current || abort.signal.aborted) return
      if (makeTutorOwnSources(note, capturedSources, selected).length + attachments.length + result.sources.length > 3) { setError('Залиш до трьох матеріалів на одну розмову. Прибери зайві у вкладеннях і додай файл ще раз.'); return }
      setAttachments(previous => [...previous, ...result.sources]); setAttachmentWarnings(previous => [...previous, ...result.warnings]); setReuseSources(false); setConsent(false); openSheet('sources', attachButton.current)
      if (result.warnings.length) setNotice(result.warnings.join(' '))
    } catch (failure) { if (alive.current && !abort.signal.aborted) setError(failure instanceof Error ? failure.message : 'Не вдалося прочитати файл. Можна вставити потрібний текст у конспект.') }
    finally { if (fileController.current === abort) { if (alive.current) setReadingFiles(false); fileController.current = null } }
  }
  function attachGroupMaterial(preview: StudentMaterialPreview) {
    if (!enabled || loading) return
    const next = [...attachments.filter(source => source.id !== preview.source.id), preview.source]
    const sources = [...makeTutorOwnSources(note, capturedSources, selected), ...next]
    try { validateTutorRequest({ requestId: 'material-selection', mode: 'explain', prompt: 'Поясни матеріал', sources }) }
    catch { throw Error('Забагато матеріалів для одного повідомлення. Залиш до трьох і прибери зайвий текст або вкладення.') }
    setAttachments(next); setReuseSources(false); setConsent(false); setError('')
    if (preview.truncated) setAttachmentWarnings(previous => [...previous, preview.source.title + ': додано лише доступний фрагмент. Переглянь вибраний текст нижче.'])
    setNotice('Матеріал групи додано. Переглянь текст і дозволь надіслати його помічнику.')
  }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void generate() } }
  function openDemo() { if (!enabled || loading) return; const id = uid(), demo = createTutorDemo(id, 'quiz'); addRun({ id, createdAt: new Date().toISOString(), demo: true, ...demo, progress: emptyTutorProgress() }) }
  return <section className={`mta mta-chat${startView && !thread.length && !outgoing.length ? ' mta-start-view' : ''}`} aria-label="Мій навчальний помічник">
    <header className="mta-chat-heading"><button type="button" className="mta-chat-new" disabled={newConversationDisabled} aria-label="Новий чат зі збереженням історії" title={newConversationTitle} onClick={newConversation}><SquarePen size={18} aria-hidden="true" /><span>Новий чат</span></button><span className="mta-chat-name">Xelay Mini<span>{planId === 'plus' ? 'Плюс' : 'Макс'}</span></span><button ref={historyButton} type="button" className="mta-chat-history-trigger" disabled={loading} aria-label="Відкрити історію розмов" aria-expanded={sheet === 'history'} title="Мої розмови" onClick={() => openSheet('history', historyButton.current)}><History size={19} /></button></header>
    {!enabled && <div className="mta-banner"><ShieldCheck size={16} />Збережені розмови доступні для читання й експорту. Для нових запитів потрібен активний Плюс або Макс.</div>}
    <div className="mta-chat-workspace"><div className="mta-chat-main">
      <div ref={stream} className="mta-chat-stream" role="log" aria-label="Розмова з навчальним помічником" aria-live="polite" aria-relevant="additions">
        {!thread.length && !outgoing.length && <div className="mta-chat-welcome">{startView ? <><p className="mta-personal-greeting">{personalName ? `${personalName}, ${greeting}!` : `${greeting.charAt(0).toUpperCase()}${greeting.slice(1)}!`}<span aria-hidden="true">{greetingHour >= 18 || greetingHour < 5 ? '☾' : '✧'}</span></p><MaxTutorWelcomeScene active={enabled&&!loading&&!sheet}><XelayMini size={148} animated={enabled&&!loading&&!sheet}/></MaxTutorWelcomeScene><button type="button" className="mta-mini-start" aria-label="Почати навчання з Xelay Mini" disabled={!enabled || loading} onClick={event => { setStartCard('quick'); setStartMode('lesson'); openSheet('start', event.currentTarget) }}><strong>Почати</strong></button><p className="mta-start-caption">Розберімося разом.</p><div className="mta-start-shortcuts"><button type="button" disabled={!enabled || loading} onClick={() => { chooseFormat('quiz') }}><Target size={14}/>Перевір себе</button><button type="button" disabled={!enabled || loading} onClick={() => { chooseFormat('smart_text') }}><BookOpen size={14}/>Вивчи тему</button><button type="button" disabled={!enabled || loading} onClick={() => { setSelectedFormat(null); focusComposer() }}><MessageCircle size={14}/>Просто запитай</button></div></> : <><XelayMini size={96} animated={enabled&&!loading&&!sheet}/><h3>{personalName ? `${personalName}, що сьогодні розберемо?` : 'Що сьогодні розберемо?'}</h3></>}{!transport && <p>{productionMode ? 'Нові запити поки недоступні. Твої розмови залишаються в історії.' : localMode ? 'Підключи модель у локальній панелі вище.' : 'Модель не підключена. Окремий приклад доступний у меню «+».'}</p>}</div>}
        {thread.map(run => <TutorRunMessage key={run.id} run={run} active={run.id === state.activeRunId} scrollRevision={scrollRevision} enabled={enabled} loading={loading} completed={completedRuns.includes(run.id)} productionMode={productionMode} ownerKey={boundary.runtimeKey} saveState={saveState} planStepId={coachAction?.runId === run.id ? coachAction.planStepId : undefined} planSelectionRevision={coachAction?.runId === run.id ? coachAction.id : undefined} onProgress={update => updateProgress(run.id, update)} onFinish={() => finishQuiz(run.id)} onReview={() => setCompletedRuns(ids => ids.filter(id => id !== run.id))} onFollowUp={next => followUp(run, next)} />)}
        {outgoing.map(turn => <article key={turn.request.requestId} className="mta-chat-turn mta-outgoing-turn" data-tutor-request={turn.request.requestId}>
          <div className="mta-user-message"><span>Ти</span><p>{turn.request.prompt}</p><small>{turn.request.sources.length ? <><FileText size={12}/>{turn.request.sources.length} матеріали до цього повідомлення</> : turn.request.mode === 'chat' ? 'Розмова' : 'За темою · без вкладень'}</small></div>
          {turn.status === 'queued' ? <p className="mta-queued-message" role="status">У черзі. Врахую після поточної відповіді.</p> : turn.status === 'working' ? <div className="mta-chat-thinking mta-request-progress" role="status" aria-label="Хід роботи помічника"><span className="mta-chat-mark mta-mini-working"><XelayMini size={42} animated thinking/></span><div><strong>{phaseLabels[turn.phases[turn.phases.length - 1]]}</strong><ol>{turn.phases.map((phase, index) => <li key={phase} className={index === turn.phases.length - 1 ? 'is-current' : 'is-done'}>{index === turn.phases.length - 1 ? <Loader2 size={12}/> : <Check size={12}/>}<span>{phaseLabels[phase]}</span></li>)}</ol></div></div> : <div className="mta-outgoing-recovery" role="status"><p>{turn.error || 'Очікування відповіді зупинено.'}</p><div><button type="button" disabled={!enabled || !transport || loading} onClick={() => void executeRequest(turn.request)}><RotateCcw size={14}/>Повторити запит</button><button type="button" disabled={loading} onClick={() => editOutgoing(turn)}><PenLine size={14}/>Редагувати повідомлення</button></div></div>}
        </article>)}
        <div ref={end} />
      </div>
      <div className="mta-chat-composer-wrap">
        {(error || notice) && <div className={`mta-notice ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}><span>{error || notice}</span><button type="button" aria-label="Закрити повідомлення помічника" onClick={() => { setError(''); setNotice('') }}><X size={14} /></button></div>}
        <div className="mta-composer mta-chat-composer">
          {(format || availableSources.length > 0) && <div className="mta-composer-chips">{format && <button type="button" className="mta-format-chip" aria-label={`Прибрати формат ${format.title}`} disabled={loading} onClick={() => setSelectedFormat(null)}><format.icon size={13} />{format.title}<X size={12} /></button>}{currentSources.length > 0 && <button type="button" className={`mta-material-chip ${consent ? '' : 'needs-consent'}`} disabled={loading} onClick={() => openSheet('sources', attachButton.current)}><FileText size={13} />Матеріали: {currentSources.length}{!consent && <i aria-label="Потрібна згода" />}</button>}{currentSources.length > 0 && <button type="button" aria-label="Не використовувати матеріали в повідомленні" title="Спілкуватися без матеріалів, зберігши їх чернетку" disabled={loading} onClick={() => setUseMaterials(false)}><X size={13}/></button>}{!useMaterials && availableSources.length > 0 && <button type="button" disabled={loading} onClick={() => { setUseMaterials(true); openSheet('sources', attachButton.current) }}><FileText size={13}/>Додати мої матеріали</button>}</div>}
          <textarea ref={composer} aria-label="Повідомлення навчальному помічнику" value={prompt} maxLength={2400} disabled={!enabled} rows={2} onKeyDown={keyDown} onChange={event => setPrompt(event.target.value)} placeholder={format?.placeholder || (thread.length ? 'Запитай далі…' : 'Напиши запитання…')} />
          <div className="mta-chat-composer-actions"><button ref={attachButton} type="button" className={`mta-attach ${sheet ? 'active' : ''}`} aria-label="Додати матеріали до розмови" aria-expanded={sheet !== null} disabled={loading || !enabled} title="Додати матеріал або створити тренування" onClick={() => openSheet('actions', attachButton.current)}><Plus size={20} /></button><MaxTutorVoiceControls ownerKey={boundary.runtimeKey} variant="composer" disabled={!enabled || loading} text={activeRun ? [activeRun.bundle.introduction, ...activeRun.bundle.steps.map(step => `${step.title}. ${step.body}`)].join('\n\n') : ''} onDictation={transcript => { if (alive.current && enabled && !loading) { setPrompt(value => [value.trim(), transcript].filter(Boolean).join(' ' ).slice(0, 2400)); focusComposer() } }} /><span className="mta-composer-spacer" />{readingFiles && <span className="mta-reading-label" role="status"><Loader2 size={14} />Читаємо файл…</span>}{loading && <button type="button" className="mta-send" aria-label="Зупинити відповідь помічника" onClick={cancel}><Square size={15} /></button>}<button type="button" className="mta-send" aria-label="Надіслати повідомлення" disabled={!enabled || !transport || !prompt.trim() || readingFiles} onClick={() => void generate()}><Send size={18} /></button></div>
        </div>
        <input ref={fileInput} type="file" accept=".txt,.md,.doc,.docx,.pdf,text/plain,text/markdown,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf" multiple hidden onChange={event => void attachFiles(event)} />
        <details className="mta-chat-disclaimer"><summary>Приватність розмови · OpenAI</summary><p>Розмова, ім’я та обмежений навчальний контекст передаються OpenAI. Матеріали надсилаємо лише з твоєї згоди. Перевіряй важливе.</p></details>
      </div>
    </div></div>
    {sheet && <dialog ref={dialog} className={`mta-action-dialog mta-sheet-${sheet} ${sheetClosing ? 'is-closing' : ''}`} aria-label={sheet === 'start' ? 'Почати навчання з Xelay Mini' : sheet === 'history' ? 'Історія моїх розмов' : sheet === 'sources' ? 'Матеріали для цієї розмови' : sheet === 'formats' ? 'Створити навчальний матеріал' : 'Можливості помічника'} tabIndex={-1} onKeyDown={trapSheetFocus} onCancel={event => { event.preventDefault(); closeSheet() }} onClick={event => { if (event.target === event.currentTarget) closeSheet() }}>
      <div className="mta-sheet-surface"><div className="mta-sheet-grabber" aria-hidden="true" /><header className="mta-sheet-heading">{sheet === 'formats' || sheet === 'sources' ? <button type="button" aria-label="Назад до можливостей помічника" onClick={() => openSheet('actions')}><ChevronLeft size={18} /></button> : <span />}<h3>{sheet === 'start' ? 'Як сьогодні навчаємося?' : sheet === 'history' ? 'Мої розмови' : sheet === 'sources' ? 'Додай матеріали' : sheet === 'formats' ? 'Створити матеріал' : 'Чим допомогти?'}</h3><button type="button" aria-label="Закрити меню помічника" onClick={() => closeSheet()}><X size={17} /></button></header>
        {sheet === 'start' && <div className={`mta-start-cards ${startCard === 'exam' ? 'exam-active' : ''}`}><section className={`mta-start-card ${startCard === 'quick' ? 'active' : ''}`}><button type="button" className="mta-start-card-heading" aria-expanded={startCard === 'quick'} onClick={() => setStartCard('quick')}><Sparkles size={24}/><span>Швидка допомога<small>Пояснення, тести та картки</small></span></button>{startCard === 'quick' && <div className="mta-start-card-content"><div className="mta-start-mode-tabs" aria-label="Спосіб навчання"><button type="button" aria-pressed={startMode === 'lesson'} onClick={() => setStartMode('lesson')}><BookOpen size={15}/>Урок</button><button type="button" aria-pressed={startMode === 'chat'} onClick={() => setStartMode('chat')}><MessageCircle size={15}/>Розмова</button><button type="button" disabled={!enabled || readingFiles} onClick={() => { openSheet('sources'); fileInput.current?.click() }}><FileText size={15}/>Файл</button></div>{startMode === 'lesson' ? <><div className="mta-start-lesson-grid">{choices.filter(choice => ['quiz', 'cards', 'true_false', 'gap_fill', 'smart_text', 'written'].includes(choice.id)).map(choice => <button type="button" key={choice.id} disabled={!enabled || loading} onClick={() => { chooseFormat(choice.id) }}><choice.icon size={24}/><strong>{choice.title}</strong><small>{choice.description}</small></button>)}</div><button type="button" className="mta-start-all" onClick={() => openSheet('formats')}>Усі формати<ArrowRight size={15}/></button></> : <div className="mta-start-chat-choice"><MessageCircle size={30}/><h4>Питай як у звичайній розмові.</h4><p>Можна просто привітатися, поділитися думками, попросити пояснення чи підтримку. Файл не обов’язковий.</p><button type="button" className="mta-sheet-done" onClick={() => { setSelectedFormat(null); closeSheet(false, composer.current) }}>До розмови<ArrowRight size={16}/></button></div>}</div>}</section>{planId === 'max' && <section className={`mta-start-card mta-start-exam ${startCard === 'exam' ? 'active' : ''}`}><button type="button" className="mta-start-card-heading" aria-expanded={startCard === 'exam'} onClick={() => setStartCard('exam')}><Clock3 size={24}/><span>Скоро іспит?<small>План підготовки за темами</small></span></button>{startCard === 'exam' && <div className="mta-start-card-content"><h4>План до дати іспиту</h4><ol><li>Обери предмет і дату іспиту.</li><li>Назви теми та свою ціль. Конспект можна додати за бажанням.</li><li>Отримай план, відмічай кроки та повторюй складне.</li></ol>{onOpenPreparation ? <button type="button" className="mta-sheet-done" onClick={openPreparationFromSheet}>Створити підготовку<ArrowRight size={16}/></button> : <button type="button" className="mta-sheet-done" onClick={() => { chooseFormat('plan'); setPrompt('Склади план підготовки до іспиту з тестом до кожної теми.') }}>Скласти план<ArrowRight size={16}/></button>}</div>}</section>}</div>}
        {sheet === 'actions' && <div className="mta-sheet-options">{groupMaterials && <button type="button" disabled={!enabled || loading || readingFiles} onClick={() => { setSourcePane('group'); openSheet('sources') }}><BookOpen size={20}/><span><strong>Матеріали групи</strong><small>Вибери збережений матеріал</small></span><ChevronRight size={16}/></button>}<button type="button" disabled={!enabled || loading || readingFiles} onClick={() => { openSheet('sources'); fileInput.current?.click() }}><FileText size={20} /><span><strong>Додати файл</strong><small>Конспект, PDF або документ Word</small></span><Plus size={16} /></button><button type="button" disabled={!enabled || loading} onClick={() => { setSourcePane('note'); setReuseSources(false); openSheet('sources') }}><PenLine size={20} /><span><strong>Написати конспект</strong><small>Встав текст, який хочеш розібрати</small></span><ChevronRight size={16} /></button>{capturedSources.length > 0 && <button type="button" disabled={!enabled || loading} onClick={() => { setSourcePane('excerpts'); setReuseSources(false); openSheet('sources') }}><BookOpen size={20} /><span><strong>Мої виписки</strong><small>Обери збережені фрагменти матеріалів</small></span><ChevronRight size={16} /></button>}<div className="mta-sheet-divider" /><button type="button" disabled={!enabled || loading} onClick={() => openSheet('formats')}><Sparkles size={20} /><span><strong>Створити матеріал</strong><small>Тест, картки або план підготовки</small></span><ChevronRight size={16} /></button>{!productionMode && <><div className="mta-sheet-divider" /><button type="button" disabled={!enabled || loading} onClick={() => { openDemo(); closeSheet(false, composer.current) }}><Play size={20} /><span><strong>Навчальний приклад</strong><small>Окремий підготовлений приклад без моделі</small></span><ChevronRight size={16} /></button><p className="mta-example-disclosure">Це приклад для ознайомлення. Він не використовує твої матеріали.</p></>}</div>}
        {sheet === 'formats' && <div className="mta-sheet-options mta-format-options">{choices.filter(choice => choice.menu !== false).map(choice => <button type="button" key={choice.id} disabled={!enabled || loading} aria-pressed={selectedFormat === choice.id} onClick={() => chooseFormat(choice.id)}><choice.icon size={22} /><span><strong>{choice.title}</strong><small>{choice.description}</small></span>{selectedFormat === choice.id ? <Check size={16} /> : <ChevronRight size={16} />}</button>)}</div>}
        {sheet === 'sources' && <div className="mta-chat-sources"><div className="mta-source-tiles"><button type="button" disabled={!enabled || loading || readingFiles} onClick={() => fileInput.current?.click()}><FileText size={23} /><strong>Файли</strong><small>PDF, Word, текст</small></button><button type="button" className={sourcePane === 'note' ? 'active' : ''} disabled={!enabled || loading} onClick={() => { setSourcePane('note'); setReuseSources(false); noteInput.current?.focus() }}><PenLine size={23} /><strong>Описати</strong><small>Свій конспект чи уривок</small></button></div>
          {groupMaterials && <button type="button" className="mta-own-excerpts" disabled={!enabled || loading || readingFiles} aria-expanded={sourcePane === 'group'} onClick={() => setSourcePane(sourcePane === 'group' ? null : 'group')}><BookOpen size={17}/><span>Матеріали групи<small>Конспекти та файли, до яких ти маєш доступ</small></span><ChevronRight size={16}/></button>}
          {groupMaterials && sourcePane === 'group' && <StudentGroupMaterialPicker client={groupMaterials} disabled={!enabled || loading || readingFiles} selectedIds={attachments.map(source => source.id)} onAttach={attachGroupMaterial}/>}
          {capturedSources.length > 0 && <button type="button" className="mta-own-excerpts" disabled={!enabled || loading} onClick={() => { setSourcePane(sourcePane === 'excerpts' ? null : 'excerpts'); setReuseSources(false) }}><BookOpen size={17} /><span>Мої виписки<small>{capturedSources.length} збережених фрагментів</small></span><ChevronRight size={16} /></button>}
          {!reuseSources && (sourcePane === 'note' || note.trim()) && <label className="mta-note-label">Мій конспект<textarea ref={noteInput} aria-label="Власний текст для помічника" value={note} maxLength={12000} disabled={!enabled || loading} onChange={event => { setNote(event.target.value); setReuseSources(false) }} placeholder="Встав потрібний фрагмент тексту…" /></label>}
          {!reuseSources && attachments.map((source, index) => <div key={`${source.id}:${index}`} className="mta-attachment-preview"><div className="mta-attachment-chip"><FileText size={15} /><span>{source.title}</span><button type="button" disabled={loading} aria-label={`Прибрати вкладення ${source.title}`} onClick={() => setAttachments(values => values.filter((_, at) => at !== index))}><X size={14} /></button></div><details><summary>Переглянути вибраний текст</summary><pre>{source.text}</pre></details></div>)}
          {attachmentWarnings.length > 0 && <div className="mta-attachment-warnings" role="status">{attachmentWarnings.map((warning, index) => <p key={index}>{warning}</p>)}</div>}
          {!reuseSources && (sourcePane === 'excerpts' || selected.length > 0) && capturedSources.length > 0 && <fieldset disabled={!enabled || loading}><legend>Мої виписки з матеріалів</legend>{capturedSources.slice(-100).map(capture => <label className="mta-source-choice" key={capture.id}><input type="checkbox" checked={selected.includes(capture.id)} onChange={event => { if (event.target.checked && selected.length + (note.trim() ? 1 : 0) + attachments.length >= 3) { setError('Для розмови обери до трьох матеріалів.'); return } setSelected(ids => event.target.checked ? [...ids, capture.id] : ids.filter(id => id !== capture.id)) }} /><span><strong>{capture.title}</strong><small>{capture.sourceTitle}{capture.page ? ` · с. ${capture.page}` : ''}</small></span></label>)}</fieldset>}
          {reuseSources && explicitSources && <div className="mta-reuse-sources"><BookOpen size={15} /><div><strong>Матеріали попередньої відповіді</strong>{explicitSources.map(source => <details key={source.id}><summary>{source.title}</summary><pre>{source.text}</pre></details>)}</div><button type="button" disabled={loading} onClick={() => { setReuseSources(false); setExplicitSources(previous => advanceTutorSelectedContext(previous, { type: 'clear' })) }}>Інші</button></div>}
          {currentSources.length > 0 && transport && <label className="mta-source-consent"><input type="checkbox" checked={consent} disabled={!enabled || loading} onChange={event => { consentSignature.current = event.target.checked ? sourceSignature : ''; setConsent(event.target.checked) }} /><span>Дозволяю використати вибрані матеріали в цій розмові та надіслати їх OpenAI.</span></label>}
          <p className="mta-sheet-privacy">До 3 матеріалів. Інші дані груп і офіційні тести не додаються. Фото й скани поки заміни розпізнаним текстом.</p><button type="button" className="mta-sheet-done" disabled={readingFiles} onClick={() => closeSheet(false, composer.current)}>Готово<Check size={15} /></button>
        </div>}
        {sheet === 'history' && <div className="mta-chat-history"><button type="button" className="mta-history-new" disabled={newConversationDisabled} title={newConversationTitle} onClick={newConversation}><Plus size={17} aria-hidden="true" />Новий чат</button>{messages.length ? <div>{messages.map(run => <button type="button" key={run.id} className={run.id === state.activeRunId ? 'active' : ''} disabled={loading} onClick={() => openHistory(run.id)}><MessageCircle size={16} /><span><strong>{run.bundle.title}</strong><small>{run.demo ? 'Навчальний приклад · ' : ''}{time(run.createdAt)}</small></span></button>)}</div> : <p>Тут з’являться твої збережені розмови.</p>}<footer>Останні 12 відповідей. Старі результати можна зберегти окремо під відповіддю.</footer></div>}
      </div>
    </dialog>}
  </section>

}

type TutorRunMessageProps = { run: TutorRun; active: boolean; scrollRevision: number; enabled: boolean; loading: boolean; completed: boolean; productionMode: boolean; ownerKey: string; saveState?: MaxTutorSaveState; planStepId?: string; planSelectionRevision?: string; onProgress: (update: (progress: TutorProgress) => TutorProgress) => void; onFinish: () => void; onReview: () => void; onFollowUp: (mode: TutorMode) => void }
function TutorRunMessage({ run, active, scrollRevision, enabled, loading, completed, ownerKey, saveState, planStepId, planSelectionRevision, onProgress, onFinish, onReview, onFollowUp }: TutorRunMessageProps) {
  const { bundle, progress } = run, quiz = tutorQuizResult(bundle, progress)
  const [quizOpen, setQuizOpen] = useState(false), [quizIds, setQuizIds] = useState<readonly string[] | undefined>(), [cardIndex, setCardIndex] = useState(0), [flipped, setFlipped] = useState(false)
  const card = bundle.cards[cardIndex % Math.max(1, bundle.cards.length)]
  const turn = useRef<HTMLElement>(null), trainingDialog = useRef<HTMLDialogElement>(null), trainingReturn = useRef<HTMLElement | null>(null)
  const [training, setTraining] = useState<'cards' | null>(null)
  useEffect(() => {
    if (!active) return
    const kind = tutorConversationScrollTarget(run), selector = kind === 'study' ? '.mta-study-artifact' : kind === 'plan' ? '.mtp' : kind === 'quiz' ? '.mta-quiz-launcher' : kind === 'end' ? null : '.mta-' + kind
    const target = selector ? turn.current?.querySelector<HTMLElement>(selector) : null, canvas = turn.current?.closest<HTMLElement>('.mta-chat-stream')
    if (target && canvas) canvas.scrollTo({ top: Math.max(0, canvas.scrollTop + target.getBoundingClientRect().top - canvas.getBoundingClientRect().top - 12), behavior: scrollOptions().behavior })
  }, [active, run.id, scrollRevision])
  useEffect(() => {
    if (!training) return
    const modal = trainingDialog.current
    if (!modal) return
    modal.showModal(); modal.querySelector<HTMLElement>('button:not([disabled])')?.focus()
    return () => { modal.close(); trainingReturn.current?.focus() }
  }, [training])
  useEffect(() => { if (training) trainingDialog.current?.querySelector<HTMLElement>('main')?.scrollTo({ top: 0, behavior: 'auto' }) }, [training, cardIndex])
  function openTraining(kind: 'cards', opener: HTMLElement | null) { trainingReturn.current = opener; setTraining(kind) }
  function trapTraining(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'Escape') { event.preventDefault(); setTraining(null); return }
    if (event.key !== 'Tab') return
    const controls = Array.from(trainingDialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex="0"]') || []).filter(control => control.getClientRects().length > 0), first = controls[0], last = controls[controls.length - 1]
    if (!first) { event.preventDefault(); return }
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }
  const sourceById = (id: string) => run.request.sources.find(source => source.id === id)
  function reviewMistakes() { const review = beginTutorMistakeReview(bundle, progress); setQuizIds(review.questionIds); onReview(); onProgress(() => review.progress); setQuizOpen(true) }
  const cardsContent = card ? (<div className="mta-cards"><div className="mta-card-meta"><span>Картка {cardIndex % bundle.cards.length + 1} / {bundle.cards.length}</span><span>{Object.values(progress.cardRatings).filter(value => value === 'known').length} уже впевнено</span></div><button type="button" className={`mta-study-card ${flipped ? 'flipped' : ''}`} aria-label={flipped ? 'Показати запитання картки' : 'Показати відповідь картки'} onClick={() => setFlipped(value => !value)}><span>{flipped ? 'Відповідь' : 'Пригадай самостійно'}</span><strong>{flipped ? card.back : card.front}</strong><small>Натисни, щоб перевернути</small></button><div className="mta-card-actions"><button type="button" disabled={!enabled || !flipped} onClick={() => { onProgress(value => ({ ...value, cardRatings: { ...value.cardRatings, [card.id]: 'repeat' } })); setCardIndex(value => value + 1); setFlipped(false) }}><RotateCcw size={15} />Ще повторити</button><button type="button" disabled={!enabled || !flipped} className="mta-primary" onClick={() => { onProgress(value => ({ ...value, cardRatings: { ...value.cardRatings, [card.id]: 'known' } })); setCardIndex(value => value + 1); setFlipped(false) }}><Check size={15} />Пам’ятаю</button></div><p>Це твоя самооцінка. До складних карток можна повертатися.</p></div>) : null
  return <article ref={turn} className="mta-chat-turn" data-tutor-run={run.id}>
    <div className="mta-user-message"><span>Ти</span><p>{run.request.prompt}</p>{run.request.sources.length > 0 && <small><FileText size={12} />{run.request.sources.length} матеріали до цього повідомлення</small>}</div>
    <div className="mta-assistant-message"><div className="mta-assistant-avatar mta-mini-avatar" aria-hidden="true"><XelayMini size={34} animated={active&&completed} celebrating={active&&completed}/></div><div className="mta-message-body">
      {run.demo && <span className="mta-example-label">Підготовлений приклад · модель не викликалася</span>}{!run.demo && !run.request.sources.length && bundle.mode !== 'chat' && <span className="mta-example-label">За темою · загальні знання</span>}
      <span className="mta-speaker-name">Xelay Mini</span><h3>{bundle.title}</h3><p className="mta-introduction">{bundle.introduction}</p>
      {bundle.study && <MaxTutorStudyActivity run={run} ownerKey={ownerKey} enabled={enabled} saveState={saveState} onProgress={onProgress} />}
      {!bundle.study && bundle.steps.length > 0 && <div className="mta-explanation">{bundle.steps.map((step, index) => <section key={index}><h4>{step.title}</h4><p>{step.body}</p></section>)}</div>}
      {bundle.questions.length > 0 && !(bundle.mode === 'plan' && bundle.plan.some(step => step.questionIds?.length)) && bundle.study?.format !== 'smart_text' && <section className="mta-quiz-launcher" aria-label="Тренувальний тест"><div className="mta-quiz-launcher-icon"><Target size={24}/></div><div><span>Твоя практика</span><h4>{bundle.questions.length} запитань, увесь простір для тебе.</h4><p>{quiz.answered ? `Перевірено ${quiz.answered} із ${quiz.total} · правильно ${quiz.correct}` : 'Відкрий окремий екран: усі запитання, зручна навігація та пояснення.'}</p>{completed && <small>Результат тренування: {Math.round(quiz.correct / Math.max(1, quiz.total) * 100)}%. Відповіді та фідбек — усередині.</small>}</div><button type="button" className="mta-primary" data-training-open="quiz" onClick={() => { setQuizIds(undefined); setQuizOpen(true) }}>{quiz.answered ? 'Продовжити тест' : 'Пройти тест'}<ArrowRight size={16}/></button>{completed && quiz.mistakes.length > 0 && <button type="button" className="mta-quiz-repeat" disabled={!enabled} onClick={reviewMistakes}><RotateCcw size={14}/>Повторити помилки ({quiz.mistakes.length})</button>}</section>}

      {bundle.cards.length > 0 && card && <details className="mta-inline-artifact" open={bundle.mode === 'cards'}><summary><Layers3 size={16} /><span>Картки для повторення</span><small>{bundle.cards.length} картки</small></summary><><div className="mta-artifact-tools"><button type="button" data-training-open="cards" aria-label="Відкрити картки на весь екран" onClick={event => openTraining('cards', event.currentTarget)}><Maximize2 size={14} />На весь екран</button></div>{training === 'cards' ? <p className="mta-training-open-note">Відкрито на весь екран. Відповіді зберігаються у цій розмові.</p> : cardsContent}</></details>}
      {bundle.plan.length > 0 && <details className="mta-inline-artifact" open={bundle.mode === 'plan'}><summary><Clock3 size={16} /><span>План підготовки</span><small>{bundle.plan.length} {bundle.plan.length===1?'крок':bundle.plan.length<5?'кроки':'кроків'}</small></summary><MaxTutorPlanActivity run={run} enabled={enabled} saveState={saveState} onProgress={onProgress} activeStepId={planStepId} selectionRevision={planSelectionRevision}/></details>}
      {bundle.math && <details className="mta-inline-artifact" open={bundle.mode === 'math'}><summary><BrainCircuit size={16} /><span>{bundle.math.label}</span></summary><div className="mta-math"><div className="mta-graph"><svg viewBox="0 0 420 260" role="img" aria-label={bundle.math.label}><title>{bundle.math.label}</title>{[0, 1, 2, 3, 4].map(index => <line key={index} x1="45" x2="385" y1={28 + index * 45} y2={28 + index * 45} stroke="currentColor" opacity=".12" strokeDasharray="3 6" />)}<path d="M45 20V215H395" fill="none" stroke="currentColor" opacity=".45" strokeWidth="1.5" /><polyline points={(() => { const points = bundle.math!.points, minX = Math.min(0, ...points.map(point => point.x)), maxX = Math.max(1, ...points.map(point => point.x)), minY = Math.min(0, ...points.map(point => point.y)), maxY = Math.max(1, ...points.map(point => point.y)); return points.map(point => `${45 + (point.x - minX) / (maxX - minX) * 335},${210 - (point.y - minY) / (maxY - minY) * 175}`).join(' ') })()} fill="none" stroke="var(--mta-accent)" strokeWidth="3" strokeLinejoin="round" /><text x="210" y="249" textAnchor="middle" fill="currentColor" fontSize="11">{bundle.math.xLabel}</text><text x="46" y="14" fill="currentColor" fontSize="11">{bundle.math.yLabel}</text></svg><small>Графік за координатами з навчального прикладу.</small></div><ol>{bundle.math.workedSteps.map((step, index) => <li key={index}>{step}</li>)}</ol><details><summary>Координати графіка</summary><table><thead><tr><th>{bundle.math.xLabel}</th><th>{bundle.math.yLabel}</th></tr></thead><tbody>{bundle.math.points.map((point, index) => <tr key={index}><td>{point.x}</td><td>{point.y}</td></tr>)}</tbody></table></details></div></details>}
      {bundle.citations.length > 0 && <details className="mta-citations"><summary><BookOpen size={14} />Перевірити за моїми матеріалами</summary>{bundle.citations.map((citation, index) => { const source = sourceById(citation.sourceId); return <details key={index}><summary>{source?.title}{source?.page ? ` · с. ${source.page}` : ''}</summary><blockquote>{citation.quote}</blockquote></details> })}</details>}
      <footer className="mta-message-actions"><button type="button" aria-label={`Завантажити відповідь ${bundle.title}`} title="Зберегти власну копію відповіді й результатів" onClick={() => download(run)}><ArrowDownToLine size={15} />Зберегти</button><button type="button" disabled={!enabled || loading} onClick={() => onFollowUp('explain')}><MessageCircle size={15} />Поясни інакше</button>{<><button type="button" disabled={!enabled || loading} onClick={() => onFollowUp('quiz')}><Target size={15} />Створи тест</button><button type="button" disabled={!enabled || loading} onClick={() => onFollowUp('cards')}><Layers3 size={15} />Зроби картки</button></>}</footer>
    </div></div>
    <MaxTutorQuizWorkspace open={quizOpen} run={run} questionIds={quizIds} enabled={enabled} saveState={saveState} onClose={() => setQuizOpen(false)} onProgress={onProgress} onFinish={onFinish}/>
    {training && <dialog ref={trainingDialog} className="mta-training-dialog" aria-label="Картки на весь екран" tabIndex={-1} onKeyDown={trapTraining} onCancel={event => { event.preventDefault(); setTraining(null) }} onClick={event => { if (event.target === event.currentTarget) setTraining(null) }}><div className="mta-training-player"><header><button type="button" aria-label="Повернутися до чату з тренування" onClick={() => setTraining(null)}><X size={20} /></button><div><span>Картки для повторення</span><h3>{bundle.title}</h3></div><span className={`mta-native-save-state ${saveState?.error ? 'is-error' : saveState?.saving ? 'is-pending' : ''}`} role="status">{saveState?.error ? 'Є незбережені відповіді' : saveState?.saving ? 'Зберігаємо відповіді…' : saveState ? 'Збереження в Xelay підключено' : 'Особисте тренування'}</span></header>{saveState?.error && <div className="mta-native-save-warning" role="alert"><p>{saveState.error}</p><small>Відповіді можуть бути лише на цьому пристрої. Не закривай вкладку; повернись у чат для відновлення збереження або копії відповідей.</small><button type="button" onClick={() => setTraining(null)}>До чату для збереження<ChevronRight size={15} /></button></div>}<main>{cardsContent}</main></div></dialog>}
  </article>
}
export type LocalMaxTutorAssistantProps={enabled?:boolean;capturedSources?:readonly MaxStudioCapture[];onConnection?:(status:MaxTutorLocalStatus|null)=>void;coachAction?:MaxTutorCoachAction}
/** This wrapper is used only by the isolated loopback preview, never a production paid entitlement. */
export function LocalMaxTutorAssistant({enabled=true,capturedSources=[],onConnection,coachAction}:LocalMaxTutorAssistantProps){
 const client=useMemo(()=>createMaxTutorLocalClient(),[]),[connection,setConnection]=useState<MaxTutorLocalStatus|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[configOpen,setConfigOpen]=useState(false),[model,setModel]=useState<MaxTutorLocalModel>('gpt-6.1-sol'),[limit,setLimit]=useState('1'),[approval,setApproval]=useState(false)
 const keyInput=useRef<HTMLInputElement>(null),callback=useRef(onConnection),mounted=useRef(true),configuration=useRef<AbortController|null>(null);callback.current=onConnection
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;configuration.current?.abort();if(keyInput.current)keyInput.current.value='';callback.current?.(null)}},[])
 useEffect(()=>{if(!enabled)return;const abort=new AbortController();client.status(abort.signal).then(status=>{if(!abort.signal.aborted){setConnection(status);setModel(status.model);setLimit(String(status.budget.limitUsd));callback.current?.(status)}}).catch(e=>{if(!abort.signal.aborted)setError(e instanceof Error?e.message:'Локальний сервер недоступний.')});return()=>abort.abort()},[client,enabled])
 async function retryConnection(){if(busy||!enabled)return;setBusy(true);setError('');const abort=new AbortController();configuration.current=abort;try{accept(await client.status(abort.signal))}catch(e){if(mounted.current&&!abort.signal.aborted)setError(e instanceof Error?e.message:'Локальний сервер недоступний.')}finally{if(mounted.current)setBusy(false);configuration.current=null}}
 function accept(status:MaxTutorLocalStatus){if(!mounted.current)return;setConnection(status);setModel(status.model);setLimit(String(status.budget.limitUsd));callback.current?.(status)}
 async function configure(){if(busy||!enabled||!approval||!connection)return;const apiKey=keyInput.current?.value||'';if(keyInput.current)keyInput.current.value='';setBusy(true);setError('');const abort=new AbortController();configuration.current=abort;try{accept(await client.configure({apiKey,model,limitUsd:Number(limit)},abort.signal));setConfigOpen(false);setApproval(false)}catch(e){if(mounted.current&&!abort.signal.aborted)setError(e instanceof Error?e.message:'Не вдалося підключити модель.')}finally{if(mounted.current)setBusy(false);configuration.current=null}}
 async function disconnect(){if(busy||!enabled)return;setBusy(true);setError('');const abort=new AbortController();configuration.current=abort;try{accept(await client.disconnect(abort.signal));setApproval(false);setConfigOpen(false)}catch(e){if(mounted.current&&!abort.signal.aborted)setError(e instanceof Error?e.message:'Не вдалося від’єднати модель.')}finally{if(mounted.current)setBusy(false);configuration.current=null}}
 const transport=useMemo<MaxTutorTransport|undefined>(()=>connection?.connected?async(request,options)=>{try{return await client.transport(request,options)}finally{if(!options.signal.aborted)void client.status().then(accept).catch(()=>{})}}:undefined,[client,connection?.connected,connection?.scope.userId,connection?.scope.sessionId,connection?.csrfToken])
 const money=(v:number)=>new Intl.NumberFormat('uk-UA',{style:'currency',currency:'USD',maximumFractionDigits:3}).format(v)
 return <div className="mta-local-runtime"><section className={`mta-local-panel ${connection?.connected?'connected':''}`} aria-label="Локальне підключення моделі"><header><div className="mta-local-seal"><ShieldCheck size={20}/></div><div><span>ПРАЦЮЄ ЛИШЕ НА ЦЬОМУ КОМП’ЮТЕРІ</span><h3>{connection?.connected?`${connection.models.find(m=>m.id===connection.model)?.label||connection.model} підключено`:'Підключи справжню модель'}</h3><p>{connection?.connected?'Спілкуйся, називай тему або додай власні матеріали. Ключ залишається в пам’яті локального сервера.':'Введи власний API-ключ у захищене поле нижче. У чат його надсилати не потрібно.'}</p></div><button type="button" aria-expanded={configOpen} disabled={!enabled||busy||!connection} onClick={()=>{setConfigOpen(v=>!v);setError('')}}>{configOpen?'Згорнути':connection?.connected?'Налаштування':'Підключити'}</button></header>
 {connection&&<div className="mta-local-budget"><span><i/>Локальний ліміт {money(connection.budget.limitUsd)}</span><span>Використано ≈ {money(connection.budget.spentUsd)}</span><span>Зарезервовано ≈ {money(connection.budget.reservedUsd)}</span><strong>Залишок ≈ {money(connection.budget.remainingUsd)}</strong></div>}
 {error&&<div className="mta-local-error" role="alert">{error}{!connection&&<button type="button" disabled={busy||!enabled} onClick={()=>void retryConnection()}>Повторити підключення</button>}</div>}
 {!connection&&!error&&<p className="mta-local-status" role="status"><Loader2 size={15}/>Перевіряємо локальне підключення…</p>}
 {configOpen&&connection&&<form className="mta-local-config" onSubmit={event=>{event.preventDefault();void configure()}}><div className="mta-local-config-grid"><label className="mta-local-key">API-ключ OpenAI<input ref={keyInput} type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={300} required disabled={busy||!enabled} placeholder="Ключ не зберігається у браузері чи файлі"/></label><label>Модель<select value={model} onChange={e=>setModel(e.target.value as MaxTutorLocalModel)} disabled={busy||!enabled}>{connection.models.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label><label>Локальний ліміт, $<input type="number" min="0.1" max="6" step="0.1" required value={limit} disabled={busy||!enabled} onChange={e=>setLimit(e.target.value)}/></label></div><label className="mta-local-approval"><input type="checkbox" checked={approval} disabled={busy||!enabled} onChange={e=>setApproval(e.target.checked)}/><span>Дозволяю справжні запити за моїм API-ключем у межах зазначеного локального ліміту. Витрати OpenAI оплачуються власником ключа; це не покупка підписки Xelay. Лічильник є консервативною оцінкою, не рахунком провайдера.</span></label><footer><p>Лише явно обраний текст. Без фонових платних викликів. Після зупинки локального сервера ключ видаляється з пам’яті; історія витрат залишається без ключа.</p><button type="submit" disabled={busy||!approval||!enabled}>{busy?<><Loader2 size={15}/>Підключаємо…</>:<><Sparkles size={15}/>Підключити модель</>}</button>{connection.connected&&<button type="button" disabled={busy||!enabled} onClick={()=>void disconnect()}>Від’єднати й забути ключ</button>}</footer></form>}
 </section><MaxTutorAssistant enabled={enabled} transport={transport} scope={connection?.scope} capturedSources={capturedSources} capturedSourcesScope={connection?.scope} coachAction={coachAction} localMode/></div>
}
export default MaxTutorAssistant
