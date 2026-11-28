import { useEffect, useRef, useState, type ReactNode } from 'react'
import { acquireTeachingTestTab, type TestTabLeaseState } from '../../lib/teachingTestTabLease'
import { TeachingButton, TeachingModal } from './TeachingUI'

export function TeachingTestSingleTab({ scope, children, onClose, onAcquired }: {
  scope: string
  children: ReactNode
  onClose: () => void
  onAcquired: () => Promise<void>
}) {
  const [state, setState] = useState<TestTabLeaseState>('checking')
  const [retry, setRetry] = useState(0)
  const refresh = useRef(onAcquired)
  refresh.current = onAcquired
  useEffect(() => {
    let active = true
    const release = acquireTeachingTestTab(navigator.locks, scope, next => {
      if (next !== 'owned') { setState(next); return }
      // Re-read the server after taking ownership. Another tab may have saved
      // or submitted the attempt while this tab was waiting.
      void refresh.current().then(() => { if (active) setState('owned') })
        .catch(() => { if (active) setState('unavailable') })
    })
    return () => { active = false; release() }
  }, [scope, retry])
  if (state === 'owned') return children
  return <TeachingModal title="Проходження тесту" onClose={onClose}>
    <p role="status">{state === 'checking' ? 'Перевіряємо відкриті вкладки…'
      : state === 'busy' ? 'Цей тест уже відкритий в іншій вкладці. Продовжуйте роботу в ній.'
        : 'Не вдалося перевірити вкладки або стан роботи на сервері. Перевірте з’єднання та оновіть браузер.'}</p>
    {state !== 'checking' && <TeachingButton onClick={() => { setState('checking'); setRetry(value => value + 1) }}>Перевірити ще раз</TeachingButton>}
  </TeachingModal>
}
