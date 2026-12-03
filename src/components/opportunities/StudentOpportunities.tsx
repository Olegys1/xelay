import { useEffect, useState, type ReactNode } from 'react'
import { ArrowRight, Bell, Bookmark, Building2, CalendarDays, Check, ChevronRight, Compass, FileUser, GraduationCap, LockKeyhole, MessageCircle, ShieldCheck } from 'lucide-react'
import { useOpportunities } from './OpportunitiesContext'
import type { CareerView } from './OpportunitiesContext'
import { StudentPanel } from './StudentPanel'
import { CompanyPanel } from './CompanyPanel'
import { CareerModal, Field, dateLabel } from './shared'
import { ResumeStudio } from './ResumeStudio'
import { resumeApproved } from '../../lib/opportunities/resumeWorkflow'
import { DiscoveryCategories } from './StudentDiscovery'
import { CatalogueLight } from './CatalogueLight'
import './StudentOpportunities.css'
import './StudentDiscovery.css'
import './DiscoveryGallery.css'
import './StudentDiscoveryMotion.css'

const navigation: Array<{ id: CareerView; label: string; icon: typeof Compass }> = [
  { id: 'opportunities', label: 'Огляд', icon: Compass }, { id: 'companies', label: 'Компанії', icon: Building2 },
  { id: 'schools', label: 'Школи', icon: GraduationCap }, { id: 'events', label: 'Події', icon: CalendarDays },
  { id: 'saved', label: 'Збережене', icon: Bookmark }, { id: 'applications', label: 'Відгуки', icon: MessageCircle },
]
export function StudentOpportunities({ notificationContent, notificationTarget }: { notificationContent?: ReactNode; notificationTarget?: { section: string; entityId?: string; token: number } } = {}) {
  const { data, view, setView } = useOpportunities()
  const approved = resumeApproved(data.resumeReview)
  const teamAccess = data.actor.companyIds.length > 0 || data.members.some(m => m.userId === data.actor.id && m.status === 'pending')
  const locked = !approved && !['resume', 'applications', ...(teamAccess ? ['company'] : [])].includes(view)
  const pending = data.resumeReview?.status === 'pending'
  const action = () => setView('resume')
  const catalogue = approved && view === 'opportunities'
  useEffect(() => {
    if (!notificationTarget) return
    setView(notificationTarget.section === 'team' && teamAccess ? 'company' : notificationTarget.section === 'resume' ? 'resume' : ['applications', 'messages', 'recruiting'].includes(notificationTarget.section) ? 'applications' : 'opportunities')
  }, [notificationTarget?.token])
  return <div className={catalogue ? 'om-surface od-surface od-lit-catalogue' : 'om-surface od-surface'}>
    {catalogue && <CatalogueLight />}
    <main className="op-workspace om-shell">
    <header className="od-header"><a href="/" className="om-brand od-brand" aria-label="На головну Xelay"><img src="/images/xelay-header-logo.png" alt="Xelay" width="104" height="44" /></a>
    <nav className="om-nav" aria-label="Розділи можливостей">{navigation.map(item => <button key={item.id} aria-current={view === item.id ? 'page' : undefined} onClick={() => setView(item.id)}><item.icon size={18} /><span>{item.label}</span>{!approved && item.id !== 'applications' && <LockKeyhole size={12} className="om-nav-lock" />}</button>)}{teamAccess && <button aria-current={view === 'company' ? 'page' : undefined} onClick={() => setView('company')}><Building2 size={18} />Команда компанії</button>}</nav><div className="od-account">{notificationContent || <StudentNotifications />}<button className="od-resume-access" aria-current={view === 'resume' ? 'page' : undefined} onClick={action}><FileUser size={16} />Моє резюме{approved && <Check size={14} />}</button></div></header>
    <div key={view === 'resume' ? 'resume' : locked ? 'gate' : view} className="om-content">
      {view === 'company' && teamAccess ? <CompanyPanel /> : view === 'resume' ? <ResumeStudio /> : locked ? <>
      <section className="om-entry">
        <div className="om-entry-copy"><p className="op-eyebrow">СТУДЕНТСЬКІ МОЖЛИВОСТІ</p><h1>Твоє<br /><em>резюме</em></h1><p>{pending ? 'Резюме вже на перевірці. Після схвалення ти отримаєш доступ до каталогу.' : 'Щоб переглядати вакансії, стажування, курси й події, заповни та підтвердь резюме.'}</p><button className="op-button" onClick={action}>{pending ? 'Переглянути статус' : data.resume ? 'Продовжити резюме' : 'Створити резюме'}<ArrowRight size={18} /></button><small><ShieldCheck size={15} />Досвід і сертифікати необов’язкові.</small></div>
        <section className="om-directory-preview od-locked-destinations" aria-label="Що відкриється після завершення резюме"><h2>Після завершення резюме</h2><DiscoveryCategories /></section>
      </section>
      <section className="om-entry-steps" aria-label="Як отримати доступ">{[{ title: 'Заповни резюме', text: 'Додай фото й розкажи, де навчаєшся та що вмієш.' }, { title: 'Підтвердь резюме', text: 'Перевір свої дані. Очікувати рішення адміністратора не потрібно.' }, { title: 'Відкрий каталог', text: 'Зберігай пропозиції та стеж за відповідями на свої заявки.' }].map((item, i) => <article key={item.title}><span>0{i + 1}</span><div><h2>{item.title}</h2><p>{item.text}</p></div>{i < 2 && <ChevronRight size={17} />}</article>)}</section>
      </> : <>{view === 'opportunities' && <div className="om-welcome od-welcome"><div><h1>Можливості</h1></div><button className="om-approved-chip" onClick={action}><ShieldCheck size={17} />Резюме готове<ChevronRight size={15} /></button></div>}<StudentPanel notificationTarget={notificationTarget}/></>}
    </div>
    <footer className="om-footer"><span>Xelay · Можливості</span><span><LockKeyhole size={13} />Підтвердження досягнень доступні тільки тобі й адміністрації.</span></footer>
  </main></div>
}

