import { useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Link } from '@tanstack/react-router'
import { CheckCircle2, Loader2, MailWarning } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { initialAuthEmailLink } from '../lib/authEmail'
import { registrationUsernameNotice } from '../lib/authRegistration'
import { EmailLinkConfirmation } from '../components/EmailLinkConfirmation'
import { AuthModal } from '../components/AuthModal'
import { acceptGoogleCallback, beginGoogleSignIn, googleAuthEnabled, googleAuthFailure, initialGoogleCallback } from '../lib/authGoogle'
import { GoogleRegistrationGate } from '../components/GoogleRegistrationGate'
import { supabase } from '../lib/supabase'
import { readAcademicEmailState } from '../lib/academicEmailChange'

export function AuthCallbackPage() {
  return initialGoogleCallback.active ? <GoogleAuthCallback /> : <EmailAuthCallback />
}

function GoogleAuthCallback() {
  const { refreshUser, authUser, xelayUser, businessAccount } = useAuth()
  const [status, setStatus] = useState<'checking' | 'confirmed' | 'error'>('checking')
  const [acceptedUserId, setAcceptedUserId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [retrying, setRetrying] = useState(false)
  const [showAuth, setShowAuth] = useState(false)
  useEffect(() => {
    let active = true
    void acceptGoogleCallback().then(async (userId) => {
      const current = await supabase.auth.getSession()
      if (current.error || current.data.session?.user.id !== userId) throw new Error('GOOGLE_SESSION_CHANGED')
      await refreshUser()
      if (active) { setAcceptedUserId(userId); setStatus('confirmed') }
    }).catch((failure) => {
      if (active) { setError(googleAuthFailure(failure)); setStatus('error') }
    })
    return () => { active = false }
  }, [refreshUser])
  const retry = async () => {
    if (retrying) return
    setRetrying(true)
    try { await beginGoogleSignIn() }
    catch (failure) { setError(googleAuthFailure(failure)); setStatus('error'); setRetrying(false) }
  }
  const confirmed = status === 'confirmed' && acceptedUserId === authUser?.id
  const sessionEnded = status === 'confirmed' && !confirmed
  const content = <main className="flex flex-1 items-center justify-center px-4 py-12 sm:py-20">
    {showAuth && <AuthModal onClose={() => setShowAuth(false)} />}
    <section className="w-full max-w-md rounded-3xl border border-border bg-card px-5 py-8 text-center sm:px-8" aria-live="polite" aria-busy={status === 'checking' || retrying}>
      <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        {status === 'checking' ? <Loader2 size={30} className="animate-spin" aria-hidden="true" /> : confirmed ? <CheckCircle2 size={30} aria-hidden="true" /> : <MailWarning size={30} aria-hidden="true" />}
      </div>
      <h1 className="text-2xl font-semibold text-foreground">{status === 'checking' ? 'Входимо через Google' : confirmed ? 'Ви увійшли до Xelay' : sessionEnded ? authUser ? 'Сеанс Xelay змінено' : 'Ви вийшли з акаунта' : 'Не вдалося завершити вхід'}</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{status === 'checking' ? 'Перевіряємо вхід і готуємо ваш профіль.' : confirmed ? 'Ваш акаунт готовий. Можна продовжувати.' : sessionEnded ? authUser ? 'Поверніться на головну, щоб продовжити з поточним акаунтом.' : 'Завершити створення профілю можна після наступного входу.' : error}</p>
      {confirmed && <Link to={businessAccount ? '/business' : xelayUser?.accountType === 'teacher' ? '/teaching' : '/news'} className="xelay-btn mt-6 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary/90">Перейти до Xelay</Link>}
      {(status === 'error' || sessionEnded && !authUser) && <>
        {googleAuthEnabled && <button type="button" disabled={retrying} onClick={() => void retry()} className="xelay-btn mt-6 min-h-12 w-full rounded-xl bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-60">{retrying ? 'Зачекайте…' : 'Спробувати Google ще раз'}</button>}
        <button type="button" disabled={retrying} onClick={() => setShowAuth(true)} className="xelay-btn mt-3 min-h-12 w-full rounded-xl border border-border px-4 font-semibold">Увійти за допомогою пошти</button>
      </>}
      {status !== 'checking' && <Link to="/" className="xelay-btn mt-3 inline-flex min-h-10 items-center justify-center rounded-full px-4 text-sm text-muted-foreground hover:bg-muted">На головну</Link>}
    </section>
  </main>
  return confirmed ? <GoogleRegistrationGate>{content}</GoogleRegistrationGate> : content
}

function EmailAuthCallback() {
  const { refreshUser, authUser, xelayUser, businessAccount } = useAuth()
  const [status, setStatus] = useState<'checking' | 'confirmed' | 'invalid' | 'unavailable'>(initialAuthEmailLink.isConfirmation && !initialAuthEmailLink.hasError ? 'checking' : 'invalid')
  const [showAuth, setShowAuth] = useState(false)
  const [confirmedTeacher, setConfirmedTeacher] = useState(false)
  const [emailResult, setEmailResult] = useState<{ userId: string; email: string; pendingEmail: string } | null>(null)
  const verifiedEmail = emailResult?.userId === authUser?.id ? emailResult : null
  const active = useRef(true)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  const confirm = async (session: Session) => {
    try {
      const state = await readAcademicEmailState(supabase, session.user.id)
      await refreshUser()
      if (!active.current) return
      setConfirmedTeacher(session.user.user_metadata?.account_type === 'teacher')
      setEmailResult({ userId: session.user.id, ...state })
      setStatus('confirmed')
    } catch {
      // Accepting a valid link may succeed before this separate status read fails.
      // Do not tell the user that their already-consumed link is invalid.
      if (active.current) setStatus('unavailable')
    }
  }
  const usernameNotice = registrationUsernameNotice(authUser, xelayUser)
  // This selects the next page only; teaching permissions remain server checked.
  const teacherDestination = confirmedTeacher || xelayUser?.accountType === 'teacher' || xelayUser?.isTeacher === true || authUser?.user_metadata?.account_type === 'teacher'
  if (status === 'unavailable' || status === 'confirmed' && !verifiedEmail) return <main className="mx-auto max-w-md px-5 py-16 text-center">
    <h1 className="text-2xl font-semibold">Перевірте стан пошти у профілі</h1>
    <p className="mt-4 text-sm text-muted-foreground">Не вдалося прочитати актуальний стан цього акаунта. Це не означає, що посилання недійсне. Відкрийте свій профіль і натисніть «Перевірити зміну пошти».</p>
    <Link to="/profile" className="mt-6 inline-flex min-h-11 items-center rounded-full border border-border px-5">До профілю</Link>
  </main>
  if (status === 'invalid' && initialAuthEmailLink.emailChangeHint && !initialAuthEmailLink.hasError) return <main className="mx-auto max-w-md px-5 py-16 text-center">
    <h1 className="text-2xl font-semibold">Зміну пошти ще не завершено</h1>
    <p className="mt-4 text-sm text-muted-foreground">Прийнято лише одне підтвердження. Відкрийте останній лист про зміну пошти на іншій адресі: потрібні посилання зі старої та нової пошти. Потім у профілі натисніть «Перевірити зміну пошти». Новий акаунт створювати не потрібно.</p>
    <Link to="/profile" className="mt-6 inline-flex min-h-11 items-center rounded-full border border-border px-5">До профілю</Link>
  </main>


  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12 sm:py-20">
      {showAuth && <AuthModal onClose={() => setShowAuth(false)} />}
      <section className="w-full max-w-md rounded-3xl border border-border bg-card px-5 py-8 text-center sm:px-8" aria-live="polite">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          {status === 'checking' ? <Loader2 size={30} className="animate-spin" aria-hidden="true" /> : status === 'confirmed' ? <CheckCircle2 size={30} aria-hidden="true" /> : <MailWarning size={30} aria-hidden="true" />}
        </div>
        <h1 className="text-2xl font-semibold text-foreground">{status === 'checking' ? 'Підтвердіть акаунт' : status === 'confirmed' ? verifiedEmail?.pendingEmail ? 'Зміну пошти ще не завершено' : initialAuthEmailLink.isEmailChange ? 'Поточна адреса для входу' : 'Пошту підтверджено' : 'Посилання недійсне'}</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          {status === 'checking' ? 'Перевірте адресу пошти перед продовженням.' : status === 'confirmed' ? verifiedEmail?.pendingEmail ? 'Сервер ще очікує підтвердження зміни. Відкрийте останні листи на обох адресах. До завершення використовуйте поточну пошту для входу, а не реєстрацію.' : initialAuthEmailLink.isEmailChange ? 'Цю адресу підтверджено сервером. Ви залишаєтеся у своєму акаунті зі своїми групами, оцінками та підпискою.' : businessAccount ? 'Пошту підтверджено. Додайте дані організації та подайте їх на перевірку в окремому кабінеті.' : teacherDestination ? 'Пошту підтверджено. Перейдіть до викладання, щоб подати заявку з Telegram або телефоном чи переглянути статус уже поданої заявки. Після підтвердження можна підключити групу.' : 'Реєстрацію завершено. Можна приєднатися до своєї групи.' : 'Посилання могло застаріти або вже бути використаним. Спробуйте увійти: якщо пошту ще не підтверджено, можна повторно надіслати лист.'}
        </p>
        {status === 'confirmed' && verifiedEmail && (initialAuthEmailLink.isEmailChange || verifiedEmail.pendingEmail) && <div className="mt-4 space-y-2 break-all text-sm"><p>Для входу: <strong>{verifiedEmail.email}</strong></p>{verifiedEmail.pendingEmail && <p>Очікує підтвердження: <strong>{verifiedEmail.pendingEmail}</strong></p>}<Link to="/profile" className="inline-flex min-h-11 items-center rounded-full border border-border px-5">Перевірити у профілі</Link></div>}
        {status === 'checking' && <EmailLinkConfirmation onAccepted={confirm} />}
        {status === 'confirmed' && usernameNotice && <p className="mt-4 break-words text-sm leading-relaxed text-foreground">{usernameNotice}</p>}
        {status === 'confirmed' && <Link to={businessAccount ? '/business' : teacherDestination ? '/teaching' : '/news'} className="mt-6 inline-flex min-h-[3rem] w-full items-center justify-center rounded-xl bg-primary px-4 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 xelay-btn">{teacherDestination ? 'Перейти до викладання' : 'Перейти до Xelay'}</Link>}
        {status !== 'confirmed' && <button type="button" onClick={() => setShowAuth(true)} className="mt-6 min-h-[3rem] w-full rounded-xl border border-border px-4 font-semibold transition-colors hover:bg-muted xelay-btn">Перейти до входу</button>}
        {status !== 'checking' && <Link to="/" className="mt-3 inline-flex min-h-[2.5rem] items-center justify-center rounded-full px-4 text-sm text-muted-foreground hover:bg-muted xelay-btn">На головну</Link>}
      </section>
    </main>
  )
}
