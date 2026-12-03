import { useCallback, useEffect, useRef, useState } from 'react'
import type { TeachingTest, TeachingTestAttempt, TeachingTestRepository } from '../../lib/teachingTests'
import { IntegrityObservationFilter, integrityQueue, integritySender, type IntegrityKind, type IntegrityEvent } from '../../lib/teachingIntegrity'
import { INTEGRITY_MODEL, HEAD_MODEL, PHONE_UNCERTAIN_SCORE, PHONE_STRONG_SCORE, PhoneObservationFilter, UncertainPhoneFilter, HeadTurnFilter, type HeadPose, visionFramePause, VisionCadence } from '../../lib/teachingIntegrityVision'
import workerUrl from '../../lib/teachingIntegrity.worker.ts?worker-url'
import { browserEvidenceStore, evidenceOutbox, encodeEvidenceFrame } from '../../lib/teachingIntegrityEvidence'
import './teaching-integrity.css'

export function TeachingIntegrityMonitor({ test, attempt, owner, repository, onReady }: {
  test: TeachingTest; attempt?: TeachingTestAttempt | null; owner: string; repository: Pick<TeachingTestRepository, 'mutate'>; onReady: (ready: boolean) => void
}) {
  const policy = attempt?.integrity_summary?.policy || test.integrity || {}
  const [notice, setNotice] = useState(false), [cameraReady, setCameraReady] = useState(false), [starting, setStarting] = useState(false), [message, setMessage] = useState('')
  const [observation, setObservation] = useState<{ people: number; phone: number; blocked: boolean; at: string } | null>(null)
  const [phoneEvent, setPhoneEvent] = useState<{ at: string; count: number; uncertain?: boolean } | null>(null)
  const [headStatus, setHeadStatus] = useState('off'), [pose, setPose] = useState<HeadPose | null>(null)
  const [cadence, setCadence] = useState<ReturnType<VisionCadence['record']>>(null)
  const [backend, setBackend] = useState<'GPU' | 'CPU' | null>(null)
  const [evidenceMessage, setEvidenceMessage] = useState('')
  const evidence = useRef<ReturnType<typeof evidenceOutbox> | null>(null)
  const [syncState, setSyncState] = useState({ pending: 0, saved: false, failed: false })
  const video = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream | null>(null), worker = useRef<Worker | null>(null)
  const lifetime = useRef(0), framePending = useRef(false), lastResult = useRef(0), lastFrame = useRef(-1)
  const nextFrame = useRef(0), wakeSync = useRef<(() => void) | null>(null), phoneFilter = useRef(new PhoneObservationFilter())
  const uncertainFilter = useRef(new UncertainPhoneFilter()), headFilter = useRef(new HeadTurnFilter()), headFailed = useRef(false)
  const capturedAt = useRef<number | null>(null), cadenceMeter = useRef(new VisionCadence())
  const filter = useRef(new IntegrityObservationFilter()), current = useRef({ attempt, owner, repository, policy })
  current.current = { attempt, owner, repository, policy }
  const active = attempt?.status === 'in_progress'
  const emit = useCallback((kind: IntegrityKind, details: IntegrityEvent['details'] = {}) => {
    const { attempt, owner } = current.current
    if (!attempt || attempt.status !== 'in_progress') return false
    try {
      const queue = integrityQueue(owner, attempt.id, localStorage, attempt.integrity_summary?.expires_at)
      const id = crypto.randomUUID()
      queue.add({ id, kind, at: new Date().toISOString(), details })
      setSyncState(previous => ({ ...previous, pending: queue.read().length })); wakeSync.current?.(); return id
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Не вдалося зберегти журнал. Повідом викладача.'); return false }
  }, [])
  const stop = useCallback(() => {
    lifetime.current++; worker.current?.terminate(); worker.current = null
    stream.current?.getTracks().forEach(t => t.stop()); stream.current = null
    framePending.current = false; capturedAt.current = null; cadenceMeter.current = new VisionCadence(); setCadence(null); setBackend(null); setHeadStatus('off'); setPose(null); setCameraReady(false); setStarting(false); setObservation(null)
  }, [])
  useEffect(() => () => { lifetime.current++; worker.current?.terminate(); stream.current?.getTracks().forEach(t => t.stop()) }, [])
  useEffect(() => { onReady(notice && (!policy.camera || cameraReady && (!policy.head_pose || headStatus === 'ready'))) }, [notice, cameraReady, policy.camera, policy.head_pose, headStatus, onReady])
  useEffect(() => { if (attempt?.status === 'submitted') stop() }, [attempt?.status, stop])
  useEffect(() => { if (!notice || !policy.camera) stop() }, [notice, policy.camera, stop])
  async function enableCamera() {
    if (starting || !notice) return
    stop(); const generation = lifetime.current; lastResult.current = performance.now(); lastFrame.current = -1; nextFrame.current = 0; filter.current = new IntegrityObservationFilter(); phoneFilter.current = new PhoneObservationFilter(); setStarting(true); setMessage('Завантажуємо локальну модель. Перший запуск може тривати довше.')
    uncertainFilter.current = new UncertainPhoneFilter(); headFilter.current = new HeadTurnFilter(); headFailed.current = false
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 10, max: 15 } }, audio: false })
      if (generation !== lifetime.current) { media.getTracks().forEach(t => t.stop()); return }
      stream.current = media
      media.getVideoTracks()[0].addEventListener('ended', () => { if (generation === lifetime.current) { setCameraReady(false); emit('camera_lost'); setMessage('Камеру відключено. Перевір її та повідом викладача. Таймер триває.') } })
      if (!video.current) throw Error()
      video.current.srcObject = media; await video.current.play()
      if (generation !== lifetime.current) return
      const detector = new Worker(workerUrl)
      worker.current = detector; lastResult.current = performance.now()
      detector.onmessage = ({ data }) => {
        if (generation !== lifetime.current) { data.evidenceFrame?.close(); return }
        framePending.current = false; lastResult.current = performance.now()
        if (data.type === 'ready') { capturedAt.current = null; setBackend(data.backend === 'GPU' ? 'GPU' : 'CPU'); setHeadStatus(data.headStatus || 'off'); setCameraReady(true); setStarting(false); setMessage(data.headStatus === 'failed' ? 'Аналіз поворотів голови не запустився. Повтори перевірку або повідом викладача.' : current.current.policy.snapshots ? 'Камера готова. Окремі кадри сигналів для перевірки зберігатимуться в журналі.' : 'Камера готова. Відео залишається на цьому пристрої.'); emit(data.headStatus === 'failed' ? 'detector_failed' : 'camera_ready'); return }
        if (data.type === 'error') { emit('detector_failed'); stop(); setStarting(false); setMessage('Локальний аналіз не запустився. Повтори перевірку або звернися до викладача.'); return }
        if (data.type !== 'observation') return
        const receivedAt = performance.now()
        const sampleAt = capturedAt.current
        capturedAt.current = null
        nextFrame.current = receivedAt + visionFramePause(sampleAt === null ? data.elapsed : receivedAt - sampleAt, data.backend === 'GPU' ? 'GPU' : 'CPU')
        if (sampleAt !== null) setCadence(cadenceMeter.current.record(sampleAt, receivedAt))
        const at = new Date().toLocaleTimeString('uk-UA')
        setObservation(previous => ({ people: typeof data.people === 'number' ? data.people : previous?.people ?? 0, phone: data.phone, blocked: data.blocked, at }))
        const relaxed = current.current.policy.sensitivity === 'relaxed', now = performance.now()
        const phone = phoneFilter.current.observe(data.blocked ? 0 : data.phone, now, relaxed)
        const uncertain = !phone.record && uncertainFilter.current.observe(data.blocked ? 0 : data.phone, now, relaxed)
        let evidenceKind: 'phone_visible' | 'phone_uncertain' | 'head_turned' = uncertain ? 'phone_uncertain' : 'phone_visible'
        let eventId = (phone.record || uncertain) && emit(evidenceKind, { model: INTEGRITY_MODEL, confidence: uncertain ? Math.round(data.phone * 100) / 100 : phone.confidence, duration_seconds: uncertain ? 0 : phone.duration_seconds, observations: uncertain ? 1 : phone.observations })
        if (eventId) setPhoneEvent({ at, count: uncertain ? 1 : phone.observations, uncertain })
        if (current.current.policy.head_pose && data.headChecked) {
          setPose(data.pose || null); setHeadStatus(data.headStatus || 'failed')
          if (headFilter.current.observe(data.blocked ? null : data.pose || null, now, relaxed)) {
            const headId = emit('head_turned', { model: HEAD_MODEL, duration_seconds: relaxed ? 6 : 2.5 })
            if (!eventId) { eventId = headId; evidenceKind = 'head_turned' }
          }
        }
        if (current.current.policy.head_pose && data.headStatus === 'failed' && !headFailed.current) {
          headFailed.current = true; setHeadStatus('failed'); setPose(null); emit('detector_failed', { model: HEAD_MODEL })
          setMessage('Аналіз поворотів голови перервався. Пошук телефону й збереження відповідей тривають. Повідом викладача.')
        }
        const outbox = evidence.current
        if (eventId && data.evidenceFrame && outbox && current.current.policy.snapshots) {
          const capturedEvent = eventId, capturedKind = evidenceKind
          void encodeEvidenceFrame(data.evidenceFrame).then(jpeg => outbox.add(capturedEvent, jpeg, capturedKind)).then(added => {
            wakeSync.current?.()
            if (generation !== lifetime.current) return
            setEvidenceMessage(added ? 'Кадр спостереження очікує захищеного збереження.' : 'Досягнуто межі знімків: 24 загалом, з них до 12 для непевних сигналів і поворотів голови. Текстові події зберігаються.')
          }).catch(() => { if (generation === lifetime.current) setEvidenceMessage('Знімок не збережено. Подія журналу й відповіді зберігаються окремо.') })
        } else data.evidenceFrame?.close()
        for (const [kind, present] of [['person_absent', !data.blocked && data.people === 0], ['multiple_people', !data.blocked && data.people > 1], ['camera_blocked', data.blocked]] as [IntegrityKind, boolean][]) {
          if (kind !== 'camera_blocked' && typeof data.people !== 'number' && !data.blocked) continue
          if (filter.current.observe(kind, present, now, relaxed)) emit(kind, { model: INTEGRITY_MODEL })
        }
      }
      detector.onerror = () => { if (generation === lifetime.current) { emit('detector_failed'); stop(); setStarting(false); setMessage('Аналіз камери перервався. Відповіді зберігаються; повідом викладача.') } }
      detector.postMessage({ type: 'init', head_pose: current.current.policy.head_pose === true })
    } catch (error) { if (generation === lifetime.current) { stop(); setStarting(false); const name = error instanceof DOMException ? error.name : ''; setMessage(name === 'NotAllowedError' ? 'Доступ до камери не дозволено. Дозволь камеру для цієї сторінки в браузері та натисни «Перевірити камеру» ще раз.' : name === 'NotReadableError' ? 'Камеру займає інша програма. Закрий її та повтори перевірку.' : name === 'NotFoundError' ? 'Камеру не знайдено. Підключи її та повтори перевірку.' : 'Не вдалося відкрити камеру. Перевір дозвіл та підключення. Спробу без перевірки камери не розпочато.') } }
  }
  useEffect(() => {
    if (!cameraReady && !starting) return
    const timer = window.setInterval(async () => {
      if (performance.now() - lastResult.current > (starting ? 90000 : 20000)) { emit('detector_failed'); stop(); setStarting(false); setMessage('Камера не відповідає. Повтори перевірку; таймер активної роботи не зупиняється.'); return }
      const target = worker.current, element = video.current
      if (!cameraReady || performance.now() < nextFrame.current || framePending.current || !target || !element || element.readyState < 2 || element.currentTime === lastFrame.current) return
      lastFrame.current = element.currentTime; framePending.current = true; capturedAt.current = performance.now()
      try { const image = await createImageBitmap(element); if (target !== worker.current) { image.close(); return }; target.postMessage({ type: 'frame', image, capture: current.current.attempt?.status === 'in_progress' && current.current.policy.snapshots === true }, [image]) }
      catch {
        if (target !== worker.current) return
        framePending.current = false; capturedAt.current = null; nextFrame.current = performance.now() + 1000
        if (filter.current.observe('camera_blocked', true, performance.now(), current.current.policy.sensitivity === 'relaxed')) emit('camera_blocked')
      }
    }, 20)
    return () => clearInterval(timer)
  }, [cameraReady, starting, emit, stop])
  useEffect(() => {
    if (!attempt) return
    let disposed = false, pending = false, scheduled: number | undefined
    const queue = integrityQueue(owner, attempt.id, localStorage, attempt.integrity_summary?.expires_at)
    const snapshots = policy.snapshots ? evidenceOutbox(browserEvidenceStore, owner, attempt.id, attempt.test_id, attempt.expires_at) : null
    evidence.current = snapshots
    const sender = integritySender(queue, events => repository.mutate('record_integrity', { id: attempt.test_id, attempt_id: attempt.id, expected_user_id: owner, events }))
    const schedule = (delay = 250) => { if (!disposed && scheduled === undefined) scheduled = window.setTimeout(() => { scheduled = undefined; void flush() }, delay) }
    const flush = async () => {
      if (pending || disposed) return
      pending = true
      try {
        const remaining = await sender.flush(active)
        if (!disposed) { setSyncState({ pending: remaining, saved: true, failed: false }); if (remaining) schedule(10000) }
        // Events must be acknowledged first. Screenshot failure never blocks answer saving.
        if (!remaining && snapshots) {
          try {
            let uploaded = false, discarded = false
            await snapshots.flush(async item => {
              const result = await repository.mutate('integrity_snapshot', { id: item.test, attempt_id: item.attempt, expected_user_id: item.owner, event_id: item.event, jpeg: item.jpeg })
              if (!result.integrity_snapshot_ack) throw Error('TEST_EVIDENCE_NOT_ACKNOWLEDGED')
              uploaded = true
            }, () => { discarded = true })
            if (!disposed && discarded) setEvidenceMessage('Частину кадрів пропущено через обмеження частоти або строку. Інші кадри й текстові події продовжують зберігатися.')
            else if (!disposed && uploaded) setEvidenceMessage('Знімок збережено. Доступ до нього завершиться через 7 днів після тесту.')
          } catch { if (!disposed) { setEvidenceMessage('Знімок залишається на пристрої. Повторимо надсилання; відповіді зберігаються окремо.'); schedule(15000) } }
        }
      } catch { if (!disposed) { setSyncState(previous => ({ ...previous, failed: true })); schedule(15000) } }
      finally { pending = false }
    }
    wakeSync.current = schedule
    const events: [EventTarget, string, EventListener][] = [
      [window, 'blur', () => emit('focus_lost')], [document, 'visibilitychange', () => { if (document.hidden) emit('tab_hidden') }],
      [document, 'fullscreenchange', () => { if (!document.fullscreenElement) emit('fullscreen_exit') }],
      [document, 'keydown', event => { const key = event as KeyboardEvent; if ((key.ctrlKey || key.metaKey) && key.key.toLowerCase() === 'c' && key.target instanceof Element && key.target.closest('[data-restrict-copy="true"]')) emit('copy_attempt') }],
      [document, 'copy', () => emit('copy_attempt')], [window, 'offline', () => emit('offline')], [window, 'online', () => { emit('online'); void flush() }],
    ]
    if (active) events.forEach(([target, name, fn]) => target.addEventListener(name, fn))
    if (active && policy.camera) { filter.current = new IntegrityObservationFilter(); phoneFilter.current = new PhoneObservationFilter(); uncertainFilter.current = new UncertainPhoneFilter(); headFilter.current = new HeadTurnFilter(); setPhoneEvent(null); emit(cameraReady ? 'camera_ready' : 'camera_lost') }
    void flush(); const timer = window.setInterval(flush, 55000 + Math.random() * 10000)
    return () => { disposed = true; evidence.current = null; wakeSync.current = null; clearInterval(timer); if (scheduled !== undefined) clearTimeout(scheduled); events.forEach(([target, name, fn]) => target.removeEventListener(name, fn)); void sender.flush(false).catch(() => {}) }
    // Camera state does not restart the queue or heartbeat.
  }, [attempt?.id, active, owner, repository, emit])
  const disclosure = <p>SEB контролює середовище іспиту. Xelay зберігає технічні події{policy.camera ? ' та результати локального аналізу камери' : ''} протягом {policy.retention_days} днів після завершення відведеного часу. Відео й звук не записуються та не надсилаються. {policy.snapshots && 'При сильному або непевному сигналі телефону чи тривалому повороті голови зберігається окремий знімок: до 24 за спробу, з них до 12 для непевних сигналів і поворотів. Для кожного типу телефону інтервал не менше 30 секунд, для поворотів — хвилина; на 7 днів після тесту. Знімки доступні викладачеві цього тесту й адміністратору після двофакторного входу. Без зв’язку знімки тимчасово залишаються на цьому пристрої. '}{policy.head_pose && 'Окрема локальна модель оцінює повороти голови. Це не відстеження погляду чи ідентифікація особи; координати обличчя не надсилаються. '}Сигнали моделі може помилково спричинити освітлення чи рух; рішення приймає викладач.</p>
  return <aside className="teaching-integrity-monitor" data-active={active || undefined}>
    <strong>Максимальний захист</strong>
    {active ? <details><summary>Що зберігається</summary>{disclosure}</details> : disclosure}
    {!attempt && <label><input type="checkbox" checked={notice} onChange={e => setNotice(e.target.checked)}/> Я ознайомився з умовами. За потреби інших умов звернуся до викладача до початку.</label>}
    {attempt && !notice && policy.camera && active && <label><input type="checkbox" checked={notice} onChange={e => setNotice(e.target.checked)}/> Відновити локальний контроль камери після оновлення</label>}
    {policy.camera && attempt?.status !== 'submitted' && <div className="teaching-integrity-camera"><div className="teaching-integrity-video"><video ref={video} muted playsInline aria-label="Попередній перегляд вашої камери"/>{!cameraReady && !starting && <span>Тут з’явиться відео з твоєї камери</span>}</div><div className="teaching-integrity-camera-info">{(!cameraReady || headStatus === 'failed') && <button type="button" className="teaching-button" disabled={!notice || starting} onClick={() => void enableCamera()}>{starting ? 'Завантажуємо аналіз…' : 'Перевірити камеру'}</button>}<p role="status">{message || 'Ознайомся з умовами та натисни «Перевірити камеру». Потім дозволь доступ у браузері.'}</p>{observation && <div className="teaching-integrity-observation"><strong>{observation.blocked ? 'Кадр надто темний' : `Людей у кадрі: ${observation.people}`}</strong><p>{observation.phone >= (policy.sensitivity === 'relaxed' ? 0.8 : PHONE_STRONG_SCORE) ? 'Модель бачить предмет, схожий на телефон.' : observation.phone >= PHONE_UNCERTAIN_SCORE ? 'Непевний сигнал телефону. Під час спроби він також потрапляє в журнал.' : 'В останньому кадрі телефон не розпізнано.'}</p>{phoneEvent && <p>{phoneEvent.uncertain ? 'Непевний сигнал телефону додано' : 'Спостереження про телефон додано'} в журнал о {phoneEvent.at}. Враховано кадрів: {phoneEvent.count}.</p>}<small>Останній аналіз: {observation.at}. Модель може помилятися або пропускати предмети.{!active && ' До початку тесту події не зберігаються.'}</small></div>}</div></div>}
    {policy.head_pose && cameraReady && <p role="status">{headStatus === 'failed' ? 'Положення голови зараз не аналізується.' : pose ? pose.turned ? 'Помітний поворот голови. Тривале положення буде записане для перевірки.' : 'Положення голови: без значного повороту.' : 'Положення голови не визначено в останньому аналізі.'} Це не визначає напрямок погляду чи списування.</p>}
    {attempt && <p className="teaching-integrity-sync" role="status">{syncState.failed ? 'Журнал ще не синхронізовано. Події залишаються на пристрої; повторимо надсилання після відновлення зв’язку.' : syncState.pending ? `Подій очікують збереження: ${syncState.pending}.` : syncState.saved ? 'Журнал збережено на сервері.' : 'Перевіряємо збереження журналу…'}</p>}
    {policy.snapshots && evidenceMessage && <p role="status">{evidenceMessage}</p>}
    {cadence && <details className="teaching-integrity-cadence"><summary>Швидкість перевірки камери</summary><p>{cadence.fps === null ? 'Вимірюємо частоту аналізу…' : `Аналіз: ${cadence.fps.toLocaleString('uk-UA')} кадрів/с. Найдовший інтервал між останніми кадрами: ${((cadence.gapMs || 0) / 1000).toLocaleString('uk-UA')} с.`} Обробка останнього кадру: {cadence.latencyMs} мс. Обчислення: {backend === 'GPU' ? 'відеокарта' : 'процесор'}.</p><p>{cadence.fps !== null && cadence.fps < 2 ? 'На цьому пристрої аналіз повільний. ' : ''}Коротка поява телефону між перевіреними кадрами може залишитися непоміченою. Висока частота також не гарантує розпізнавання.</p></details>}
    {!policy.camera && message && <p role="status">{message}</p>}
  </aside>
}
