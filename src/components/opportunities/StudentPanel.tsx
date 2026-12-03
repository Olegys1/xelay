import { HighlightedListing, listingHighlight } from '../business/HighlightedListing'
import {useServerPromotionCampaigns,usePromotionRecorder,ServerPromotionShelf} from '../business/ServerPromotions'
import { CandidateInvitations } from '../business/CandidateInvitations'
import { OpportunityCover } from './OpportunityCover'
import { OpportunitiesPlus } from './OpportunitiesPlus'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  ArrowDownToLine, ArrowRight, BadgeCheck, Bell, Bookmark, Check, CheckCheck, ChevronDown,
  Clock3, Copy, ExternalLink, Eye, EyeOff, FileText, Flag, Globe2, GraduationCap, Heart,
  MapPin, MessageCircle, Search, Send, ShieldCheck, SlidersHorizontal, Sparkles, Upload, X,
} from 'lucide-react'
import { useOpportunities } from './OpportunitiesContext'
import { CareerModal, CompanyMark, EmptyState, Field, StatusPill, dateLabel } from './shared'
import { APPLICATION_LABELS, KIND_LABELS } from '../../lib/opportunities/types'
import type { ApplicationStatus, CareerApplication, CareerFile, CareerResume, Company, Opportunity, OpportunityKind } from '../../lib/opportunities/types'
import { employerResume } from '../../lib/opportunities/resumeWorkflow'
import { interestRank } from '../../lib/opportunities/studentDiscovery'
import { CompareButton, DiscoveryCard, DiscoveryCategories, DiscoveryComparison, isWorkOffer } from './StudentDiscovery'
import './StudentPanel.css'
import { BusinessPromotionShelf, organizationPromotionTargets } from '../business/BusinessPromotions'
import { campaignStatus, promotionLastBump, PROMOTION_CHANGED, readLocalPromotionStore, recordLocalPromotionEvent, type PromotionTarget } from '../../lib/business/promotions'

import { businessRecommendation, rankBusinessOpportunities } from '../../lib/business/recommendations'
import { recordServerListingEvent } from '../../lib/business/listingAnalyticsRepository'
import { recordLocalListingEvent } from '../../lib/business/listingMetrics'

