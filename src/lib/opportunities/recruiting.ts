export type TargetingLevel = 'none' | 'faculty' | 'programme' | 'advanced'
export interface ListingAudience { facultyId?: string; programmeId?: string; years?: number[]; studyLevels?: string[]; interests?: string[] }
export interface AcademicTarget { id: string; name: string; universityId: string; facultyId?: string }
export interface AudienceOptions { universities?: {id:string;name:string}[]; faculties: AcademicTarget[]; programmes: AcademicTarget[]; targetingLevel: TargetingLevel; interests: string[] }
export interface CandidateFilters extends ListingAudience { skills?: string[]; format?: string; city?: string; query?: string; cursor?: string }
export interface CandidateProfile { id: string; fullName: string; headline: string; about: string; education: string; skills: string[]; city: string; format: string; faculty: string; programme: string; year: number | null; level: string; avatarUrl: string }
export interface CandidateSearchPage extends AudienceOptions { items: CandidateProfile[]; nextCursor: string | null; invitesRemaining: number }
export interface CandidateMessage { id: string; authorId: string; authorName: string; body: string; createdAt: string }
export interface CandidateInvitation { id: string; companyId: string; companyName: string; studentId: string; studentName: string; listingId: string | null; listingTitle: string; status: 'pending' | 'accepted' | 'declined' | 'blocked'; openingMessage: string; revision: number; createdAt: string; messages: CandidateMessage[] }
export interface RecruitingState { invitations: CandidateInvitation[]; serverAt: string }
export type RecruitingCommand =
  | { action: 'list'; companyId?: string; inviteId?: string }
  | { action: 'invite'; companyId: string; studentId: string; listingId?: string; body: string; requestId: string }
  | { action: 'respond'; id: string; revision: number; response: 'accepted' | 'declined' | 'blocked'; requestId: string }
  | { action: 'message'; id: string; body: string; requestId: string }
  | { action: 'block'; id: string; requestId: string }
