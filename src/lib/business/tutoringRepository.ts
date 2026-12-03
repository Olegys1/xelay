import { applyTutorCommand, createTutoringSeed, expireTutorHolds, normalizeTutoringState, type TutorActor, type TutorCommand, type TutoringState } from './tutoring'

const KEY = 'xelay-business-tutoring-preview-v1'
/** Local demonstration only. Never used as authority for payments or production access. */
export function createLocalTutoringRepository(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
 function load(): TutoringState {
  const stored = storage.getItem(KEY)
  if (stored) {
   let state: TutoringState
   try { state = JSON.parse(stored) } catch { throw new Error('Не вдалося прочитати збережений перегляд. Дані не перезаписано.') }
   if (state.version !== 1 || !Array.isArray(state.bookings) || !Array.isArray(state.slots) || !Array.isArray(state.profiles) || !Array.isArray(state.audit)) throw new Error('Непідтримувана версія збережених даних.')
   const normalized = normalizeTutoringState(expireTutorHolds(state, Date.now()))
   if (!state.offers || !state.messages || !state.urgentRequests || !state.urgentReplies) storage.setItem(KEY, JSON.stringify(normalized))
   return normalized
  }
  const state = normalizeTutoringState(createTutoringSeed()); storage.setItem(KEY, JSON.stringify(state)); return state
 }
 async function execute(actor: TutorActor, command: TutorCommand) {
  const transact = () => {
   const state = applyTutorCommand(load(), actor, command, { allowDemoPayments: true, directPayments: true })
   storage.setItem(KEY, JSON.stringify(state))
   if (typeof window !== 'undefined') window.dispatchEvent(new Event('xelay-tutoring-preview-change'))
   return state
  }
  if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request(KEY, transact)
  return transact()
 }
 return { load, execute, storageKey: KEY }
}