const FORMAT_LABELS = { remote: 'Дистанційно', office: 'На місці', hybrid: 'Гібридно' }
const KIND_KEYS: OpportunityKind[] = ['job', 'internship', 'course', 'event']
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv' }).format(new Date())
const expired = (item: Opportunity) => item.status === 'closed' || Boolean(item.deadline && item.deadline < today())
const sizeLabel = (size: number) => size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} КБ` : `${(size / (1024 * 1024)).toFixed(1)} МБ`

function safeLink(value: string, allowBlob = false) {
  try {
    const url = new URL(value)
    return (!url.username && !url.password && (url.protocol === 'https:' || (allowBlob && url.protocol === 'blob:'))) ? url.href : ''
  } catch { return '' }
}

function ReadSection({ title, children }: { title: string; children: ReactNode }) {
  if (!children) return null
  return <section className="op-student-read-section"><h3>{title}</h3><div>{children}</div></section>
}

function CareerFileButton({ file }: { file: CareerFile }) {
  const { fileUrl, toast } = useOpportunities()
  const [loading, setLoading] = useState(false)
  const open = async () => {
    setLoading(true)
    try {
      const href = await fileUrl(file)
      const url = /^\/business\/document\/[a-f0-9-]{36}$/i.test(href) ? href : safeLink(href, true)
      if (!url) throw new Error('Файл поки недоступний.')
      const anchor = document.createElement('a')
      anchor.href = url; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'
      const parsed = new URL(url, window.location.origin)
      const privateRoute = parsed.origin === window.location.origin && /^\/business\/document\/[a-f0-9-]{36}$/i.test(parsed.pathname)
      if (!privateRoute) anchor.download = file.name
      anchor.click()
    } catch (error) { toast(error instanceof Error ? error.message : 'Не вдалося відкрити файл.') }
    finally { setLoading(false) }
  }
  return <button type="button" className="op-student-file" onClick={() => void open()} disabled={loading}><FileText size={20} /><span><strong>{file.name}</strong><small>PDF · {sizeLabel(file.size)}</small></span><ArrowDownToLine size={17} /><span className="op-sr-only">{loading ? 'Відкриваємо файл' : 'Відкрити файл'}</span></button>
}

function ResumeSnapshot({ resume, showContact = true }: { resume: CareerResume; showContact?: boolean }) {
  return <div className="op-student-resume-preview">
    {resume.avatarUrl && <img className="om-snapshot-avatar" src={resume.avatarUrl} alt="" referrerPolicy="no-referrer" />}
    <header><span className="op-eyebrow">Резюме</span><h3>{resume.fullName}</h3>{resume.headline && <p>{resume.headline}</p>}</header>
    <div className="op-student-meta">{resume.city && <span><MapPin size={15} />{resume.city}</span>}{resume.format && <span><Globe2 size={15} />{resume.format}</span>}{resume.availability && <span><Clock3 size={15} />{resume.availability}</span>}</div>
    {resume.seeking.length > 0 && <div className="op-student-tags">{resume.seeking.map(kind => <span key={kind}>{KIND_LABELS[kind]}</span>)}</div>}
    <ReadSection title="Про мене">{resume.about}</ReadSection>
    <ReadSection title="Освіта">{resume.education}</ReadSection>
    {resume.skills.length > 0 && <ReadSection title="Навички"><div className="op-student-tags">{resume.skills.map(skill => <span key={skill}>{skill}</span>)}</div></ReadSection>}
    <ReadSection title="Мови">{resume.languages}</ReadSection>
    <ReadSection title="Досвід">{resume.experience}</ReadSection>
    <ReadSection title="Проєкти та досягнення">{resume.projects}</ReadSection>
    {!!resume.credentials?.length && <ReadSection title="Підтверджені досягнення">{resume.credentials.map(item => <p key={item.id}><strong>{item.title}</strong> · {item.issuer}{item.verified && <span className="op-student-meta"><BadgeCheck size={14} />Підтвердження переглянуто</span>}</p>)}</ReadSection>}
    <ReadSection title="Побажання щодо оплати">{resume.salary}</ReadSection>
    {safeLink(resume.portfolioUrl) && <ReadSection title="Портфоліо"><a href={safeLink(resume.portfolioUrl)} target="_blank" rel="noopener noreferrer" className="op-student-inline-link">Відкрити портфоліо <ExternalLink size={15} /></a></ReadSection>}
    {showContact && <ReadSection title="Контакт для відповіді">{resume.contact}</ReadSection>}
    {showContact && resume.file && <ReadSection title="Прикріплене резюме"><CareerFileButton file={resume.file} /></ReadSection>}
  </div>
}

function OpportunityCard({ item, company, campaignId, localBumpId, promotionTargets = [], obscured = false, compared, onCompare, onOpen }: {
  item: Opportunity; company?: Company; campaignId?: string; localBumpId?: string; promotionTargets?: PromotionTarget[]; obscured?: boolean; compared: boolean; onCompare: () => void; onOpen: () => void
}) {
  const { data, busy, execute, profileSeed, view, localPreview, repository } = useOpportunities()
  const recordPromotion=usePromotionRecorder()
  const ref = useRef<HTMLElement>(null)
  const recorded = useRef<string | null>(null)
  const saved = data.savedIds.includes(item.id)
  const isExpired = expired(item)
  const studentActions = data.actor.role === 'student'
  const trackListing = (repository.recordListingEvent || (localPreview && location.pathname.includes('.business-preview.local'))) && item.status === 'approved' && company?.status === 'approved' && !isExpired
  useEffect(() => {
    if (obscured || !studentActions || (!localBumpId && !trackListing) || !ref.current || typeof IntersectionObserver === 'undefined') return
    let timer: ReturnType<typeof setTimeout> | undefined
    let visible = false
    const update = () => {
      if (timer) clearTimeout(timer)
      if (visible && document.visibilityState === 'visible') timer = setTimeout(() => { if (localBumpId) recordPromotion(localStorage, localBumpId, data.actor.id, 'impression', promotionTargets); if (trackListing && repository.recordListingEvent) void recordServerListingEvent(repository, data.actor.id, item.id, 'impression'); else if (trackListing) recordLocalListingEvent({ targetId: item.id, ownerId: item.companyId, visitorId: data.actor.id, ownerIds: data.actor.companyIds, type: 'impression', eligible: true, visibleMs: 1000, visibleRatio: .5 }) }, 1000)
    }
    const observer = new IntersectionObserver(entries => { visible = Boolean(entries[0]?.intersectionRatio >= .5); update() }, { threshold: [.5] })
    observer.observe(ref.current); document.addEventListener('visibilitychange', update)
    return () => { observer.disconnect(); if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', update) }
  }, [localBumpId, promotionTargets, studentActions, data.actor.id, data.actor.companyIds, trackListing, item.id, item.companyId, obscured, repository])
  useEffect(() => {
    if (!studentActions || !campaignId || !ref.current || recorded.current === campaignId || typeof IntersectionObserver === 'undefined') return
    let timer: ReturnType<typeof setTimeout> | null = null
    const observer = new IntersectionObserver(entries => {
      const visible = entries[0]?.isIntersecting && entries[0].intersectionRatio >= 0.5 && document.visibilityState === 'visible'
      if (timer) { clearTimeout(timer); timer = null }
      if (visible) timer = setTimeout(() => {
        if (document.visibilityState !== 'visible') return
        void execute({ type: 'event.record', campaignId, event: 'impression', placement: 'catalog' }).then(ok => { if (ok) recorded.current = campaignId })
      }, 1000)
    }, { threshold: [0, 0.5, 1] })
    observer.observe(ref.current)
    return () => { observer.disconnect(); if (timer) clearTimeout(timer) }
  }, [campaignId, execute, studentActions])
  const toggleSaved = async () => {
    if (await execute({ type: 'saved.toggle', id: item.id }) && campaignId && !saved) await execute({ type: 'event.record', campaignId, event: 'save', placement: 'catalog' })
  }
  if (studentActions) return <DiscoveryCard item={item} company={company} promoted={Boolean(campaignId || localBumpId)} promotionLabel={localBumpId ? 'Реклама · піднято' : undefined}
    expired={isExpired} saved={saved} busy={busy} compared={compared} showDeadline={view === 'saved'} elementRef={ref}
    weeklyLessons={profileSeed?.weeklyLessons} onOpen={onOpen} onCompare={onCompare} onSave={() => void toggleSaved()} />
  return <article ref={ref} className={`op-student-card ${campaignId ? 'op-student-card-promoted' : ''} ${isExpired ? 'op-student-card-expired' : ''}`}>
    <div className="op-student-card-top"><div className="op-student-company-row"><CompanyMark company={company} /><div><strong>{company?.name || 'Компанія'}</strong><span>{company?.status === 'approved' && <BadgeCheck size={13} />} {company?.industry || 'Можливості для студентів'}</span></div></div>{studentActions && <button type="button" className={`op-icon-button ${saved ? 'op-student-is-saved' : ''}`} aria-label={saved ? 'Прибрати зі збереженого' : 'Зберегти можливість'} aria-pressed={saved} onClick={() => void toggleSaved()} disabled={busy}><Bookmark size={19} fill={saved ? 'currentColor' : 'none'} /></button>}</div>
    <div className="op-student-card-labels"><span className="op-student-kind">{KIND_LABELS[item.kind]}</span>{campaignId && <span className="op-student-ad-label">Реклама</span>}{isExpired && <span className="op-student-ended-label">Завершено</span>}</div>
    <button type="button" className="op-student-card-title" onClick={onOpen}><h3>{item.title}</h3></button>
    <p className="op-student-card-summary">{item.summary}</p>
    <div className="op-student-meta"><span><MapPin size={15} />{item.city || 'Місто не вказане'}</span><span><Globe2 size={15} />{FORMAT_LABELS[item.format]}</span>{item.experience && <span><GraduationCap size={15} />{item.experience}</span>}</div>
    <div className="op-student-card-bottom"><div><strong>{item.compensation || (item.paid === 'no' ? 'Без оплати' : 'Оплату не вказано')}</strong><small>{item.deadline ? `${isExpired ? 'Завершено' : 'Відгук до'} ${dateLabel(item.deadline)}` : 'Без кінцевої дати'}</small></div><button type="button" className="op-student-card-arrow" aria-label={`Детальніше: ${item.title}`} onClick={onOpen}><ArrowRight size={20} /></button></div>
  </article>
}

export function StudentPanel({ notificationTarget }: { notificationTarget?: { section: string; entityId?: string; token: number } } = {}) {
  const recordPromotion=usePromotionRecorder()
  const context = useOpportunities()
  const { data, busy, execute, toast, view, setView, selectedOpportunityId, setSelectedOpportunityId, setStudentCatalogueFiltered } = context
  const approvedResume = data.resumeReview?.approvedResume ? employerResume(data.resumeReview.approvedResume, true) : null
  const student = data.actor.role === 'student'
  const businessPreview = context.localPreview && location.pathname.includes('.business-preview.local')
  const [promotionVersion, refreshPromotions] = useState(0)
  useEffect(() => { if (!businessPreview) return; const update = () => refreshPromotions(v => v + 1); window.addEventListener(PROMOTION_CHANGED, update); window.addEventListener('storage', update); const timer = setInterval(update, 30000); return () => { window.removeEventListener(PROMOTION_CHANGED, update); window.removeEventListener('storage', update); clearInterval(timer) } }, [businessPreview])
  const businessPromotions = useMemo(() => businessPreview ? readLocalPromotionStore(localStorage).campaigns : [], [businessPreview, promotionVersion])
  const compareKey = 'xelay:student-compare:v1:' + data.actor.id
  const [comparisonIds, setComparisonIds] = useState<string[]>(() => {
    if (!student) return []
    try {
      const ids: unknown = JSON.parse(sessionStorage.getItem(compareKey) || '[]')
      return Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => typeof id === 'string'))] : []
    } catch { return [] }
  })
  const [comparisonOpen, setComparisonOpen] = useState(false)
  const [plusOpen, setPlusOpen] = useState(() => new URLSearchParams(location.search).get('plus') === 'returned')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<OpportunityKind | 'all'>('all')
  const [format, setFormat] = useState('all')
  const [city, setCity] = useState('all')
  const [direction, setDirection] = useState('all')
  const [experience, setExperience] = useState('all')
  const [paid, setPaid] = useState('all')
  const [sort, setSort] = useState('recommended')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [showHidden, setShowHidden] = useState(false)
  const catalogueFiltered = kind !== 'all' || query.trim().length > 0 || [format, city, direction, experience, paid].some(value => value !== 'all') || showHidden
  useEffect(() => {
    setStudentCatalogueFiltered(student && view === 'opportunities' && catalogueFiltered)
    return () => setStudentCatalogueFiltered(false)
  }, [student, view, catalogueFiltered, setStudentCatalogueFiltered])
  const resultsStage = useRef<HTMLDivElement>(null)
  // Search stays immediate. Only deliberate changes to the catalogue controls animate.
  const filterSignature = JSON.stringify([kind, format, city, direction, experience, paid, sort, showHidden])
  const previousFilters = useRef(filterSignature)
  useEffect(() => {
    if (previousFilters.current === filterSignature) return
    previousFilters.current = filterSignature
    if (!student || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const animation = resultsStage.current?.animate?.(
      [{ opacity: 0.78, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }],
      { duration: 220, easing: 'cubic-bezier(.2,.7,.2,1)' },
    )
    return () => animation?.cancel()
  }, [filterSignature, student])
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [detailMode, setDetailMode] = useState<'detail' | 'apply' | 'report'>('detail')
  const [applyMessage, setApplyMessage] = useState('')
  const [applyContact, setApplyContact] = useState('')
  const [applyConsent, setApplyConsent] = useState(false)
  const [applyError, setApplyError] = useState('')
  const [reportReason, setReportReason] = useState('')
  const [applicationId, setApplicationId] = useState<string | null>(null)
  const handledNotification = useRef<number | null>(null)
  useEffect(() => {
    if (!notificationTarget || handledNotification.current === notificationTarget.token) return
    handledNotification.current = notificationTarget.token
    if (data.actor.role === 'student' && ['applications','messages'].includes(notificationTarget.section)) {
      const application = data.applications.find(a => a.id === notificationTarget.entityId && a.studentId === data.actor.id)
      if (application) setApplicationId(application.id)
    }
  }, [notificationTarget, data.actor.id, data.actor.role, data.applications])
  const [applicationFilter, setApplicationFilter] = useState<ApplicationStatus | 'all'>('all')
  const [messageDraft, setMessageDraft] = useState('')
  const [withdrawConfirm, setWithdrawConfirm] = useState(false)
  const [candidate, setCandidate] = useState<CareerResume | null>(null)
  const [preferencesOpen, setPreferencesOpen] = useState(false)
  const [digest, setDigest] = useState(data.preferences.digest)
  const [digestDirections, setDigestDirections] = useState(data.preferences.directions.join(', '))

  useEffect(() => { setDetailMode('detail'); setApplyError(''); setApplyConsent(false); setApplyMessage(''); setApplyContact(approvedResume?.contact || ''); setReportReason('') }, [selectedOpportunityId, approvedResume?.version])
  useEffect(() => { setMessageDraft(''); setWithdrawConfirm(false) }, [applicationId])

  const visibleCompanies = data.companies.filter(company => company.status === 'approved' && (view === 'schools' ? company.kind === 'school' : view === 'companies' ? company.kind !== 'school' : true))
  const companyById = new Map(data.companies.map(company => [company.id, company]))
  const publicItems = data.opportunities.filter(item => (item.status === 'approved' || item.status === 'closed') && companyById.get(item.companyId)?.status === 'approved')
  const activeItems = publicItems.filter(item => item.status === 'approved' && !expired(item) && (view !== 'events' || item.kind === 'event'))
  const promotions = useMemo(() => {
    const map = new Map<string, string>()
    if (businessPreview) return map
    if (data.actor.premium || !data.settings.advertisingEnabled) return map
    for (const campaign of data.campaigns) {
      if (campaign.status !== 'approved' || !campaign.placements.includes('catalog')) continue
      if (!campaign.startsAt || !campaign.endsAt || campaign.startsAt.slice(0, 10) > today() || campaign.endsAt.slice(0, 10) < today()) continue
      // Student snapshots expose only paid, audience-eligible campaigns; billing
      // documents remain private to the company and administrators.
      if (data.actor.role !== 'student' && !data.orders.some(order => order.campaignId === campaign.id && order.status === 'paid' && order.startsAt <= today() && order.endsAt >= today())) continue
      const item = data.opportunities.find(opportunity => opportunity.id === campaign.opportunityId)
      if (item?.status === 'approved' && !expired(item) && companyById.get(item.companyId)?.status === 'approved') map.set(item.id, campaign.id)
    }
    return map
  }, [businessPreview, data.campaigns, data.orders, data.opportunities, data.companies, data.actor.premium, data.settings.advertisingEnabled])
  const hidden = (item: Opportunity) => data.hiddenIds.includes(item.id) || data.preferences.hiddenCompanyIds.includes(item.companyId)
  const comparison = publicItems.filter(item => isWorkOffer(item) && !hidden(item) && comparisonIds.includes(item.id))
  const ranks = new Map(student ? publicItems.map(item => [item.id, interestRank(item, approvedResume, data.preferences.directions)] as const) : [])
  const toggleComparison = (id: string) => {
    const ids = comparison.map(item => item.id)
    const next = ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id]
    setComparisonIds(next)
    try { sessionStorage.setItem(compareKey, JSON.stringify(next)) } catch { /* Selection is still available in this view. */ }
  }
  const baseItems = (view === 'saved' ? publicItems.filter(item => data.savedIds.includes(item.id)) : activeItems).filter(item => (view === 'saved' && showHidden) || !hidden(item))
  const searchText = query.trim().toLocaleLowerCase('uk-UA')
  const serverPromotions=useServerPromotionCampaigns(baseItems.map(i=>i.id),student&&!data.actor.premium&&data.settings.advertisingEnabled)
  const localTargets = (businessPreview || serverPromotions!==null) ? organizationPromotionTargets(data.companies, baseItems) : []
  const bumpCampaigns = (serverPromotions??businessPromotions).filter(c => view !== 'saved' && !data.actor.premium && data.settings.advertisingEnabled && c.ownerId !== data.actor.id && !data.actor.companyIds.includes(c.ownerId) && promotionLastBump(c, Date.now()) !== null && campaignStatus(c, localTargets.find(t => t.id === c.target.id), Date.now()) === 'active')
  const activeBumps = new Map(bumpCampaigns.map(c => [c.target.id, promotionLastBump(c, Date.now())!]))
  const recommendationContext = { resume: approvedResume, directions: data.preferences.directions, weeklyLessons: context.profileSeed?.weeklyLessons, now: Date.now() }
  const filteredItems = baseItems.filter(item =>
    (!searchText || [item.title, item.summary, item.direction, item.city, companyById.get(item.companyId)?.name].join(' ').toLocaleLowerCase('uk-UA').includes(searchText)) &&
    (kind === 'all' || item.kind === kind) && (format === 'all' || item.format === format) &&
    (city === 'all' || item.city === city) && (direction === 'all' || item.direction === direction) &&
    (experience === 'all' || (experience === '__beginner' ? isWorkOffer(item) && /без досвіду|досвід не потрібен/iu.test(item.experience) : item.experience === experience)) && (paid === 'all' || item.paid === paid)
  ).sort((a, b) => {
    if (sort === 'deadline') return (a.deadline || '9999').localeCompare(b.deadline || '9999')
    const promoted = Number(promotions.has(b.id)) - Number(promotions.has(a.id))
    return promoted || (ranks.get(b.id) || 0) - (ranks.get(a.id) || 0) || b.createdAt.localeCompare(a.createdAt)
  })
  const catalogueItems = (businessPreview || context.repository.capabilities?.recruiting) && sort === 'recommended' ? rankBusinessOpportunities(filteredItems, recommendationContext, activeBumps).map(row => row.item) : filteredItems
  const filterCount = [kind, format, city, direction, experience, paid].filter(value => value !== 'all').length
  const selected = publicItems.find(item => item.id === selectedOpportunityId)
  useEffect(() => {
    if (student && selected && selected.status === 'approved' && !expired(selected) && context.repository.recordListingEvent)
      void recordServerListingEvent(context.repository,data.actor.id,selected.id,'open')
  },[student,selected?.id,selected?.status,data.actor.id,context.repository])
  const selectedCompany = selected ? companyById.get(selected.companyId) : undefined
  const openedCompany = visibleCompanies.find(company => company.id === companyId)
  const myApplications = data.applications.filter(application => application.studentId === data.actor.id)
  const openedApplication = myApplications.find(application => application.id === applicationId)
  const existingApplication = selected ? myApplications.find(application => application.opportunityId === selected.id) : undefined
  const candidateAccess = data.candidateAccess === true
  const candidateItems = candidateAccess ? data.candidateResumes.filter(resume => resume.visibility === 'employers' && (!searchText || [resume.headline, resume.education, resume.city, resume.skills.join(' ')].join(' ').toLocaleLowerCase('uk-UA').includes(searchText))) : []
  const latestByCompany = new Map<string, Opportunity>()
  if (student && (view === 'schools' || view === 'companies')) {
    const ordered = activeItems.filter(item => !hidden(item)).sort((a, b) => (ranks.get(b.id) || 0) - (ranks.get(a.id) || 0) || b.createdAt.localeCompare(a.createdAt))
    for (const item of ordered) if (!latestByCompany.has(item.companyId)) latestByCompany.set(item.companyId, item)
  }
  const optionValues = (field: 'city' | 'direction' | 'experience') => [...new Set(activeItems.map(item => item[field]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uk'))

  const openOpportunity = (item: Opportunity) => {
    setCompanyId(null); setSelectedOpportunityId(item.id)
    if (businessPreview && student) recordLocalListingEvent({ targetId: item.id, ownerId: item.companyId, visitorId: data.actor.id, ownerIds: data.actor.companyIds, type: 'open', eligible: item.status === 'approved' && companyById.get(item.companyId)?.status === 'approved' && !expired(item) })
    const localBump = bumpCampaigns.find(c => c.target.id === item.id)
    if (localBump && student) recordPromotion(localStorage, localBump.id, data.actor.id, 'click', localTargets)
    const campaignId = promotions.get(item.id)
    if (campaignId && data.actor.role === 'student') void execute({ type: 'event.record', campaignId, event: 'click', placement: 'catalog' })
  }
  const resetFilters = () => { setQuery(''); setKind('all'); setFormat('all'); setCity('all'); setDirection('all'); setExperience('all'); setPaid('all') }
  const shareOpportunity = async (item: Opportunity) => {
    const path = window.location.pathname.includes('.local') ? window.location.pathname : '/opportunities'
    const url = `${window.location.origin}${path}?opportunity=${encodeURIComponent(item.id)}`
    try {
      if (navigator.share) await navigator.share({ title: item.title, text: `${companyById.get(item.companyId)?.name || 'Xelay'} · ${item.title}`, url })
      else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url); toast('Посилання скопійовано.') }
      else throw new Error('Браузер не дозволив скопіювати посилання. Відкрийте сторінку через захищене з’єднання.')
    } catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) toast(error instanceof Error ? error.message : 'Не вдалося поділитися посиланням.') }
  }
  const hideOpportunity = async (item: Opportunity) => {
    const wasHidden = data.hiddenIds.includes(item.id)
    if (await execute({ type: 'hidden.toggle', id: item.id })) {
      toast(wasHidden ? 'Можливість знову з’являтиметься в каталозі.' : 'Можливість приховано. Повернути її можна в налаштуваннях каталогу.')
      if (!wasHidden) setSelectedOpportunityId(null)
      const campaignId = promotions.get(item.id)
      if (campaignId && !wasHidden) await execute({ type: 'event.record', campaignId, event: 'hide', placement: 'catalog' })
    }
  }
  const submitApplication = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected || busy) return
    if ((selected.kind !== 'course' && selected.kind !== 'event') && !data.resumeReview?.approvedResume?.headline.trim()) { setApplyError('Спочатку збережи в резюме бажану посаду або напрям.'); return }
    if (applyContact.trim().length < 4) { setApplyError('Вкажи контакт для відповіді від компанії.'); return }
    if (!applyConsent) { setApplyError('Підтвердь, що погоджуєшся передати вибрані дані цій компанії.'); return }
    setApplyError('')
    if (await execute({ type: 'application.submit', opportunityId: selected.id, message: applyMessage.trim(), contact: applyContact.trim(), consent: true, resumeVersion: approvedResume?.version })) {
      setSelectedOpportunityId(null); setView('applications'); toast('Відгук надіслано. Перевірити його статус і прочитати відповідь можна в розділі «Мої відгуки».')
    }
  }
  const overview = student && view === 'opportunities'
  const editorial = overview && kind === 'all' && !filterCount && !searchText && sort === 'recommended'
  const workItems = editorial ? catalogueItems.filter(isWorkOffer) : []
  const featureItems = editorial ? catalogueItems.filter(item => !isWorkOffer(item)) : []
  const mixedFeed = editorial ? workItems.flatMap((item,i) => featureItems[i] ? [item,featureItems[i]] : [item]).concat(featureItems.slice(workItems.length)) : []
  const renderCard = (item: Opportunity) => <HighlightedListing key={item.id} campaign={student && !data.actor.premium && data.settings.advertisingEnabled && !selectedOpportunityId && !companyId ? listingHighlight(serverPromotions??businessPromotions,localTargets,item.id) : undefined} targets={localTargets} visitorId={data.actor.id}><OpportunityCard item={item} company={companyById.get(item.companyId)}
    campaignId={!expired(item) ? promotions.get(item.id) : undefined} compared={comparisonIds.includes(item.id)}
    localBumpId={bumpCampaigns.find(c => c.target.id === item.id)?.id} promotionTargets={localTargets} obscured={!!selectedOpportunityId || !!companyId}
    onCompare={() => toggleComparison(item.id)} onOpen={() => openOpportunity(item)} /></HighlightedListing>
  const catalogue = <>
    {serverPromotions!==null && overview && kind==='all' && !data.actor.premium && data.settings.advertisingEnabled && <ServerPromotionShelf showcase targetIds={catalogueItems.map(item=>item.id)} onOpen={id=>{const item=catalogueItems.find(item=>item.id===id);if(item)openOpportunity(item)}} />}
    {(businessPreview || serverPromotions!==null) && student && !data.actor.premium && data.settings.advertisingEnabled && view !== 'saved' && (kind !== 'all' || view === 'events') && <BusinessPromotionShelf targets={organizationPromotionTargets(data.companies, catalogueItems).map(target=>({ ...target, recommendationWeight: Math.max(1, Math.min(3, 1 + Math.floor(businessRecommendation(catalogueItems.find(item=>item.id===target.id)!, recommendationContext).score / 20))) }))} visitorId={data.actor.id} category={view === 'events' ? 'event' : kind} onOpen={id => { const item = catalogueItems.find(o => o.id === id); if (item) openOpportunity(item) }} />}
    {overview && <><DiscoveryCategories selected={kind} items={activeItems.filter(item => !hidden(item))}
      onSelect={value => { setKind(kind === value ? 'all' : value); setExperience('all'); setFormat('all') }} />
      <div className="od-feed-track" data-kind={kind} aria-hidden="true">
        {kind !== 'all' && <span key={kind} className="od-feed-trace" />}
      </div>
      <div className="od-feed-heading"><h2>{kind === 'all' ? 'Добірка для тебе' : kind === 'job' ? 'Вакансії' : kind === 'internship' ? 'Стажування' : kind === 'course' ? 'Курси' : 'Події'}</h2>
        {kind !== 'all' && <button type="button" className="od-all" onClick={resetFilters}>Уся добірка <ArrowRight size={15} /></button>}
      </div></>}
    {(view !== 'opportunities' || data.actor.role !== 'student') && <section className="op-student-hero"><div><span className="op-eyebrow">Можливості</span><h2>{view === 'saved' ? 'Збережене' : view === 'events' ? 'Події та зустрічі' : 'Каталог пропозицій'}</h2><p>{view === 'saved' ? 'Тут також залишаються пропозиції, за якими набір уже завершився.' : 'Шукай за назвою, напрямом або містом.'}</p></div><div className="op-student-hero-action"><Sparkles size={25} /><strong>{activeItems.length}</strong><span>актуальних пропозицій</span></div></section>}
    <div className="op-student-search-row"><div className="op-student-search"><Search size={19} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder={view === 'events' ? 'Назва події, тема або місто' : 'Посада, компанія або напрям'} aria-label="Знайти можливість" />{query && <button type="button" aria-label="Очистити пошук" onClick={() => setQuery('')}><X size={17} /></button>}</div><button type="button" className={`op-button op-button-secondary ${filtersOpen ? 'op-student-filter-active' : ''}`} onClick={() => setFiltersOpen(!filtersOpen)} aria-expanded={filtersOpen} aria-controls="career-catalogue-filters"><SlidersHorizontal size={17} />Фільтри{filterCount > 0 && <span className="op-student-filter-count">{filterCount}</span>}</button></div>
    {!overview && view !== 'events' && <div className="op-student-kind-tabs" role="group" aria-label="Тип можливості"><button type="button" className={kind === 'all' ? 'is-active' : ''} aria-pressed={kind === 'all'} onClick={() => setKind('all')}>Усе</button>{KIND_KEYS.map(value => <button key={value} type="button" className={kind === value ? 'is-active' : ''} aria-pressed={kind === value} onClick={() => setKind(value)}>{KIND_LABELS[value]}</button>)}</div>}
    {filtersOpen && <section id="career-catalogue-filters" className="op-student-filters"><Field label="Формат"><select value={format} onChange={event => setFormat(event.target.value)}><option value="all">Будь-який</option>{Object.entries(FORMAT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field><Field label="Місто"><select value={city} onChange={event => setCity(event.target.value)}><option value="all">Усі міста</option>{optionValues('city').map(value => <option key={value}>{value}</option>)}</select></Field><Field label="Напрям"><select value={direction} onChange={event => setDirection(event.target.value)}><option value="all">Усі напрями</option>{optionValues('direction').map(value => <option key={value}>{value}</option>)}</select></Field><Field label="Досвід"><select value={experience} onChange={event => setExperience(event.target.value)}><option value="all">Будь-який</option>{experience === '__beginner' && <option value="__beginner">Без досвіду</option>}{optionValues('experience').map(value => <option key={value}>{value}</option>)}</select></Field><Field label="Оплата"><select value={paid} onChange={event => setPaid(event.target.value)}><option value="all">Усі пропозиції</option><option value="yes">Оплачувані</option><option value="no">Без оплати</option><option value="unspecified">Оплату не вказано</option></select></Field><button type="button" className="op-student-text-button" onClick={resetFilters}>Скинути фільтри</button>{data.actor.role === 'student' && <button type="button" className="op-student-text-button" aria-label="Налаштування сповіщень і прихованих компаній" onClick={() => { setDigest(data.preferences.digest); setDigestDirections(data.preferences.directions.join(', ')); setPreferencesOpen(true) }}><Bell size={16} />Сповіщення й приховані компанії</button>}</section>}
    {overview && ['all','job','internship'].includes(kind) && <div className="od-quickfilters"><label><Globe2 size={15}/><span>Формат роботи</span><select aria-label="Швидкий фільтр формату роботи" value={format} onChange={e => setFormat(e.target.value)}><option value="all">Усі</option>{Object.entries(FORMAT_LABELS).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label><button type="button" aria-pressed={experience === '__beginner'} onClick={() => setExperience(experience === '__beginner' ? 'all' : '__beginner')}>{experience === '__beginner' ? <Check size={15}/> : <GraduationCap size={15}/>}Без досвіду</button></div>}
    {student && <div className="op-plus-entry"><button className="op-button op-button-secondary" type="button" onClick={() => setPlusOpen(true)}><Sparkles size={16} />Можливості+</button>{context.profileSeed?.timetableNote && <p className="op-student-muted">{context.profileSeed.timetableNote}</p>}</div>}
    {student && comparison.length > 0 && <div className="od-compare-bar"><span>{comparison.length === 1 ? 'Обери ще одну пропозицію для порівняння' : 'Обрано для порівняння: ' + comparison.length}</span><CompareButton count={comparison.length} onClick={() => setComparisonOpen(true)} /></div>}
    {businessPreview && overview && <details className="xb-recommendation-note"><summary>Як формується добірка</summary><p>Враховуємо обрані інтереси, навички з резюме, формат, місто та відомий розклад пар. Нові пропозиції теж отримують місце. Реклама позначена окремо, дотримується твоїх фільтрів і не повертає приховані оголошення.</p></details>}
    <div className="op-student-result-row"><p><strong>{catalogueItems.length}</strong> {view === 'saved' ? 'у збереженому' : 'за цими фільтрами'}{filterCount > 0 && <button type="button" onClick={resetFilters}>Скинути</button>}</p><label>Порядок<select value={sort} onChange={event => setSort(event.target.value)}><option value="recommended">Рекомендовані</option><option value="deadline">За терміном подачі</option></select></label></div>
    {view === 'saved' && <label className="op-student-check op-student-hidden-switch"><input type="checkbox" checked={showHidden} onChange={event => setShowHidden(event.target.checked)} /><span>Показувати також приховані збережені пропозиції</span></label>}
    {catalogueItems.length ? (editorial && workItems.length > 0 && featureItems.length > 0 ? <div ref={resultsStage} className="od-spread">{mixedFeed.map(renderCard)}</div> : <div ref={resultsStage} className={student ? 'od-results' : 'op-student-card-grid'}>{catalogueItems.map(renderCard)}</div>) : <EmptyState title={view === 'saved' && !data.savedIds.length ? 'Збережених пропозицій ще немає' : 'Поки немає відповідних пропозицій'} description={view === 'saved' && !data.savedIds.length ? 'Натисни закладку біля пропозиції, щоб повернутися до неї пізніше.' : 'Зміни пошуковий запит або прибери фільтри.'} action={<button type="button" className="op-button op-button-secondary" onClick={() => { resetFilters(); if (view === 'saved') setView('opportunities') }}>{view === 'saved' ? 'Переглянути можливості' : 'Скинути фільтри'}<ArrowRight size={17} /></button>} />}
    {view !== 'saved' && data.actor.role === 'student' && <aside className="op-student-resume-nudge"><FileText size={25} /><div><h3>{data.resume ? 'Твоє резюме' : 'Резюме для відгуків'}</h3><p>{data.resume ? 'Онови навички й обери, хто може бачити твій профіль.' : 'Додай освіту, навички та навчальні проєкти. Досвід роботи необов’язковий.'}</p></div><button type="button" className="op-button op-button-secondary" onClick={() => setView('resume')}>{data.resume ? 'Моє резюме' : 'Створити резюме'}<ArrowRight size={17} /></button></aside>}
  </>

  const companyCatalogue = <>
    <div className="op-student-page-title"><span className="op-eyebrow">ОРГАНІЗАЦІЇ</span><h2>{view === 'schools' ? 'Школи та освітні програми' : 'Компанії'}</h2><p>{view === 'schools' ? 'У профілі школи можна переглянути її курси та програми.' : 'У профілі компанії можна переглянути її вакансії та стажування.'}</p></div>
    <label className="op-student-search"><Search size={19} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Назва, сфера або місто" aria-label="Пошук компаній" /></label>
    <div className="op-student-company-grid">{visibleCompanies.filter(company => !searchText || [company.name, company.industry, company.city].join(' ').toLocaleLowerCase('uk-UA').includes(searchText)).map(company => { const latest = latestByCompany.get(company.id); return <article className="op-student-company-card" key={company.id}><CompanyMark company={company} size={56} /><div className="op-student-company-badges"><span><BadgeCheck size={14} />Перевірено</span>{company.partner && <span><Heart size={14} />Партнер Xelay</span>}</div><h3>{company.name}</h3><p>{company.tagline || company.industry}</p>{latest && <button type="button" className="od-org-opening" onClick={() => openOpportunity(latest)}><span>Відкритий набір</span>{latest.title}<ArrowRight size={14}/></button>}<div className="op-student-meta"><span><MapPin size={15} />{company.city || 'Місто не вказане'}</span></div><button type="button" className="op-student-company-link" onClick={() => { setSelectedOpportunityId(null); setCompanyId(company.id) }}>{activeItems.filter(item => item.companyId === company.id).length} актуальних пропозицій<ArrowRight size={18} /></button></article> })}</div>
    {!visibleCompanies.some(company => !searchText || [company.name, company.industry, company.city].join(' ').toLocaleLowerCase('uk-UA').includes(searchText)) && <EmptyState title={searchText ? 'Нічого не знайдено' : view === 'schools' ? 'Шкіл у каталозі ще немає' : 'Компаній у каталозі ще немає'} description={searchText ? 'Спробуй іншу назву або місто.' : 'Організації з’являються тут після перевірки.'} />}
  </>

  const applicationInbox = <>
    <div className="op-student-page-title"><span className="op-eyebrow">Заявки</span><h2>Мої відгуки</h2><p>Відкрий відгук, щоб перевірити його статус або написати організації. Листування безкоштовне.</p></div>
    <div className="op-student-kind-tabs" role="group" aria-label="Стан відгуку"><button type="button" className={applicationFilter === 'all' ? 'is-active' : ''} aria-pressed={applicationFilter === 'all'} onClick={() => setApplicationFilter('all')}>Усі · {myApplications.length}</button>{(Object.keys(APPLICATION_LABELS) as ApplicationStatus[]).map(status => <button key={status} type="button" className={applicationFilter === status ? 'is-active' : ''} aria-pressed={applicationFilter === status} onClick={() => setApplicationFilter(status)}>{APPLICATION_LABELS[status]}</button>)}</div>
    <div className="op-student-application-list">{myApplications.filter(application => applicationFilter === 'all' || application.status === applicationFilter).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(application => { const item = data.opportunities.find(opportunity => opportunity.id === application.opportunityId), company = companyById.get(application.companyId); return <button type="button" key={application.id} className="op-student-application-card" onClick={() => setApplicationId(application.id)}><CompanyMark company={company} /><div><span>{company?.name || 'Компанія'}</span><h3>{item?.title || 'Пропозиція недоступна'}</h3><p>{application.messages.length ? `${application.messages.length} повідомлень · оновлено ${dateLabel(application.updatedAt)}` : `Надіслано ${dateLabel(application.createdAt)}`}</p></div><StatusPill status={application.status} /><ChevronDown size={19} /></button> })}</div>
    {!myApplications.some(application => applicationFilter === 'all' || application.status === applicationFilter) && <EmptyState title={myApplications.length ? 'Відгуків із цим статусом ще немає' : 'Відгуків ще немає'} description={myApplications.length ? 'Перейди до вкладки «Усі», щоб переглянути решту відгуків.' : 'Коли надішлеш відгук, тут з’являться його статус і листування з організацією.'} action={<button className="op-button" type="button" onClick={() => setView('opportunities')}>Знайти можливість<ArrowRight size={17} /></button>} />}
  </>

  return <div className="op-student-panel">
    {plusOpen && student && <CareerModal portal wide title="Можливості+" onClose={() => setPlusOpen(false)}><OpportunitiesPlus items={comparison} weeklyLessons={context.profileSeed?.weeklyLessons} preview={context.localPreview} /></CareerModal>}
    {comparisonOpen && student && comparison.length >= 2 && <DiscoveryComparison items={comparison} companies={companyById} preview={context.localPreview} weeklyLessons={context.profileSeed?.weeklyLessons} onClose={() => setComparisonOpen(false)} />}
    {(view === 'opportunities' || view === 'saved' || view === 'events') && catalogue}
    {(view === 'companies' || view === 'schools') && companyCatalogue}

    {view === 'applications' && <>{applicationInbox}{student && context.repository.capabilities?.recruiting && <CandidateInvitations selectedId={notificationTarget?.section === 'recruiting' ? notificationTarget.entityId : undefined} />}</>}
    {view === 'candidates' && (candidateAccess ? <><div className="op-student-page-title"><span className="op-eyebrow">Добровільні кар’єрні профілі</span><h2>Відкриті до пропозицій</h2><p>Тут лише ті студенти, які самі відкрили резюме роботодавцям. Контакти та PDF доступні після окремого відгуку.</p></div><label className="op-student-search"><Search size={19} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Напрям, навичка або місто" aria-label="Пошук кандидатів" /></label>{candidateItems.length ? <div className="op-student-card-grid">{candidateItems.map(resume => <article key={resume.id} className="op-student-card op-student-candidate"><div className="op-student-candidate-avatar">{resume.fullName.split(' ').filter(Boolean).map(part => part[0]).slice(0, 2).join('')}</div><span className="op-student-kind">Відкритий до пропозицій</span><h3>{resume.fullName}</h3><strong>{resume.headline}</strong><p>{resume.education}</p><div className="op-student-tags">{resume.skills.slice(0, 5).map(skill => <span key={skill}>{skill}</span>)}</div><button type="button" className="op-button op-button-secondary" onClick={() => setCandidate(resume)}>Переглянути резюме<ArrowRight size={17} /></button></article>)}</div> : <EmptyState title="Каталог кандидатів поступово наповнюється" description="Студент сам вирішує, чи відкривати кар’єрний профіль перевіреним компаніям." />}</> : <EmptyState title="Пошук кандидатів за підпискою" description="Каталог містить добровільно відкриті кар’єрні профілі. Потрібні перевірена компанія та активна оплачена підписка з доступом до кандидатів." action={<button className="op-button" type="button" onClick={() => setView('company')}>Кабінет компанії<ArrowRight size={17} /></button>} />)}

    {selectedOpportunityId && !selected && <CareerModal portal title="Можливість поки недоступна" onClose={() => setSelectedOpportunityId(null)}><EmptyState title="Це оголошення не опубліковане" description="Можливо, компанія редагує матеріал або він більше недоступний. Перегляньте актуальні пропозиції в каталозі." /></CareerModal>}
    {selected && <CareerModal portal title={detailMode === 'apply' ? 'Відгук на можливість' : detailMode === 'report' ? 'Повідомити про проблему' : selected.title} description={detailMode === 'apply' ? `${selectedCompany?.name || 'Компанія'} · ${selected.title}` : detailMode === 'report' ? 'Команда Xelay перевірить ваш сигнал.' : `${KIND_LABELS[selected.kind]} · ${selectedCompany?.name || 'Компанія'}`} onClose={() => setSelectedOpportunityId(null)} wide>
      {detailMode === 'detail' && <div className="op-student-detail">{selected.cover && <OpportunityCover cover={selected.cover} title={selected.title} />}<button type="button" className="op-student-detail-company" onClick={() => { setCompanyId(selected.companyId); setSelectedOpportunityId(null) }}><CompanyMark company={selectedCompany} /><span><strong>{selectedCompany?.name}</strong><small><BadgeCheck size={14} />Організацію перевірено</small></span><ArrowRight size={18} /></button><div className="op-student-detail-facts"><span><MapPin size={17} />{selected.city || 'Місто не вказане'}</span><span><Globe2 size={17} />{FORMAT_LABELS[selected.format]}</span><span><Clock3 size={17} />{selected.employment || 'Зайнятість не вказана'}</span><span><GraduationCap size={17} />{selected.experience || 'Досвід не вказано'}</span></div><div className="op-student-detail-compensation"><strong>{selected.compensation || (selected.paid === 'no' ? 'Без оплати' : 'Оплату не вказано')}</strong>{selected.kind === 'internship' && <span>{selected.paid === 'yes' ? 'Оплачуване стажування' : selected.paid === 'no' ? 'Неоплачуване стажування' : 'Компанія не вказала, чи оплачується стажування'}</span>}</div>{businessPreview && student && <details className="xb-recommendation-note"><summary>Чому ця пропозиція у добірці</summary><ul>{businessRecommendation(selected, recommendationContext).reasons.map(reason=><li key={reason}>{reason}</li>)}</ul><p>Це пояснення добірки, а не оцінка твоїх шансів на прийняття.</p></details>}<ReadSection title="Про можливість">{selected.description || selected.summary}</ReadSection><ReadSection title="Що знадобиться">{selected.requirements}</ReadSection><ReadSection title={(selected.kind === 'course') ? 'Результат навчання' : 'Що пропонує компанія'}>{selected.benefits}</ReadSection>{selected.kind === 'course' && <><ReadSection title="Програма навчання">{selected.syllabus}</ReadSection><ReadSection title="Викладачі">{selected.instructors}</ReadSection><ReadSection title="Розклад і записи">{selected.schedule}</ReadSection></>}{selected.startsAt && <ReadSection title="Початок">{dateLabel(selected.startsAt)}</ReadSection>}{selected.files.length > 0 && <ReadSection title="Матеріали"><div className="op-student-files">{selected.files.map(file => <CareerFileButton key={file.id} file={file} />)}</div></ReadSection>}
        <div className="op-student-detail-actions"><div>{data.actor.role !== 'student' ? <p className="op-student-muted">Відгуки надсилають студенти зі свого акаунта.</p> : expired(selected) ? <p className="op-student-ended-note"><Clock3 size={18} />Термін подачі завершено. Нові відгуки недоступні.</p> : existingApplication ? <button type="button" className="op-button" onClick={() => { setSelectedOpportunityId(null); setView('applications'); setApplicationId(existingApplication.id) }}><CheckCheck size={18} />{existingApplication.status === 'withdrawn' ? 'Переглянути відкликаний відгук' : 'Відгук уже надіслано'}</button> : selected.applicationMode === 'external' ? safeLink(selected.externalUrl) ? <a className="op-button" href={safeLink(selected.externalUrl)} target="_blank" rel="noopener noreferrer">Подати заявку на сайті компанії<ExternalLink size={17} /></a> : <p className="op-form-error">Компанія поки не додала коректне посилання для відгуку.</p> : <button type="button" className="op-button" onClick={() => setDetailMode('apply')}>Відгукнутися безкоштовно<ArrowRight size={18} /></button>}<small>{selected.applicationMode === 'external' ? 'Заявка відкриється на сайті компанії. Її статус у Xelay не відображатиметься.' : selected.deadline ? `Відгук до ${dateLabel(selected.deadline)}` : 'Відгуки без кінцевої дати'}</small></div>{data.actor.role === 'student' && <button type="button" className="op-button op-button-secondary" disabled={busy} onClick={() => void execute({ type: 'saved.toggle', id: selected.id })}><Bookmark size={17} fill={data.savedIds.includes(selected.id) ? 'currentColor' : 'none'} />{data.savedIds.includes(selected.id) ? 'Збережено' : 'Зберегти'}</button>}</div>
        <div className="op-student-detail-secondary"><button type="button" onClick={() => void shareOpportunity(selected)}><Copy size={15} />Поділитися</button>{data.actor.role === 'student' && <><button type="button" disabled={busy} onClick={() => void hideOpportunity(selected)}>{data.hiddenIds.includes(selected.id) ? <Eye size={15} /> : <EyeOff size={15} />}{data.hiddenIds.includes(selected.id) ? 'Показувати знову' : 'Приховати'}</button><button type="button" onClick={() => setDetailMode('report')}><Flag size={15} />Поскаржитися</button></>}</div>
      </div>}
      {detailMode === 'apply' && <form className="op-student-apply-form" onSubmit={event => void submitApplication(event)}><div className="op-student-recipient"><ShieldCheck size={22} /><div><strong>Одержувач: {selectedCompany?.name}</strong><p>{(selected.kind === 'course' || selected.kind === 'event') ? 'Передаємо лише ваше ім’я, вибраний контакт і повідомлення. Повне резюме для цієї заявки не передається.' : 'Передаємо лише наведені нижче дані. Резюме зберігається у версії на момент відгуку.'}</p></div></div>{(selected.kind === 'course' || selected.kind === 'event') ? <p className="op-student-muted">Ім’я у заявці: {approvedResume?.fullName || data.actor.name}</p> : approvedResume?.headline.trim() ? <details className="op-student-snapshot-details" open><summary><FileText size={18} />Резюме, яке отримає компанія<ChevronDown size={17} /></summary><ResumeSnapshot resume={{ ...approvedResume, contact: applyContact }} /></details> : <div className="op-student-apply-no-resume"><FileText size={27} /><h3>Спочатку додай резюме</h3><p>Вкажи бажаний напрям, освіту та навички. Досвід роботи необов’язковий.</p><button type="button" className="op-button op-button-secondary" onClick={() => { setSelectedOpportunityId(null); setView('resume') }}>Створити резюме<ArrowRight size={17} /></button></div>}<Field label="Контакт для відповіді *" hint="Саме цей контакт побачить організація"><input required maxLength={240} value={applyContact} onChange={event => { setApplyContact(event.target.value); setApplyError('') }} placeholder="Email, телефон або Telegram" /></Field><Field label="Коротке повідомлення" hint="Необов’язково. Що зацікавило вас у цій пропозиції?"><textarea rows={3} maxLength={3000} value={applyMessage} onChange={event => setApplyMessage(event.target.value)} /></Field><label className="op-student-check op-student-apply-consent"><input type="checkbox" checked={applyConsent} onChange={event => { setApplyConsent(event.target.checked); setApplyError('') }} /><span>Погоджуюся передати організації <strong>{selectedCompany?.name}</strong> {(selected.kind === 'course' || selected.kind === 'event') ? 'моє ім’я, вибраний контакт і повідомлення для розгляду цієї заявки.' : 'показане резюме, прикріплений PDF, вибраний контакт та повідомлення для розгляду цього відгуку.'}</span></label>{applyError && <p className="op-form-error" role="alert">{applyError}</p>}<div className="op-modal-actions"><button type="button" className="op-button op-button-secondary" onClick={() => setDetailMode('detail')}>Назад</button><button type="submit" className="op-button" disabled={busy || (selected.kind !== 'course' && selected.kind !== 'event') && !approvedResume?.headline.trim() || expired(selected)}>{busy ? 'Надсилаємо…' : 'Надіслати відгук'}<Send size={17} /></button></div></form>}
      {detailMode === 'report' && <form className="op-student-report-form" onSubmit={event => { event.preventDefault(); if (reportReason.trim().length < 10) { toast('Опишіть проблему хоча б у 10 символах.'); return } void execute({ type: 'report.submit', opportunityId: selected.id, reason: reportReason.trim() }).then(ok => { if (ok) { toast('Скаргу передано команді Xelay.'); setDetailMode('detail') } }) }}><Field label="Що викликає сумнів?" hint="Наприклад: неправдиві умови, підозріле посилання або вимога переказати гроші"><textarea required minLength={10} maxLength={2000} rows={5} value={reportReason} onChange={event => setReportReason(event.target.value)} /></Field><p className="op-student-muted">Компанія не отримує текст скарги та ваш контакт через цю форму.</p><div className="op-modal-actions"><button type="button" className="op-button op-button-secondary" onClick={() => setDetailMode('detail')}>Назад</button><button className="op-button" type="submit" disabled={busy || reportReason.trim().length < 10}>Надіслати скаргу<Flag size={16} /></button></div></form>}
    </CareerModal>}

    {openedCompany && <CareerModal portal title={openedCompany.name} description={openedCompany.tagline || openedCompany.industry} onClose={() => setCompanyId(null)} wide><div className="op-student-detail"><div className="op-student-company-profile-head"><CompanyMark company={openedCompany} size={68} /><div><span><BadgeCheck size={15} />Організацію перевірено</span>{openedCompany.partner && <span><Heart size={15} />Партнер Xelay</span>}</div></div><ReadSection title={openedCompany.kind === 'school' ? 'Про школу' : 'Про компанію'}>{openedCompany.description}</ReadSection><div className="op-student-meta"><span><MapPin size={17} />{openedCompany.city || 'Місто не вказане'}</span>{safeLink(openedCompany.website) && <a href={safeLink(openedCompany.website)} target="_blank" rel="noopener noreferrer">Сайт компанії<ExternalLink size={15} /></a>}</div><h3 className="op-student-subheading">Актуальні можливості</h3>{activeItems.filter(item => item.companyId === openedCompany.id).length ? <div className="op-student-company-opportunities">{activeItems.filter(item => item.companyId === openedCompany.id).map(item => <button type="button" key={item.id} onClick={() => openOpportunity(item)}><div><span>{KIND_LABELS[item.kind]}</span><strong>{item.title}</strong><small>{FORMAT_LABELS[item.format]} · {item.compensation || 'Оплату не вказано'}</small></div><ArrowRight size={19} /></button>)}</div> : <p className="op-student-muted">Компанія поки не опублікувала актуальних пропозицій.</p>}<button className="op-student-text-button" type="button" disabled={busy} onClick={() => { const isHidden = data.preferences.hiddenCompanyIds.includes(openedCompany.id); void execute({ type: 'preferences.save', preferences: { ...data.preferences, hiddenCompanyIds: isHidden ? data.preferences.hiddenCompanyIds.filter(id => id !== openedCompany.id) : [...data.preferences.hiddenCompanyIds, openedCompany.id] } }).then(ok => { if (ok) toast(isHidden ? 'Пропозиції компанії знову показуватимуться.' : 'Пропозиції компанії приховано з вашого каталогу.') }) }}><EyeOff size={16} />{data.preferences.hiddenCompanyIds.includes(openedCompany.id) ? 'Знову показувати пропозиції компанії' : 'Не показувати пропозиції цієї компанії'}</button></div></CareerModal>}

    {openedApplication && <CareerModal portal title={data.opportunities.find(item => item.id === openedApplication.opportunityId)?.title || 'Ваш відгук'} description={companyById.get(openedApplication.companyId)?.name || 'Компанія'} onClose={() => setApplicationId(null)} wide><ApplicationConversation application={openedApplication} draft={messageDraft} setDraft={setMessageDraft} withdrawConfirm={withdrawConfirm} setWithdrawConfirm={setWithdrawConfirm} /></CareerModal>}
    {candidate && candidateAccess && <CareerModal portal title="Профіль кандидата" description="Студент сам відкрив цей опис перевіреним роботодавцям." onClose={() => setCandidate(null)} wide><div className="op-student-detail"><ResumeSnapshot resume={candidate} showContact={false} /><div className="op-student-recipient"><ShieldCheck size={21} /><p>Контакт і PDF не розкриваються в каталозі. Опублікуйте відповідну можливість — кандидат зможе відгукнутися та сам передати їх.</p></div><button type="button" className="op-button op-button-secondary" onClick={() => { setCandidate(null); setView('company') }}>Мої можливості<ArrowRight size={17} /></button></div></CareerModal>}
    {preferencesOpen && <CareerModal portal title="Мої налаштування можливостей" description="Обирайте, що хочете бачити та отримувати." onClose={() => setPreferencesOpen(false)}><form className="op-student-preferences" onSubmit={event => { event.preventDefault(); void execute({ type: 'preferences.save', preferences: { ...data.preferences, digest, directions: [...new Set(digestDirections.split(',').map(value => value.trim()).filter(Boolean))] } }).then(ok => { if (ok) { setPreferencesOpen(false); toast('Налаштування збережено.') } }) }}><label className="op-student-check"><input type="checkbox" checked={digest} onChange={event => setDigest(event.target.checked)} /><span><strong>Щотижнева добірка можливостей</strong><small>Відповіді на заявки приходять окремо. У локальній версії розсилка вимкнена.</small></span></label><Field label="Цікаві напрями" hint="Через кому; залиште порожнім, щоб бачити всі напрями"><input maxLength={1000} value={digestDirections} onChange={event => setDigestDirections(event.target.value)} placeholder="Маркетинг, фінанси, аналітика" /></Field>{data.preferences.hiddenCompanyIds.length > 0 && <ReadSection title="Приховані компанії"><div className="op-student-hidden-companies">{data.preferences.hiddenCompanyIds.map(id => <div key={id}><span>{companyById.get(id)?.name || 'Компанія'}</span><button type="button" className="op-student-text-button" disabled={busy} onClick={() => void execute({ type: 'preferences.save', preferences: { ...data.preferences, hiddenCompanyIds: data.preferences.hiddenCompanyIds.filter(value => value !== id) } })}>Показувати знову</button></div>)}</div></ReadSection>}{data.hiddenIds.length > 0 && <ReadSection title="Приховані пропозиції"><div className="op-student-hidden-companies">{data.hiddenIds.map(id => <div key={id}><span>{publicItems.find(item => item.id === id)?.title || 'Пропозиція недоступна'}</span><button type="button" className="op-student-text-button" disabled={busy} onClick={() => void execute({ type: 'hidden.toggle', id })}>Показувати знову</button></div>)}</div></ReadSection>}<div className="op-modal-actions"><button className="op-button" type="submit" disabled={busy}>Зберегти<Check size={17} /></button></div></form></CareerModal>}
  </div>
}

function ApplicationConversation({ application, draft, setDraft, withdrawConfirm, setWithdrawConfirm }: { application: CareerApplication; draft: string; setDraft: (value: string) => void; withdrawConfirm: boolean; setWithdrawConfirm: (value: boolean) => void }) {
  const { data, busy, execute, toast } = useOpportunities()
  const { setConversation } = useOpportunities()
  useEffect(() => { setConversation(application.id); return () => setConversation(null) }, [application.id, setConversation])
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, [application.messages.length])
  const closed = application.status === 'withdrawn' || application.status === 'completed'
  return <div className="op-student-conversation"><div className="op-student-application-status"><StatusPill status={application.status} /><span>Відгук від {dateLabel(application.createdAt)}</span></div><details className="op-student-snapshot-details"><summary><FileText size={18} />Надіслані дані<ChevronDown size={17} /></summary><>{application.resumeShared === false ? <p>{application.studentName} · {application.contact}</p> : <ResumeSnapshot resume={{ ...application.resumeSnapshot, contact: application.contact }} />}</>{application.message && <ReadSection title="Супровідне повідомлення">{application.message}</ReadSection>}<p className="op-student-muted">Компанія бачить версію резюме на момент відгуку.</p></details><section className="op-student-messages" aria-label="Листування щодо відгуку"><div className="op-student-conversation-note"><MessageCircle size={17} />Пропозиція: {data.opportunities.find(item => item.id === application.opportunityId)?.title || application.opportunityTitle || 'Архівна публікація'}</div>{application.messages.length ? application.messages.map(message => <article key={message.id} className={`op-student-message ${message.authorId === data.actor.id ? 'op-student-message-own' : ''}`}><span>{message.authorName}</span><p>{message.body}</p><time dateTime={message.createdAt}>{new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Kyiv' }).format(new Date(message.createdAt))}</time></article>) : <p className="op-student-messages-empty">Повідомлень у цій розмові ще немає.</p>}<div ref={endRef} /></section>{closed ? <p className="op-student-ended-note"><ShieldCheck size={17} />{application.status === 'withdrawn' ? 'Відгук відкликано. Нові повідомлення недоступні.' : 'Листування завершено.'}</p> : <form className="op-student-message-composer" onSubmit={event => { event.preventDefault(); if (!draft.trim()) return; void execute({ type: 'application.message', id: application.id, body: draft.trim() }).then(ok => { if (ok) setDraft('') }) }}><label className="op-sr-only" htmlFor={`career-message-${application.id}`}>Повідомлення компанії</label><textarea id={`career-message-${application.id}`} rows={2} maxLength={3000} value={draft} onChange={event => setDraft(event.target.value)} placeholder="Напишіть компанії…" /><button type="submit" className="op-button" aria-label="Надіслати повідомлення" disabled={busy || !draft.trim()}><Send size={18} /></button></form>}{!closed && <div className="op-student-withdraw">{withdrawConfirm ? <><p>Відкликати цей відгук? Компанія побачить його новий статус. Уже завантажені нею файли технічно відкликати неможливо.</p><div><button type="button" className="op-button op-button-secondary" onClick={() => setWithdrawConfirm(false)} disabled={busy}>Залишити відгук</button><button type="button" className="op-button op-button-danger" disabled={busy} onClick={() => void execute({ type: 'application.status', id: application.id, status: 'withdrawn' }).then(ok => { if (ok) { setWithdrawConfirm(false); toast('Відгук відкликано.') } })}>Відкликати</button></div></> : <button type="button" className="op-student-text-button" onClick={() => setWithdrawConfirm(true)}>Відкликати відгук</button>}</div>}</div>
}
