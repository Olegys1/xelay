import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/index.css'
import '../../src/components/teaching/teaching.css'
import '../../src/components/teaching/teaching-workflow.css'
import { SeasonalThemePreviewProvider } from '../../src/context/ThemeContext'
import { ToastProvider } from '../../src/context/ToastContext'
import TeachingSebPage from '../../src/pages/TeachingSebPage'
import { TeachingSebLaunch } from '../../src/components/teaching/TeachingSebLaunch'
import { supabase } from '../../src/lib/supabase'
import { beginGoogleSignIn, acceptGoogleCallback, initialGoogleCallback, googleAuthFailure } from '../../src/lib/authGoogle'
import preview from '../../.managed-seb-preview.local/scenario.json'

function Launcher() {
  const [ready, setReady] = useState(!preview.liveAuth), [error, setError] = useState(''), [launch, setLaunch] = useState(false)
  useEffect(() => {
    let active = true
    async function check() {
      try {
        if (initialGoogleCallback.active) await acceptGoogleCallback()
        if (preview.liveAuth) {
          const { data, error } = await supabase.auth.getUser()
          if (active) setReady(!error && Boolean(data.user))
        }
      } catch (error) { if (active) setError(googleAuthFailure(error)) }
    }
    void check()
    return () => { active = false }
  }, [])
  return <main className="mx-auto max-w-2xl p-8 grid gap-5">
    <h1 className="text-2xl font-semibold">Xelay · Пробний тест у SEB</h1>
    <p>Це повний інтерфейс студента. Два вигаданих запитання, відповіді тільки на цьому ноутбуці, без оцінок на платформі.</p>
    <p>{preview.liveAuth ? 'Вхід через Google та 2FA справжній. Не створюй новий акаунт, обери свій наявний профіль Xelay з увімкненою 2FA.' : 'Вхід у цій перевірці синтетичний; це не перевірка Google.'}</p>
    <ol className="list-decimal pl-5 space-y-2"><li>Увійди та відкрий SEB. Код із застосунку вводиться тільки на сторінці.</li><li>Почни тест, вибери відповідь та дочекайся збереження.</li><li>Онови сторінку кнопкою SEB. Перевір відповідь і таймер.</li><li>Дай другу відповідь та здай роботу. Оцінки нікуди не публікуються.</li><li>Вийди із SEB за локальним кодом викладача.</li></ol>
    <p>Код аварійного виходу для цієї перевірки: <strong>{preview.recoveryCode}</strong>. Збережи його перед запуском.</p>
    {error && <p role="alert">{error}</p>}
    {!ready && <button className="teaching-button" onClick={() => void beginGoogleSignIn().catch(error => setError(googleAuthFailure(error)))}>Увійти через Google</button>}
    {ready && <button className="teaching-button" onClick={() => setLaunch(true)}>Відкрити пробний тест</button>}
    {launch && <TeachingSebLaunch testId={preview.testId} groupId={preview.groupId} onClose={() => setLaunch(false)} />}
  </main>
}
createRoot(document.getElementById('root')!).render(<SeasonalThemePreviewProvider initialTheme="light"><ToastProvider>{location.pathname === '/exam' ? <TeachingSebPage /> : <Launcher />}</ToastProvider></SeasonalThemePreviewProvider>)