function StudentNotifications() {
  const { data, execute, busy, toast } = useOpportunities()
  const [open, setOpen] = useState(false)
  const [preferences, setPreferences] = useState(() => new URLSearchParams(location.search).get('tab') === 'preferences')
  const [digest, setDigest] = useState(data.preferences.digest)
  const [directions, setDirections] = useState(data.preferences.directions.join(', '))
  const unread = data.notifications.filter(n => !n.read).length
  return <><button aria-label={`Сповіщення можливостей${unread ? ': ' + unread + ' нових' : ''}`} onClick={() => setOpen(true)}><Bell size={18} />{unread > 0 && <span>{unread}</span>}</button>
    {open && <CareerModal portal title="Сповіщення" onClose={() => setOpen(false)}><div className="op-notifications">{data.notifications.length ? data.notifications.map(n => <article key={n.id} className={n.read ? '' : 'is-unread'}><div><strong>{n.title}</strong><p>{n.body}</p><small>{dateLabel(n.createdAt)}</small></div>{!n.read && <button className="op-icon-button" aria-label="Позначити прочитаним" disabled={busy} onClick={() => void execute({ type: 'notification.read', id: n.id })}><Check size={18} /></button>}</article>) : <p>Нових сповіщень немає.</p>}</div><button className="om-link" onClick={() => { setOpen(false); setDigest(data.preferences.digest); setDirections(data.preferences.directions.join(', ')); setPreferences(true) }}>Налаштувати добірку на пошту<ArrowRight size={16} /></button></CareerModal>}
    {preferences && <CareerModal portal title="Добірка можливостей" onClose={() => setPreferences(false)}><form className="op-form" onSubmit={async e => { e.preventDefault(); if (await execute({ type: 'preferences.save', preferences: { ...data.preferences, digest, directions: directions.split(',').map(s => s.trim()).filter(Boolean) } })) { toast('Налаштування збережено.'); setPreferences(false) } }}><Field label="Цікаві напрями" hint="Через кому"><input value={directions} maxLength={300} onChange={e => setDirections(e.target.value)} /></Field><label className="op-check"><input type="checkbox" checked={digest} onChange={e => setDigest(e.target.checked)} /><span>Щотижнева добірка на пошту після завершення резюме</span></label><button className="op-button" disabled={busy}>Зберегти налаштування</button></form></CareerModal>}
  </>
}
