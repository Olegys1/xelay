import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Moon, Sun, Smartphone, Monitor } from 'lucide-react'
import { createLocalOpportunitiesRepository } from '../../lib/opportunities/localRepository'
import { LOCAL_STUDENT_PROFILE, LOCAL_WORKSPACE_KEY } from '../../lib/opportunities/fixtures'
import type { WorkspaceRole } from '../../lib/opportunities/types'
import { ensureBusinessPreviewExamples } from '../../lib/business/previewExamples'
import { OpportunitiesProvider, useOpportunities } from '../opportunities/OpportunitiesContext'
import { OpportunitiesWorkspace } from '../opportunities/OpportunitiesWorkspace'
import { CompanyAccountPanel } from '../opportunities/CompanyAccountPanel'
import { newOrganization } from '../../lib/opportunities/organizations'
import { BusinessPlans } from './BusinessPlans'
import { TutorsWorkspace } from './TutorsWorkspace'
import { OrganizerWorkspace } from './OrganizerWorkspace'
import { OrganizerPromotions, TutorPromotions } from './BusinessPromotions'
import { BusinessStudentShowcase } from './BusinessStudentShowcase'
import { LocalBusinessNotifications } from './LocalBusinessNotifications'
import type { BusinessNotificationTarget } from '../../lib/business/notifications'
import type { PromotionTarget } from '../../lib/business/promotions'
import '../opportunities/Opportunities.css'
import './BusinessWorkspace.css'

