import type { CSSProperties } from 'react'
import { ArrowRight, ArrowUpRight, BookOpen, BriefcaseBusiness, FileText, Plus, ShieldCheck, Users } from 'lucide-react'
import type { CareerApplication, Company, Opportunity } from '../../lib/opportunities/types'
import './OrganizationOverview.css'
import { BusinessGuide } from '../business/BusinessGuide'
import '../business/BusinessWorkspace.css'

type OverviewDestination = 'offers' | 'applications' | 'messages' | 'profile'
type OverviewProps = {
  school: boolean
  company?: Company
  offers: Opportunity[]
  applications: CareerApplication[]
  onCreate: () => void
  onVerify: () => void
  onNavigate: (view: OverviewDestination, status?: string) => void
}

export function OrganizationOverview({ school, company, offers, applications, onCreate, onVerify, onNavigate }: OverviewProps) {
  const published = offers.filter(offer => offer.status === 'approved').length
  const pending = offers.filter(offer => offer.status === 'pending').length
  const drafts = offers.filter(offer => offer.status === 'draft').length
  const changes = offers.filter(offer => offer.status === 'changes').length
  const newApplications = applications.filter(application => application.status === 'sent').length
  const invited = applications.filter(application => application.status === 'invited').length
  const verified = company?.status === 'approved'
  const inReview = company?.status === 'pending'
  const next = !verified ? {
    icon: ShieldCheck,
    label: inReview ? 'Ваш профіль на перевірці' : 'Підтвердьте організацію',
    description: inReview ? 'Тим часом підготуйте першу публікацію.' : 'Підтвердьте організацію, щоб публікувати можливості.',
    action: inReview ? 'Створити чернетку' : 'Підтвердити організацію',
    onClick: inReview ? onCreate : onVerify,
  } : newApplications > 0 ? {
    icon: Users, label: 'Нові заявки',
    description: `Нових заявок: ${newApplications}. Познайомтеся зі студентами та оберіть наступний крок.`,
    action: 'Переглянути заявки', onClick: () => onNavigate('applications', 'sent'),
  } : changes > 0 ? {
    icon: FileText, label: 'Уточніть публікації',
    description: `Пропозицій із зауваженнями модератора: ${changes}.`,
    action: 'Переглянути зауваження', onClick: () => onNavigate('offers', 'changes'),
  } : drafts > 0 ? {
    icon: FileText, label: 'Продовжіть чернетку',
    description: `Незавершених чернеток: ${drafts}. Поверніться, коли зручно.`,
    action: 'До чернеток', onClick: () => onNavigate('offers', 'draft'),
  } : {
    icon: school ? BookOpen : BriefcaseBusiness,
    label: pending ? 'Публікації на перевірці' : school ? 'Відкрийте набір на курс' : 'Опублікуйте першу вакансію',
    description: pending ? `На розгляді команди Xelay: ${pending}. Рішення буде у сповіщеннях.` : school ? 'Вкажіть програму, ціну та дати навчання.' : 'Вкажіть завдання, оплату та графік роботи.',
    action: pending ? 'Переглянути статус' : school ? 'Додати курс' : 'Створити вакансію',
    onClick: pending ? () => onNavigate('offers', 'pending') : onCreate,
  }
  const metrics = [
    { value: published, label: school ? 'Схвалені курси' : 'Схвалені публікації', target: 'offers' as const, status: 'approved', note: 'Пройшли перевірку Xelay' },
    { value: newApplications, label: 'Нові заявки', target: 'applications' as const, status: 'sent', note: 'Очікують вашої відповіді' },
    { value: invited, label: school ? 'Запрошення на навчання' : 'Запрошення на співбесіду', target: 'applications' as const, status: 'invited', note: 'Запрошення надіслано' },
    { value: drafts, label: 'Ваші чернетки', target: 'offers' as const, status: 'draft', note: 'Ще не опубліковані' },
  ]

  return <>
    <section className="org-editorial-hero" aria-labelledby="organization-overview-title">
      <div className="org-editorial-copy">
        <div className="org-editorial-eyebrow"><span className="org-editorial-line" /><span>{school ? 'XELAY ДЛЯ ШКІЛ' : 'XELAY ДЛЯ БІЗНЕСУ'}</span></div>
        <h1 id="organization-overview-title">{company?.name || (school ? 'Кабінет школи' : 'Кабінет компанії')}</h1>
        <p>{school ? 'Керуйте курсами, відповідайте на заявки й стежте за набором.' : 'Публікуйте вакансії та навчання, відповідайте студентам і порівнюйте результати.'}</p>
        <div className="org-editorial-actions"><button type="button" className="org-button org-create-button" onClick={onCreate}><Plus size={17} />{school ? 'Створити курс' : 'Додати вакансію'}<ArrowUpRight size={17} /></button><button type="button" className="org-editorial-secondary" onClick={() => onNavigate('offers')}>{school ? 'Мої програми' : 'Мої публікації'}<ArrowRight size={16} /></button></div>
      </div>
      <BusinessGuide kind={school ? 'school' : 'company'} />
    </section>

    <section className="org-next-step" aria-label="Ваш наступний крок">
      <div className="org-next-icon"><next.icon size={21} strokeWidth={1.6} /><i /></div>
      <div><span>ВАШ НАСТУПНИЙ КРОК</span><h2>{next.label}</h2><p>{next.description}</p></div>
      <button type="button" onClick={next.onClick}>{next.action}<ArrowUpRight size={18} /></button>
    </section>

    <div className="org-summary-strip" aria-label="Стан вашої організації">{metrics.map((metric, index) => <button type="button" key={metric.label} style={{ '--org-delay': `${index * 65}ms` } as CSSProperties} onClick={() => onNavigate(metric.target, metric.status)}>
      <span className="org-summary-label">{metric.label}<ArrowUpRight size={15} /></span><strong>{metric.value.toString().padStart(2, '0')}</strong><small>{metric.note}</small>
    </button>)}</div>
  </>
}
