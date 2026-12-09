export type CommunityColor = 'wine' | 'blue' | 'green' | 'amber' | 'violet'
export type CommunityBranch = { id: string; university_id: string; academic_unit_id: string | null; title: string; description: string; color: CommunityColor; pinned: boolean; archived: boolean; version: number; created_at: string; faculty_name: string | null; followed?: boolean; can_manage: boolean; can_write: boolean; post_count: number; reply_count: number; participant_count: number }
export type CommunitySocial = { reactions?: Record<string,number>; my_reaction?: string | null; view_count?: number; share_count?: number; saved?: boolean }
export type CommunityPost = CommunitySocial & { kind?: string; source_post_id?: string | null; source_reply_id?: string | null; recommendation_reason?: string; id: string; branch_id: string; user_id: string; title: string; body: string; author_name: string; created_at: string; pinned: boolean; locked: boolean; hidden: boolean; version: number; reply_count: number; can_manage: boolean }
export type CommunityReply = CommunitySocial & { parent_id?: string | null; depth?: number; id: string; post_id: string; user_id: string; body: string; author_name: string; hidden: boolean; version: number; created_at: string }
export type CommunityReport = { id: string; post_id: string; reply_id: string | null; post_title: string; reason: string; created_at: string }
export type CommunityLeader = { id: string; user_id: string; name: string; username: string; role: 'FACULTY_PARLIAMENT_HEAD' | 'UNIVERSITY_PARLIAMENT_HEAD'; academic_unit_id: string | null }
export type CommunityProposal = { id:string; university_id:string; academic_unit_id:string|null; user_id:string; title:string; description:string; status:'pending'|'approved'|'rejected'; resolution?:string|null; branch_id?:string|null; version:number; created_at:string; faculty_name:string|null; author_name:string; can_review:boolean }
export type CommunityWorkspace = { can_propose?:boolean; own_unit_id?:string|null; proposals?:CommunityProposal[]; university_id: string; is_admin: boolean; can_manage_university: boolean; universities: { id: string; name: string }[]; units: { id: string; name: string; can_manage: boolean }[]; branches: CommunityBranch[]; posts: CommunityPost[]; reports: CommunityReport[]; leaders: CommunityLeader[] }
export type CommunityThread = { post: CommunityPost; related?: {id:string;title:string}[]; can_reply: boolean; replies: CommunityReply[] }
export interface CommunityGateway {
 workspace(university: string | null, branch: string | null, offset: number, signal?: AbortSignal, sort?: string, query?: string): Promise<CommunityWorkspace>
 thread(id: string, offset: number, signal?: AbortSignal): Promise<CommunityThread>
 mutate(action: string, payload: Record<string, unknown>, requestId: string): Promise<{ id: string }>
}
export function communityError(error: unknown): string {
 const message = String((error as { message?: string })?.message || '')
 const errors: Record<string, string> = {
  COMMUNITY_FORBIDDEN: 'Для цієї дії немає доступу. Оновіть сторінку, щоб перевірити свої права.',
  COMMUNITY_AUTH_REQUIRED: 'Увійдіть у свій акаунт, щоб продовжити.',
  COMMUNITY_CHANGED: 'Цей запис уже змінили. Оновіть сторінку перед редагуванням.',
  COMMUNITY_NOT_FOUND: 'Обговорення недоступне або його приховали.',
  COMMUNITY_RATE_LIMIT: 'Забагато дій за хвилину. Зачекайте трохи й повторіть.',
  COMMUNITY_PROFILE_SCOPE: 'Не знайдено користувача з таким ніком у вибраному університеті або факультеті.',
  COMMUNITY_REASON_REQUIRED: 'Напишіть причину, щонайменше 5 символів.',
  COMMUNITY_PROPOSAL_LIMIT: 'У вас уже є п’ять пропозицій на розгляді. Дочекайтеся рішення.',
  COMMUNITY_BRANCH_LIMIT: 'Досягнуто ліміту розділів університету.',
 }
 return Object.entries(errors).find(([key]) => message.includes(key))?.[1] || 'Не вдалося виконати дію. Перевірте з’єднання та спробуйте ще раз.'
}
