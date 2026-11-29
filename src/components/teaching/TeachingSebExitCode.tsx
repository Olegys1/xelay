import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'

export function TeachingSebExitCode({ testId }: { testId: string }) {
  const [data, setData] = useState<{ code: string; policy: string }>()
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState(''), [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setData(undefined); setVisible(false); setError('')
    void supabase.rpc('xelay_teaching_seb_exit_code', { p_test_id: testId }).then(({ data, error }) => {
      if (!active) return
      if (!error && data?.code) setData(data)
      else setError('Не вдалося отримати код виходу. Перевірте з’єднання та доступ до тесту.')
    }, () => { if (active) setError('Немає зв’язку із сервером.') })
    return () => { active = false }
  }, [testId, retry])
  if (error) return <div className="teaching-error mt-4" role="alert"><p>{error}</p><button className="teaching-button" onClick={() => setRetry(n => n + 1)}>Повторити</button></div>
  if (!data) return <p role="status" className="mt-4">Завантажуємо код виходу…</p>
  return <div className="teaching-card mt-4 grid gap-2">
    <h3 className="font-semibold">{data.policy === 'teacher_code' ? 'Код виходу із SEB' : 'Аварійний вихід із SEB'}</h3>
    <p className="text-sm">{data.policy === 'teacher_code' ? 'Після здачі робіт повідомте цей код студентам. Він не є кодом початку тесту.' : 'Після здачі студент виходить сам. Цей код потрібен лише для допомоги, якщо тест або інтернет перестав працювати.'}</p>
    <button className="teaching-button" onClick={() => setVisible(!visible)}>{visible ? 'Приховати код' : 'Показати код виходу'}</button>
    {visible && <code className="select-all break-all text-xl tracking-widest">{data.code}</code>}
    <p className="text-xs text-muted-foreground">Студент натискає вихід у нижньому правому куті SEB та вводить код. Не повідомляйте його до завершення робіт. Перевірте збереження відповідей перед аварійним виходом.</p>
  </div>
}
