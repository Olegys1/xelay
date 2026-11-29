import { useEffect, useState } from 'react'
import { teachingSebRequest, type SebSession } from '../lib/teachingSeb'
import { teachingTestError, type TeachingTestDetail, type TeachingTestRepository } from '../lib/teachingTests'
import { TeachingScopedTestRunner } from '../components/teaching/TeachingTestRunner'
import { ToastProvider } from '../context/ToastContext'
import '../components/teaching/teaching.css'
import '../components/teaching/teaching-workflow.css'

const repo: Pick<TeachingTestRepository, 'detail' | 'mutate'> = {
  detail: id => teachingSebRequest('detail', { id }),
  mutate: (action, payload) => teachingSebRequest(action, payload),
}
let bootstrap: Promise<SebSession> | undefined
function resume() {
  // One redemption even with React StrictMode. The ticket never reaches telemetry.
  if (!bootstrap) {
    const ticket = new URLSearchParams(location.hash.slice(1)).get('launch')
    history.replaceState(null, '', '/exam')
    bootstrap = (ticket ? teachingSebRequest('redeem', {}, undefined, ticket)
      .catch(() => teachingSebRequest('session')) : teachingSebRequest('session'))
      .catch(error => { bootstrap = undefined; throw error })
  }
  return bootstrap
}
export default function TeachingSebPage() {
  const [state, setState] = useState<{ session: SebSession; detail: TeachingTestDetail }>()
  const [error, setError] = useState(''), [closed, setClosed] = useState(false), [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setError('')
    void resume().then(async session => ({ session, detail: await repo.detail(session.test_id) }))
      .then(value => { if (active) setState(value) }).catch(failure => { if (active) setError(teachingTestError(failure)) })
    const online = () => setRetry(n => n + 1)
    window.addEventListener('online', online)
    return () => { active = false; window.removeEventListener('online', online) }
  }, [retry])
  async function exit() {
    setError('')
    try { const { quit_url } = await teachingSebRequest('exit'); window.location.assign(quit_url) }
    catch (failure) { setError(teachingTestError(failure)) }
  }
  return <ToastProvider><main className="mx-auto grid min-h-screen max-w-3xl content-center gap-5 p-6">
    <h1 className="text-2xl font-semibold">Xelay · Екзамен</h1>
    {!state && !error && <p role="status">Перевіряємо захищений вхід…</p>}
    {error && <p role="alert" className="teaching-error">{error}</p>}
    {!state && <><p>Якщо запуск завершився помилкою, повідом викладача. Код аварійного виходу є в нього в налаштуваннях тесту. При обриві інтернету локальна копія відповідей залишається на цьому комп’ютері. Після відновлення зв’язку перевіримо стан роботи; таймер не зупиняється.</p><button className="teaching-button" onClick={() => setRetry(n => n + 1)}>Перевірити з’єднання</button></>}
    {state && !closed && <TeachingScopedTestRunner repository={repo} initialDetail={state.detail} testId={state.session.test_id} groupId={state.session.group_id} userId={state.session.user_id} onClose={() => setClosed(true)} />}
    {state && closed && <><p>Перед виходом переконайся, що роботу здано й відповіді збережено на сервері.</p>
      <button className="teaching-button" onClick={() => { setClosed(false); setRetry(n => n + 1) }}>Переглянути стан роботи</button>
      {state.detail.test.exam_exit_policy === 'teacher_code'
        ? <p>Вихід дозволяє викладач. Натисни кнопку виходу внизу праворуч у SEB та введи його код. Код початку тесту сюди не підходить.</p>
        : <button className="teaching-button" onClick={() => void exit()}>Завершити роботу в SEB</button>}</>}
  </main></ToastProvider>
}
