import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SeasonalThemePreviewProvider, useTheme } from '../../src/context/ThemeContext'
import { ToastProvider } from '../../src/context/ToastContext'
import { TeachingTestIntegritySettings } from '../../src/components/teaching/TeachingTestIntegritySettings'
import { TeachingIntegrityMonitor } from '../../src/components/teaching/TeachingIntegrityMonitor'
import { TeachingIntegrityReport } from '../../src/components/teaching/TeachingIntegrityReport'
import { TeachingScopedTestRunner } from '../../src/components/teaching/TeachingTestRunner'
import { TeachingSebLaunch } from '../../src/components/teaching/TeachingSebLaunch'
import { TeachingTestAccessCodeDialog } from '../../src/components/teaching/TeachingTestAccessCode'
import TeachingSebPage from '../../src/pages/TeachingSebPage'
import { teachingTestError, type TeachingTest, type TeachingTestRepository } from '../../src/lib/teachingTests'
import '../../src/index.css'
import '../../src/components/teaching/teaching.css'
import '../../src/components/teaching/teaching-workflow.css'
import './teaching-integrity-preview.css'

const synthetic = new URLSearchParams(location.search).get('synthetic_camera') === '1'
async function call(action: string, payload = {}, teacher = false) {
  const response = await fetch('/__integrity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, payload, teacher }) })
  const result = await response.json(); if (!response.ok) throw Error(result.error); return result
}
function App() {
  const [data, setData] = useState<any>(null), [student, setStudent] = useState<any>(null), [test, setTest] = useState<TeachingTest | null>(null)
  const [view, setView] = useState('settings'), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const [cameraReady, setCameraReady] = useState(false), [launch, setLaunch] = useState(false), [codes, setCodes] = useState(false)
  const repository = useMemo(() => ({ list: async () => ({ tests: [], server_now: new Date().toISOString() }), detail: () => call('detail'), mutate: (action: string, payload: any) => call(action, payload) }) as TeachingTestRepository, [])
  const teacher = useMemo(() => ({ mutate: (action: string, payload: any) => call(action, payload, true) }) as TeachingTestRepository, [])
  function accept(value: any) { setData(value); setTest(value.test); setDirty(false); setCodes(false) }
  async function refresh() { const r = await fetch('/__integrity'); if (!r.ok) throw Error('Не вдалося завантажити тест.'); accept(await r.json()) }
  async function run(work: () => Promise<void>) { if (busy) return; setBusy(true); setError(''); setMessage(''); try { await work() } catch (e) { setError(teachingTestError(e)) } finally { setBusy(false) } }
  useEffect(() => { void run(refresh) }, [])
  useEffect(() => {
    if (!synthetic) return
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    let timer: ReturnType<typeof setInterval> | undefined
    navigator.mediaDevices.getUserMedia = async () => {
      clearInterval(timer)
      const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480
      const ctx = canvas.getContext('2d')!; const paint = () => { ctx.fillStyle = '#b8bec8'; ctx.fillRect(0, 0, 640, 480); ctx.fillStyle = '#26344b'; ctx.font = '22px sans-serif'; ctx.fillText('Штучний кадр для автоматичної перевірки', 15, 240) }
      paint(); timer = setInterval(paint, 100); return canvas.captureStream(10)
    }
    return () => { navigator.mediaDevices.getUserMedia = original; clearInterval(timer) }
  }, [])
  async function save() { if (!test) return; accept(await call('save_settings', test, true)); setMessage('Налаштування збережено. Саме їх отримає студент.'); }
  async function openStudent() { if (dirty) await save(); setStudent(await call('detail')); setView('student') }
  return <main className="integrity-preview">
    <header><div><p className="integrity-preview-eyebrow">ЛОКАЛЬНИЙ ПРОБНИЙ ТЕСТ</p><h1>Перевір захист сам</h1><p>Налаштуй тест як викладач, потім пройди його як студент.</p></div><ThemeToggle/></header>
    <div className="teaching-note">Дані вигадані. Збереження працює в локальній базі та переживає оновлення сторінки. Перезапуск цього сервера очищає пробні роботи. Робочий Xelay не підключений.</div>
    {synthetic && <p role="alert" className="teaching-error">Технічна перевірка зі штучним відео. <a href="/.integrity-preview.local/index.html">Перейти до справжньої камери</a></p>}
    <nav aria-label="Кроки перевірки" className="integrity-preview-steps">
      <button disabled={busy} aria-current={view === 'settings' ? 'step' : undefined} onClick={() => setView('settings')}><b>1</b><span>Викладач<small>Умови й код виходу</small></span></button>
      <button disabled={busy || !data} aria-current={view === 'camera' ? 'step' : undefined} onClick={() => void run(async () => { if (dirty) await save(); setCameraReady(false); setView('camera') })}><b>2</b><span>Камера<small>Побачити себе й аналіз</small></span></button>
      <button disabled={busy || !data} aria-current={view === 'launch' || view === 'student' ? 'step' : undefined} onClick={() => void run(async () => { if (dirty) await save(); setView('launch') })}><b>3</b><span>Студент<small>Пройти пробний тест</small></span></button>
      <button disabled={busy || !data} aria-current={view === 'report' ? 'step' : undefined} onClick={() => void run(async () => { await refresh(); setView('report') })}><b>4</b><span>Журнал<small>Перевірити події</small></span></button>
    </nav>
    {error && <p role="alert" className="teaching-error">{error}</p>}
    {message && <p role="status" className="teaching-note">{message}</p>}
    {!data && !error && <p role="status">Завантажуємо пробний тест…</p>}
    {view === 'settings' && test && <section className="integrity-preview-panel">
      <h2>{test.title}</h2><p>Два запитання. В обох потрібно обрати число 2. Оцінки на платформу не потрапляють.</p>
      {!!data.attempts?.length && <p className="teaching-note">Цей тест уже проходили. Для інших умов створи новий пробний тест; попередню спробу не переписуємо.</p>}
      <TeachingTestIntegritySettings test={test} disabled={busy || !!data.attempts?.length} onChange={patch => { setTest({ ...test, ...patch }); setDirty(true); setCodes(false); setMessage('') }}/>
      <div className="teaching-test-actions"><button className="teaching-button teaching-button-primary" disabled={busy || !dirty || !!data.attempts?.length} onClick={() => void run(save)}>{busy ? 'Зберігаємо…' : dirty ? 'Зберегти налаштування' : 'Налаштування збережено'}</button><button className="teaching-button" disabled={busy} onClick={() => void run(async () => { accept(await call('new_test', test, true)); setMessage('Створено новий пробний тест. Можна змінювати умови та починати спочатку.'); })}>Новий пробний тест</button></div>
      {dirty && <p className="text-sm">Є незбережені зміни.</p>}
      <button className="teaching-button" disabled={dirty || busy} onClick={() => setCodes(!codes)}>Коди збереженого тесту</button>
      {codes && <TeachingTestAccessCodeDialog key={data.testId} repository={teacher} testId={data.testId} userId={data.ownerId} onClose={() => setCodes(false)}/>}

    </section>}
    {view === 'camera' && data && <section className="integrity-preview-panel"><h2>Перевірка твоєї камери</h2><p>Тест і таймер ще не почалися. Дозволь камеру, переконайся, що бачиш себе. Спробуй показати телефон у кадрі: нижче з’явиться поточне спостереження моделі. Воно може помилятися.</p>
      {data.test.integrity?.camera ? <TeachingIntegrityMonitor key={data.testId} test={data.test} owner={data.userId} repository={repository} onReady={setCameraReady}/> : <p>У збережених умовах контроль камери вимкнений. Увімкни його на кроці «Викладач».</p>}
      {cameraReady && <p className="teaching-note">Камера й аналіз працюють. До початку тесту ці спостереження не записуються в журнал.</p>}
      <button className="teaching-button" onClick={() => setView('launch')}>Далі до пробного тесту</button>
    </section>}
    {view === 'launch' && data && <section className="integrity-preview-panel"><h2>Як пройти перевірку</h2><div className="integrity-preview-options">
      <article><h3>Швидко в цьому браузері</h3><p>Справжня камера, запитання, збереження й журнал. Допуск SEB тут імітується тільки локально. Для перевірки коду виходу потрібен другий варіант.</p><button className="teaching-button" disabled={busy} onClick={() => void run(openStudent)}>Пройти тут</button></article>
      <article><h3>У справжньому SEB</h3><p>Відкриється встановлений Safe Exam Browser з цими умовами та твоїм кодом виходу. Заздалегідь переглянь код на кроці «Викладач». Вхід у цій демці тестовий, без Google.</p><button className="teaching-button teaching-button-primary" disabled={busy || data.test.testing_mode !== 'exam'} onClick={() => setLaunch(true)}>Запустити справжній SEB</button></article>
    </div><ol><li>Ознайомся з правилами та перевір камеру.</li><li>Почни тест, дай відповідь і дочекайся збереження.</li><li>У SEB онови сторінку: відповідь має залишитися, таймер не починається спочатку.</li><li>Здай роботу та вийди за своїм кодом.</li><li>Відкрий «Журнал», натисни оновлення та переглянь події.</li></ol><p className="teaching-note">У звичайному браузері оновлення виходить із повного екрана. За суворими правилами це може здати роботу. Для перевірки відновлення всередині захищеного браузера використовуй SEB.</p></section>}
    {launch && data && <TeachingSebLaunch testId={data.testId} groupId={data.groupId} onClose={() => setLaunch(false)}/>}
    {view === 'student' && data && student && <TeachingScopedTestRunner initialDetail={student} testId={data.testId} groupId={data.groupId} userId={data.userId} repository={repository} onClose={() => { void run(async () => { await refresh(); setView('report') }) }}/>}
    {view === 'report' && data && <section className="integrity-preview-panel"><h2>Журнал пробного тесту</h2><button className="teaching-button" disabled={busy} onClick={() => void run(refresh)}>Оновити журнал</button>{data.attempts?.length ? data.attempts.map((a: any) => <div key={a.id}><p>Стан роботи: {a.status === 'submitted' ? 'Здано' : 'Триває'} · Збережених відповідей: {Object.keys(a.answers || {}).length}</p><TeachingIntegrityReport testId={data.testId} attemptId={a.id} userId={data.ownerId} repository={teacher}/></div>) : <p>Спроби ще немає. Спостереження з окремої перевірки камери сюди не потрапляють.</p>}</section>}
  </main>
}
function ThemeToggle() { const { toggleTheme } = useTheme(); return <button className="teaching-button" onClick={toggleTheme}>Змінити тему</button> }
createRoot(document.getElementById('root')!).render(<SeasonalThemePreviewProvider initialTheme="light"><ToastProvider>{location.pathname === '/exam' ? <TeachingSebPage/> : <App/>}</ToastProvider></SeasonalThemePreviewProvider>)
