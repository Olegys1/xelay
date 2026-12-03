import { useCallback, useEffect, useState } from 'react'
import { Bell } from 'lucide-react'
import type { OpportunitiesRepository } from '../../lib/opportunities/types'
import { createLocalTutoringRepository } from '../../lib/business/tutoringRepository'
import { isTutorSlotAvailable } from '../../lib/business/tutoring'
import { createLocalOrganizerRepository } from '../../lib/business/organizerRepository'
import { ORGANIZER_DEMO_OWNER } from '../../lib/business/organizers'
import { createLocalPackageRepository, type PackageStore } from '../../lib/business/customOffers'
import { readLocalPromotionStore, type PromotionTarget } from '../../lib/business/promotions'
import type { BusinessNotificationAudience, BusinessNotificationSources, BusinessNotificationTarget } from '../../lib/business/notifications'
import { BusinessNotificationCenter } from './BusinessNotificationCenter'
import { organizationPromotionTargets } from './BusinessPromotions'

export type BusinessPreviewNotificationRole = BusinessNotificationAudience['role']

/** Fixture identities only. This adapter must never authorize a production user. */
export function LocalBusinessNotifications({ role, repository, onOpen }: {
  role: BusinessPreviewNotificationRole; repository: OpportunitiesRepository; onOpen: (target: BusinessNotificationTarget) => void
}) {
  const [audience, setAudience] = useState<BusinessNotificationAudience | null>(null)
  const [error, setError] = useState(''), [retry, setRetry] = useState(0)
  const loadBundle = useCallback(async () => {
    const academic = ['company', 'school', 'student', 'admin'].includes(role)
    const opportunities = academic ? await repository.load() : undefined
    const tutoring = ['student', 'tutor', 'admin'].includes(role) ? createLocalTutoringRepository().load() : undefined
    const organizers = ['student', 'organizer', 'admin'].includes(role) ? createLocalOrganizerRepository({
      id: role === 'organizer' ? ORGANIZER_DEMO_OWNER : role === 'admin' ? 'admin-preview' : 'student-demo',
      role: role === 'organizer' ? 'organizer' : role === 'admin' ? 'admin' : 'student', name: 'Локальний перегляд',
    }).load() : undefined
    const ownCompanies = opportunities?.companies.filter(c => opportunities.actor.companyIds.includes(c.id)) || []
    const ownOrganizers = organizers?.profiles.filter(p => p.ownerId === ORGANIZER_DEMO_OWNER) || []
    const billingOwnerIds = role === 'tutor' ? ['business-tutor', 'tutor-demo']
      : role === 'organizer' ? [...ownOrganizers.map(p => p.id), ORGANIZER_DEMO_OWNER]
      : role === 'company' || role === 'school' ? ownCompanies.map(c => c.id) : []
    const plans: PackageStore = { schema: 1, requests: [], packages: [], orders: [] }
    for (const ownerId of role === 'admin' ? ['business-preview-admin'] : billingOwnerIds) {
      const scoped = createLocalPackageRepository(localStorage, { id: ownerId, admin: role === 'admin' }).load()
      plans.requests.push(...scoped.requests); plans.packages.push(...scoped.packages); plans.orders.push(...scoped.orders)
    }
    const targets: PromotionTarget[] = opportunities ? organizationPromotionTargets(opportunities.companies, opportunities.opportunities) : []
    for (const offer of tutoring?.offers || []) {
      const profile = tutoring!.profiles.find(p => p.id === offer.tutorId)
      if (!profile) continue
      targets.push({ id: offer.id, ownerId: profile.ownerId, kind: 'tutor', category: 'tutor', title: offer.title,
        byline: profile.name, description: offer.description, verified: profile.review === 'approved',
        published: offer.status === 'published' && tutoring!.slots.some(s => s.tutorId === profile.id && (!s.offerId || s.offerId === offer.id) && isTutorSlotAvailable(tutoring!, s, Date.now())),
        closesAt: null, createdAt: offer.createdAt })
    }
    for (const event of organizers?.events || []) {
      const profile = organizers!.profiles.find(p => p.id === event.organizerId)
      if (!profile) continue
      const deadlines = [event.registrationEndsAt, event.publicationEndsAt, event.endsAt].map(Date.parse).filter(Number.isFinite)
      targets.push({ id: event.id, ownerId: profile.ownerId, kind: 'organizer', category: 'event', title: event.title,
        byline: profile.name, description: event.description, verified: profile.status === 'approved', published: event.status === 'published',
        closesAt: deadlines.length ? new Date(Math.min(...deadlines)).toISOString() : null, createdAt: event.createdAt })
    }
    const audience: BusinessNotificationAudience = {
      id: opportunities?.actor.id || (role === 'tutor' ? 'tutor-demo' : ORGANIZER_DEMO_OWNER), role, billingOwnerIds,
      sourceActorIds: { opportunities: opportunities?.actor.id, tutoring: role === 'tutor' ? 'tutor-demo' : role === 'admin' ? 'admin-demo' : 'student-demo',
        organizers: role === 'organizer' ? ORGANIZER_DEMO_OWNER : role === 'admin' ? 'admin-preview' : 'student-demo' },
    }
    const sources: BusinessNotificationSources = { opportunities, tutoring, organizers, plans,
      promotions: ['company', 'school', 'organizer', 'tutor', 'admin'].includes(role) ? readLocalPromotionStore(localStorage) : undefined,
      promotionTargets: targets }
    return { audience, sources }
  }, [repository, role])
  useEffect(() => {
    let current = true; setAudience(null); setError('')
    void loadBundle().then(bundle => { if (current) setAudience(bundle.audience) }).catch(() => { if (current) setError('Не вдалося відкрити сповіщення. Натисніть, щоб повторити.') })
    return () => { current = false }
  }, [loadBundle, retry])
  const loadSources = useCallback(async () => (await loadBundle()).sources, [loadBundle])
  return audience ? <BusinessNotificationCenter audience={audience} loadSources={loadSources} onOpen={onOpen}/>
    : <button type="button" disabled={!error} aria-label={error || 'Завантаження сповіщень'} title={error || 'Завантаження сповіщень'} onClick={() => setRetry(v => v + 1)}><Bell size={18}/>{error && <span role="alert">!</span>}</button>
}
