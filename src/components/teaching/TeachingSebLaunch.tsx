import { useState } from 'react'
import { ExternalLink, ShieldCheck } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { teachingTestError } from '../../lib/teachingTests'
import { TeachingButton, TeachingModal } from './TeachingUI'

export function TeachingSebLaunch({ testId, groupId, onClose }: { testId: string; groupId: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [factor, setFactor] = useState(''), [code, setCode] = useState('')
  const [links, setLinks] = useState<{ launch_url: string; download_url: string }>()
  async function launch() {
    if (busy) return
    setBusy(true); setError(''); setLinks(undefined)
    try {
      if (factor) {
        const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor, code })
        if (error) throw Error('Перевір код із застосунку автентифікації.')
        setFactor(''); setCode('')
      }
      const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (assuranceError) throw assuranceError
      if (assurance.nextLevel === 'aal2' && assurance.currentLevel !== 'aal2') {
        const { data, error } = await supabase.auth.mfa.listFactors()
        if (error) throw error
        const verified = data.totp.find(f => f.status === 'verified')
        if (!verified) throw Error('Підтвердь другий фактор у профілі Xelay перед запуском тесту.')
        setFactor(verified.id); return
      }
      const { data, error } = await supabase.auth.getSession()
      if (error || !data.session) throw Error('Спочатку увійди в Xelay. Вхід через Google також підходить.')
      const response = await fetch('/api/teaching-seb', { method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token },
        body: JSON.stringify({ action: 'prepare', test_id: testId, group_id: groupId }), signal: AbortSignal.timeout(25000) })
      const result = await response.json()
      if (!response.ok) throw Error(result.error || 'TEST_EXAM_UNAVAILABLE')
      setLinks(result)
      window.location.assign(result.launch_url)
    } catch (failure) { setError(teachingTestError(failure)) }
    finally { setBusy(false) }
  }
  return <TeachingModal title="Відкрити тест у SEB" onClose={onClose} busy={busy}>
    <div className="grid gap-4">
      <ShieldCheck size={32} className="text-primary" />
      <p>Налаштування тесту завантажаться автоматично. Повторно входити в акаунт у SEB не потрібно.</p>
      <p className="text-sm text-muted-foreground">Встанови Safe Exam Browser для Windows один раз. Перед запуском збережи роботу в інших програмах: під час тесту перемикання буде заблоковане.</p>
      <a href="https://safeexambrowser.org/download_en.html" target="_blank" rel="noopener noreferrer" className="underline">Завантажити Safe Exam Browser <ExternalLink className="inline" size={14} /></a>
      {factor && <label className="grid gap-2">Код двофакторної перевірки<input className="teaching-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} /><span className="text-sm text-muted-foreground">Це захист твого акаунта, а не код початку тесту.</span></label>}
      {error && <p role="alert" className="teaching-error">{error}</p>}
      <TeachingButton primary disabled={busy || Boolean(factor && code.length !== 6)} onClick={() => void launch()}>{busy ? 'Готуємо запуск…' : factor ? 'Підтвердити та відкрити SEB' : 'Відкрити у Safe Exam Browser'}</TeachingButton>
      {links && <div className="teaching-note"><p>Якщо браузер не відкрився, дозволь запуск SEB у вікні підтвердження.</p><a className="underline" href={links.launch_url}>Відкрити ще раз</a><span> · </span><a className="underline" href={links.download_url}>Завантажити файл і відкрити його</a><p className="text-xs mt-2">Особисте посилання діє 5 хвилин. Не пересилай його іншим.</p></div>}
    </div>
  </TeachingModal>
}
