import { useEffect, useState } from 'react'
import { useOpportunities } from '../opportunities/OpportunitiesContext'
import { resumeApproved } from '../../lib/opportunities/resumeWorkflow'
import { createLocalOrganizerRepository } from '../../lib/business/organizerRepository'
import { createLocalTutoringRepository } from '../../lib/business/tutoringRepository'
import { eventOpen } from '../../lib/business/organizers'
import { tutorCatalogue } from '../../lib/business/tutoring'
import { PROMOTION_CHANGED, type PromotionTarget } from '../../lib/business/promotions'
import { BusinessPromotionShelf, organizationPromotionTargets } from './BusinessPromotions'

/** Only the explicit business preview imports this cross-repository catalogue. */
export function BusinessStudentShowcase({ onOpen }: { onOpen: (target: PromotionTarget) => void }) {
  const { data, localPreview, view, studentCatalogueFiltered } = useOpportunities()
  const [targets, setTargets] = useState<PromotionTarget[]>([])
  useEffect(() => {
    if (!localPreview) { setTargets([]); return }
    const update = () => {
      const now = Date.now()
      const result = organizationPromotionTargets(data.companies, data.opportunities.filter(item => !data.hiddenIds.includes(item.id) && !data.preferences.hiddenCompanyIds.includes(item.companyId)))
      try {
        const tutoring = createLocalTutoringRepository().load()
        for (const { offer, profile, slots } of tutorCatalogue(tutoring, { now })) {
          if (!slots.length) continue
          result.push({ id: offer.id, ownerId: profile.ownerId, kind: 'tutor', category: 'tutor', title: offer.title, byline: profile.name, description: offer.description, verified: profile.review === 'approved', published: offer.status === 'published', closesAt: null, createdAt: offer.createdAt })
        }
      } catch { /* A malformed local store must not expose stale or invented offers. */ }
      try {
        const events = createLocalOrganizerRepository({ id: 'student-demo', role: 'student', name: data.actor.name }).load()
        for (const event of events.events) {
          const profile = events.profiles.find(item => item.id === event.organizerId)
          if (!profile || !eventOpen(event, now)) continue
          const end = Math.min(...[event.registrationEndsAt, event.publicationEndsAt, event.endsAt].map(Date.parse))
          if (!Number.isFinite(end) || end <= now) continue
          result.push({ id: event.id, ownerId: profile.ownerId, kind: 'organizer', category: 'event', title: event.title, byline: profile.name, description: event.description, verified: profile.status === 'approved', published: event.status === 'published', closesAt: new Date(end).toISOString(), createdAt: event.createdAt })
        }
      } catch { /* Keep unavailable organizer data out of the shared showcase. */ }
      setTargets(result.filter(target => !data.hiddenIds.includes(target.id) && !data.preferences.hiddenCompanyIds.includes(target.ownerId)))
    }
    update()
    window.addEventListener('storage', update); window.addEventListener(PROMOTION_CHANGED, update)
    const timer = setInterval(update, 30000)
    return () => { clearInterval(timer); window.removeEventListener('storage', update); window.removeEventListener(PROMOTION_CHANGED, update) }
  }, [data.companies, data.opportunities, data.hiddenIds, data.preferences.hiddenCompanyIds, data.actor.name, localPreview])
  if (!localPreview || data.actor.role !== 'student' || data.actor.premium || !data.settings.advertisingEnabled || !resumeApproved(data.resumeReview) || view !== 'opportunities' || studentCatalogueFiltered) return null
  return <BusinessPromotionShelf showcase targets={targets} visitorId={data.actor.id} onOpen={id => { const target = targets.find(item => item.id === id); if (target) onOpen(target) }} />
}