const roles = ['company', 'school', 'organizer', 'student', 'tutor', 'admin', 'new-company', 'new-school'] as const
type PreviewRole = typeof roles[number]
const roleLabels: Record<PreviewRole, string> = { company: 'Компанія', school: 'Навчальна школа', organizer: 'Організатор подій', student: 'Студент', tutor: 'Репетитор', admin: 'Адміністратор', 'new-company': 'Реєстрація компанії', 'new-school': 'Реєстрація школи' }
function initialRole(): PreviewRole { const value = new URLSearchParams(location.search).get('role') || sessionStorage.getItem('xelay-business-preview-role'); return roles.includes(value as PreviewRole) ? value as PreviewRole : 'company' }
type NotificationNavigation = BusinessNotificationTarget & { token: number; scope: string }
const workspaceTarget = (target?: NotificationNavigation) => target ? { section: target.module === 'promotions' ? 'promotion' : target.module === 'plans' ? 'plans' : target.view === 'membership' ? 'team' : target.view, entityId: target.module === 'promotions' ? target.parentId || target.entityId : target.entityId, token: target.token } : undefined
function StudentBusinessPreview({ notificationContent, notificationLink }: { notificationContent: ReactNode; notificationLink?: NotificationNavigation }) {
  const { data, setView, setSelectedOpportunityId } = useOpportunities()
  const [tab, setTab] = useState<'catalogue' | 'tutors' | 'events'>('catalogue')
  const [offerId, setOfferId] = useState<string>(), [eventId, setEventId] = useState<string>()
  useEffect(() => { if (notificationLink) setTab(notificationLink.module === 'tutoring' ? 'tutors' : notificationLink.module === 'organizers' ? 'events' : 'catalogue') }, [notificationLink?.token])
  function open(target: PromotionTarget) {
    if (target.kind === 'tutor') { setOfferId(target.id); setTab('tutors') }
    else if (target.kind === 'organizer') { setEventId(target.id); setTab('events') }
    else { setTab('catalogue'); setView('opportunities'); setSelectedOpportunityId(target.id) }
  }
  return <>
    <div className="xb-preview-module xb-preview-module-nav"><nav className="xb-preview-tabs" aria-label="Студентський простір">
      {([['catalogue','Можливості'],['tutors','Репетитори'],['events','Події організаторів']] as const).map(([id,label])=><button key={id} aria-current={tab===id?'page':undefined} onClick={()=>setTab(id)}>{label}</button>)}
    </nav>{tab==='catalogue'&&<BusinessStudentShowcase onOpen={open}/>}</div>
    {tab==='tutors'?<div className="xb-preview-module"><TutorsWorkspace mode="student" notificationContent={notificationContent} notificationTarget={notificationLink?.module === "tutoring" ? workspaceTarget(notificationLink) : undefined} openOfferId={offerId} onOpenHandled={()=>setOfferId(undefined)} promotionVisitorId={data.actor.id} advertisingEnabled={!data.actor.premium && data.settings.advertisingEnabled}/></div>:tab==='events'?<OrganizerWorkspace mode="student" notificationContent={notificationContent} notificationTarget={notificationLink?.module === "organizers" ? workspaceTarget(notificationLink) : undefined} openEventId={eventId} onOpenHandled={()=>setEventId(undefined)} promotionVisitorId={data.actor.id} advertisingEnabled={!data.actor.premium && data.settings.advertisingEnabled}/>:<OpportunitiesWorkspace notificationContent={notificationContent} notificationTarget={notificationLink?.module === "opportunities" ? workspaceTarget(notificationLink) : undefined}/>}
  </>
}
export function LocalBusinessPreview() {
  useState(() => { ensureBusinessPreviewExamples(); return true })
  const params = new URLSearchParams(location.search)
  const [role, setRole] = useState<PreviewRole>(initialRole)
  const [dark, setDark] = useState(params.get('theme') === 'dark')
  const [phone, setPhone] = useState(false)
  const embedded = params.get('embedded') === '1'
  const [adminTab, setAdminTab] = useState<'organizations' | 'tutors' | 'plans' | 'events'>('organizations')
  const [registered, setRegistered] = useState(false)
  const [promotedTutorOfferId, setPromotedTutorOfferId] = useState<string>()
  const [notificationNavigation, setNotificationNavigation] = useState<NotificationNavigation>()
  const notificationLink = notificationNavigation?.scope === role ? notificationNavigation : undefined
  const [error, setError] = useState('')
  const [demoAds, setDemoAds] = useState<boolean | null>(null), [adsBusy, setAdsBusy] = useState(false), [settingsVersion, setSettingsVersion] = useState(0)
  const settingsRepository = useMemo(() => createLocalOpportunitiesRepository('admin'), [])
  const fresh = role.startsWith('new-')
  const repositoryRole: WorkspaceRole = role === 'school' || role === 'new-school' ? 'school' : role === 'admin' ? 'admin' : role === 'student' ? 'student' : 'company'
  const repository = useMemo(() => createLocalOpportunitiesRepository(repositoryRole, false, fresh, role === 'student'), [repositoryRole, fresh, role, registered, settingsVersion])
  useEffect(() => {
    let active = true
    const reload = () => { void settingsRepository.load().then(snapshot => { if (active) setDemoAds(snapshot.settings.advertisingEnabled) }).catch(() => { if (active) setDemoAds(null) }) }
    const storage = (event: StorageEvent) => { if (event.key === LOCAL_WORKSPACE_KEY) reload() }
    reload(); window.addEventListener('storage', storage); window.addEventListener('focus', reload)
    return () => { active = false; window.removeEventListener('storage', storage); window.removeEventListener('focus', reload) }
  }, [settingsRepository, role])
  async function toggleDemoAds() {
    if (adsBusy || demoAds === null) return
    setAdsBusy(true); setError('')
    try {
      const snapshot = await settingsRepository.load()
      const updated = await settingsRepository.execute({ type: 'settings.save', settings: { ...snapshot.settings, advertisingEnabled: !snapshot.settings.advertisingEnabled } })
      setDemoAds(updated.settings.advertisingEnabled); setSettingsVersion(version => version + 1)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не вдалося змінити показ реклами у демо.') }
    finally { setAdsBusy(false) }
  }
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.title = 'Xelay для бізнесу · локальна версія'
    const url = new URL(location.href); url.searchParams.set('role', role); url.searchParams.set('theme', dark ? 'dark' : 'light'); history.replaceState(null, '', url)
    sessionStorage.setItem('xelay-business-preview-role', role)
  }, [role, dark])
  function openNotification(target: BusinessNotificationTarget) {
    setNotificationNavigation(previous => ({ ...target, token: (previous?.token || 0) + 1, scope: role }))
    if (role === 'admin') setAdminTab(target.module === 'tutoring' ? 'tutors' : target.module === 'organizers' ? 'events' : target.module === 'plans' || target.module === 'promotions' ? 'plans' : 'organizations')
  }
  const notificationContent = <LocalBusinessNotifications key={role} role={role === 'new-school' ? 'school' : role === 'new-company' ? 'company' : role} repository={repository} onOpen={openNotification}/>
  const studentContent = <OpportunitiesProvider repository={repository} profileSeed={LOCAL_STUDENT_PROFILE}><StudentBusinessPreview notificationContent={notificationContent} notificationLink={notificationLink}/></OpportunitiesProvider>
  const adminContent = <>
    <div className="xb-preview-module xb-preview-module-nav"><div className="xb-admin-notifications"><h1 className="xb-admin-title">Керування Xelay</h1>{adminTab !== 'organizations' && notificationContent}</div><nav className="xb-preview-tabs" aria-label="Керування">
      {([['organizations','Компанії та школи'],['events','Організатори та події'],['tutors','Репетитори'],['plans','Індивідуальні пакети']] as const).map(([id,label])=><button key={id} aria-current={adminTab===id?'page':undefined} onClick={()=>setAdminTab(id)}>{label}</button>)}
    </nav></div>
    {adminTab==='plans'?<div className="xb-preview-module"><BusinessPlans admin/></div>:adminTab==='tutors'?<div className="xb-preview-module"><TutorsWorkspace mode="admin" notificationTarget={workspaceTarget(notificationLink)}/></div>:adminTab==='events'?<OrganizerWorkspace mode="admin" notificationTarget={workspaceTarget(notificationLink)}/>:<OpportunitiesProvider repository={repository}><OpportunitiesWorkspace notificationContent={notificationContent} notificationTarget={workspaceTarget(notificationLink)}/></OpportunitiesProvider>}
  </>
  return <div className="xb-preview-content">
    {!embedded&&<header className="xb-preview-toolbar"><strong>Xelay для бізнесу · локальна версія</strong><label><span className="op-sr-only">Роль перегляду</span><select aria-label="Роль перегляду" value={role} onChange={e=>{setRole(e.target.value as PreviewRole);setRegistered(false);setError('')}}>{roles.map(value=><option key={value} value={value}>{roleLabels[value]}</option>)}</select></label><button onClick={()=>setPhone(!phone)} aria-label={phone?'Комп’ютер':'Телефон'}>{phone?<Monitor size={17}/>:<Smartphone size={17}/>}</button><button onClick={()=>setDark(!dark)} aria-label={dark?'Світла тема':'Темна тема'}>{dark?<Sun size={17}/>:<Moon size={17}/>}</button><button type="button" role="switch" aria-checked={demoAds === true} aria-label="Реклама у демо" disabled={demoAds === null || adsBusy} title="Лише показ демонстраційних кампаній у цьому браузері. Робочий Xelay не змінюється." onClick={()=>void toggleDemoAds()}>Реклама у демо: {adsBusy?'зберігаємо':demoAds === null?'завантаження':demoAds?'увімкнена':'вимкнена'}</button></header>}
    <div className="xb-preview-note">Демонстраційні дані зберігаються в цьому браузері. Без реальних оплат, листів і змін робочого Xelay.</div>
    {error&&<p role="alert">{error}</p>}
    {phone&&!embedded?<div className="xb-preview-phone"><iframe title="Мобільний Xelay для бізнесу" src={`${location.pathname}?role=${role}&theme=${dark?'dark':'light'}&embedded=1`}/></div>
      :role==='tutor'?<TutorsWorkspace mode="tutor" notificationContent={notificationContent} notificationTarget={workspaceTarget(notificationLink)} onPromoteOffer={setPromotedTutorOfferId} promotionContent={<TutorPromotions initialTargetId={promotedTutorOfferId}/>} plansContent={<BusinessPlans kind="tutor"/>}/>
      :role==='organizer'?<OrganizerWorkspace notificationContent={notificationContent} notificationTarget={workspaceTarget(notificationLink)} promotionContent={targetId=><OrganizerPromotions initialTargetId={targetId}/>}/>
      :fresh&&!registered?<div className="xb-preview-module"><CompanyAccountPanel mode="local" onReady={async profile=>{if(!profile)return;try{const repo=createLocalOpportunitiesRepository(profile.kind,false,true);const data=await repo.load();if(!data.actor.companyIds.length)await repo.execute({type:'company.save',company:newOrganization(data.actor.id,profile.kind,{name:profile.companyName,contactName:profile.fullName,contactEmail:profile.email})});setRole(profile.kind==='school'?'new-school':'new-company');setRegistered(true)}catch(reason){setError(reason instanceof Error?reason.message:'Не вдалося створити профіль.')}}}/></div>
      :role==='student'?studentContent:role==='admin'?adminContent:<OpportunitiesProvider repository={repository}><OpportunitiesWorkspace notificationContent={notificationContent} notificationTarget={workspaceTarget(notificationLink)}/></OpportunitiesProvider>}
  </div>
}
