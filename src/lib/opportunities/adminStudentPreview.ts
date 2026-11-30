import { createCareerFixtures } from './fixtures'
import { createLocalOpportunitiesRepository } from './localRepository'
import type { WorkspaceActor } from './types'

/** A disposable fictional workspace. Never receives the live repository or its data. */
export function createAdminStudentPreviewRepository(actor: WorkspaceActor, approved: boolean) {
  if (actor.role !== 'admin') throw new Error('Перегляд доступний адміністратору.')
  let store = createCareerFixtures()
  const files = new Map<string, Blob>()
  return createLocalOpportunitiesRepository('student', false, false, approved, {
    read: () => structuredClone(store),
    write: next => { store = structuredClone(next) },
    file: async (id, blob) => {
      if (blob) files.set(id, blob)
      return files.get(id) ?? null
    },
  })
}
