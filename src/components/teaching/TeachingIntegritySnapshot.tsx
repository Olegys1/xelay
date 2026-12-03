import { useEffect, useRef, useState } from 'react'
import { teachingTestError, type TeachingTestRepository } from '../../lib/teachingTests'

export function TeachingIntegritySnapshot({ testId, attemptId, eventId, userId, repository }: {
  testId: string; attemptId: string; eventId: string; userId: string; repository: Pick<TeachingTestRepository, 'mutate'>
}) {
  const [image, setImage] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [expires, setExpires] = useState('')
  const current = useRef(0), url = useRef(''), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  function clear() { current.current++; if (url.current) URL.revokeObjectURL(url.current); url.current = ''; clearTimeout(timer.current) }
  useEffect(() => () => clear(), [])
  useEffect(() => {
    const hide = () => { if (document.hidden) { clear(); setImage(''); setBusy(false) } }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])
  async function open() {
    if (busy) return
    clear(); const requested = current.current; setBusy(true); setError('')
    try {
      const value = (await repository.mutate('integrity_snapshot_view', { id: testId, attempt_id: attemptId, event_id: eventId, expected_user_id: userId })).integrity_snapshot
      if (!value || value.jpeg.length > 160000 || Date.parse(value.expires_at) <= Date.now()) throw Error('TEST_INTEGRITY_EXPIRED')
      if (requested !== current.current) return
      const bytes = Uint8Array.from(atob(value.jpeg), char => char.charCodeAt(0))
      url.current = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))
      setImage(url.current); setExpires(value.expires_at)
      // Never retain an open image past its deadline (or indefinitely in a background tab).
      timer.current = setTimeout(() => { clear(); setImage('') }, Math.min(300000, Date.parse(value.expires_at) - Date.now()))
    } catch (e) { if (requested === current.current) setError(teachingTestError(e)) }
    finally { if (requested === current.current) setBusy(false) }
  }
  return <div className="teaching-integrity-snapshot">
    {image ? <><img src={image} alt="Кадр камери для перевірки події"/><p>Кадр надійшов із пристрою студента. Він не є самостійним доказом порушення. Доступний до {new Date(expires).toLocaleString('uk-UA')}.</p><button type="button" className="teaching-button" onClick={() => { clear(); setImage('') }}>Приховати кадр</button></>
      : <button type="button" className="teaching-button" disabled={busy} onClick={() => void open()}>{busy ? 'Перевіряємо доступ…' : 'Переглянути кадр · 2FA'}</button>}
    {error && <p role="alert">{error}</p>}
  </div>
}
