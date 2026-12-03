import { applyOrganizerCommand, createOrganizerSeed, organizerSnapshot, type OrganizerActor, type OrganizerCommand, type OrganizerState } from './organizers'
import { closeLocalHighlights } from './promotions'
const KEY = 'xelay-business-organizers-preview-v1'
export function createLocalOrganizerRepository(actor: OrganizerActor, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  function read(): OrganizerState {
    const saved = storage.getItem(KEY)
    if (saved) {
      let state: OrganizerState
      try { state = JSON.parse(saved) } catch { throw new Error('Не вдалося прочитати збережені події. Дані не перезаписано.') }
      if (state.version !== 1 || !Array.isArray(state.profiles) || !Array.isArray(state.events) || !Array.isArray(state.registrations) || !Array.isArray(state.audit)) throw new Error('Непідтримувана версія даних організатора.')
      return state
    }
    const state = createOrganizerSeed(); storage.setItem(KEY, JSON.stringify(state)); return state
  }
  function load() { return organizerSnapshot(read(), actor) }
  async function execute(command: OrganizerCommand) {
    const run = () => { const next = applyOrganizerCommand(read(), actor, command); storage.setItem(KEY, JSON.stringify(next)); closeLocalHighlights(storage,next.events.filter(e=>e.status==='closed').map(e=>e.id)); if (typeof window !== 'undefined') window.dispatchEvent(new Event('xelay-business-notifications-source-change')); return organizerSnapshot(next, actor) }
    return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(KEY, run) : run()
  }
  return { load, execute, storageKey: KEY }
}

/** Local composition drafts are separated by actor and registration. They are not sent messages. */
export function createLocalOrganizerDraftRepository(actorId: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  const prefix = `xelay-organizer-message-draft-v1:${encodeURIComponent(actorId)}:`
  function load(registrationIds: string[]) {
    const drafts: Record<string, string> = {}
    for (const registrationId of registrationIds) {
      try {
        const value = storage.getItem(prefix + encodeURIComponent(registrationId))
        if (typeof value === 'string' && value.length <= 3000 && value) drafts[registrationId] = value
      } catch { /* An unavailable draft store must not disable messaging. */ }
    }
    return drafts
  }
  function save(registrationId: string, body: string) {
    if (!registrationId || body.length > 3000) throw new Error('Чернетка має містити не більше 3000 символів.')
    storage.setItem(prefix + encodeURIComponent(registrationId), body)
  }
  return { load, save }
}
