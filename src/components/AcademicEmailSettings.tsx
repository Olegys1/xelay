import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Mail, Loader2 } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { supabase, emailLinkVerifier } from '../lib/supabase'
import { readAcademicEmailState, requestAcademicEmailChange } from '../lib/academicEmailChange'
import { authEmailRedirect } from '../lib/authEmail'
import { academicEmailChangeError, isKnuEmail } from '../lib/academicEmail'

export function AcademicEmailSettings() {
  const { authUser, xelayUser, businessAccount, refreshUser } = useAuth()
  if (!authUser || !xelayUser || businessAccount || authUser.app_metadata?.dean_service === true) return null
  return <EmailChangeForm key={authUser.id} userId={authUser.id} currentEmail={authUser.email || ''} pendingEmail={authUser.new_email || ''} onRefresh={refreshUser} />
}

function EmailChangeForm({ userId, currentEmail: initialEmail, pendingEmail: initialPending, onRefresh }: { userId: string; currentEmail: string; pendingEmail: string; onRefresh: () => Promise<void> }) {
  const inputId = useId()
  const [currentEmail, setCurrentEmail] = useState(initialEmail)
  const [pendingEmail, setPendingEmail] = useState(initialPending)
  const [email, setEmail] = useState(initialPending)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(Boolean(initialPending))
  const [checking, setChecking] = useState(false)
  const [statusNotice, setStatusNotice] = useState('')
  const [error, setError] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const alive = useRef(true)
  const locked = useRef(false)
  const statusRequest = useRef(0)
  const checkStatus = useCallback(async () => {
    const request = ++statusRequest.current
    setChecking(true)
    setStatusNotice('')
    try {
      const state = await readAcademicEmailState(supabase, userId)
      if (!alive.current || request !== statusRequest.current) return
      setCurrentEmail(state.email); setPendingEmail(state.pendingEmail)
      setSent(Boolean(state.pendingEmail))
      setStatusNotice(state.pendingEmail
        ? 'Зміну ще не завершено. Потрібні підтвердження з двох останніх листів: на поточній пошті та на новій пошті КНУ.'
        : isKnuEmail(state.email) ? 'Пошту КНУ підключено до цього акаунта. Групи, оцінки й підписка залишилися на місці.' : 'Незавершеної зміни пошти немає.')
    } catch {
      if (alive.current && request === statusRequest.current) setStatusNotice('Не вдалося перевірити статус. Повторіть перевірку, коли буде зв’язок. Новий акаунт створювати не потрібно.')
    } finally { if (alive.current && request === statusRequest.current) setChecking(false) }
  }, [userId])
  useEffect(() => { alive.current = true; void checkStatus(); return () => { alive.current = false; statusRequest.current += 1 } }, [checkStatus])
  useEffect(() => { if (!cooldown) return; const timer = window.setTimeout(() => setCooldown(value => Math.max(0, value - 1)), 1000); return () => window.clearTimeout(timer) }, [cooldown])
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (locked.current || cooldown) return
    const next = email.trim().toLowerCase()
    if (!isKnuEmail(next)) { setError('Введіть адресу своєї пошти @knu.ua.'); return }
    if (next === currentEmail.toLowerCase()) { setError('Ця пошта вже використовується для входу.'); return }
    locked.current = true; statusRequest.current += 1; setChecking(false); setStatusNotice(''); setBusy(true); setError('')
    try {
      await requestAcademicEmailChange({ client: supabase, createIsolated: emailLinkVerifier, userId, email: next, redirectTo: authEmailRedirect('/auth/callback'), isActive: () => alive.current })
      if (!alive.current) return
      setSent(true); setCooldown(60)
      await checkStatus()
      if (!alive.current) return
      await onRefresh()
    } catch (failure) { if (alive.current) setError(academicEmailChangeError(failure)) }
    finally { locked.current = false; if (alive.current) setBusy(false) }
  }
  return <section className="mb-6 rounded-xl border border-border p-4" aria-labelledby={inputId + '-title'}>
    <h3 id={inputId + '-title'} className="flex items-center gap-2 font-semibold"><Mail size={17} aria-hidden="true" />Пошта для входу</h3>
    <p className="mt-2 break-all text-sm">{currentEmail}</p>
    {pendingEmail && <p className="mt-2 break-all text-sm">Очікує підтвердження: {pendingEmail}</p>}
    <button type="button" disabled={busy || checking} onClick={() => void checkStatus()} className="mt-2 min-h-11 rounded-lg border border-border px-3 text-sm disabled:opacity-60">{checking ? 'Перевіряємо…' : 'Перевірити зміну пошти'}</button>
    {statusNotice && <p role="status" className="mt-2 text-sm text-muted-foreground">{statusNotice}</p>}
    {!isKnuEmail(currentEmail) && <p className="mt-2 text-sm text-muted-foreground">Перейдіть на пошту КНУ в цьому ж акаунті. Групи, оцінки, підписка й історія збережуться. Створювати новий профіль не потрібно.</p>}
    <details className="mt-3" open={pendingEmail ? true : undefined}>
      <summary className="cursor-pointer py-2 text-sm font-medium text-primary">{isKnuEmail(currentEmail) ? 'Змінити адресу' : 'Підключити пошту КНУ'}</summary>
      <form onSubmit={event => void submit(event)} className="mt-3 space-y-3" aria-busy={busy}>
        <label htmlFor={inputId} className="block text-sm">Нова пошта КНУ</label>
        <input id={inputId} type="email" autoComplete="email" required maxLength={254} value={email} onChange={event => { setEmail(event.target.value); setError(''); setSent(false) }} disabled={busy} className="min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm" placeholder="name@knu.ua" aria-invalid={Boolean(error)} aria-describedby={inputId + '-status'} />
        <p className="text-xs leading-relaxed text-muted-foreground">Відкрийте останній лист про зміну пошти спочатку на поточній адресі, потім на пошті КНУ. Підтвердження одного листа ще не завершує перенесення. До завершення входьте старою поштою.</p>
        <button type="submit" disabled={busy || cooldown > 0} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-4 text-sm text-primary-foreground disabled:opacity-60">{busy && <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}{busy ? 'Надсилаємо…' : cooldown ? 'Повторити через ' + cooldown + ' с' : 'Надіслати підтвердження'}</button>
        <div id={inputId + '-status'}>{error ? <p role="alert" className="text-sm text-destructive">{error}</p> : sent ? <p role="status" className="text-sm">Перевірте стару й нову пошту та підтвердіть зміну. Потім оновіть профіль.</p> : null}</div>
      </form>
    </details>
  </section>
}
