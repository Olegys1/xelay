import type { RegularView } from '../../components/business/RegularLessons'
import type { TutorCommand, TutorProfile, TutorBooking, TutoringState } from './tutoring'
import type { CustomPackage, PackageStore, PackageTerms } from './customOffers'
import type { BusinessKind } from './plans'
import type { OrganizerCommand, OrganizerState } from './organizers'

/** Inject the existing authenticated Supabase client. Never inject a service-role client in a browser. */
export interface BusinessRpcClient {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }>
}
type Row = Record<string, unknown>
export interface BusinessWorkspace { tutoring: TutoringState; packages: PackageStore }
type LiveTutorCommand = Exclude<TutorCommand, { type: 'booking.demo-pay' }>
const fail = (): never => { throw new Error('Не вдалося прочитати дані кабінету. Оновіть сторінку.') }
const row = (v: unknown): Row => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Row : fail()
const string = (v: unknown): string => typeof v === 'string' ? v : fail()
const nullable = (v: unknown): string | null => v === null ? null : string(v)
const number = (v: unknown): number => typeof v === 'number' && Number.isFinite(v) ? v : fail()
const array = (v: unknown): Row[] => Array.isArray(v) ? v.map(row) : fail()
const oneOf = <T extends string>(v: unknown, values: readonly T[]): T => typeof v === 'string' && values.includes(v as T) ? v as T : fail()
const terms = (v: unknown): PackageTerms => {
 const r=row(v)
 if (typeof r.candidateSearch!=='boolean') return fail()
 return { title:string(r.title), amountMinor:number(r.amountMinor), days:number(r.days), activeOffers:number(r.activeOffers), seats:number(r.seats), candidateSearch:r.candidateSearch, commissionBps:number(r.commissionBps), details:string(r.details), expiresAt:string(r.expiresAt) }
}
export function decodeBusinessWorkspace(value: unknown): BusinessWorkspace {
 const w=row(value)
 const profiles: TutorProfile[]=array(w.profiles).map(p=>{const d=row(p.data); return {
  id:string(p.id), ownerId:p.owner_id===undefined?'':string(p.owner_id), name:string(d.name), subject:string(d.subject), topics:string(d.topics), about:string(d.about), languages:string(d.languages),
  price:number(p.price_minor)/100, minutes:number(p.minutes), revision:number(p.revision), review:oneOf(p.status,['draft','pending','approved','changes'] as const), reviewNote:p.review_note===undefined?'':string(p.review_note),
 }})
 const bookings: TutorBooking[]=array(w.bookings).map(b=>{const snapshot=row(b.snapshot);const review=b.review===null?null:row(b.review);return {
  id:string(b.id),tutorId:string(b.tutor_id),studentId:string(b.student_id),slotId:string(b.slot_id),topic:string(b.topic),startsAt:string(b.starts_at),endsAt:string(b.ends_at),
  status:oneOf(b.status,['requested','awaiting_payment','confirmed','paid','completion_requested','completed','cancelled','disputed','expired'] as const),price:number(b.price_minor)/100,commissionBps:number(b.commission_bps),
  tutorName:string(snapshot.tutorName),subject:string(snapshot.subject),holdUntil:nullable(b.hold_until),paymentReference:nullable(b.payment_reference),createdAt:string(b.created_at),note:string(b.note),review:review?{rating:number(review.rating),text:string(review.text)}:null,
 }})
 return {tutoring:{version:1,profiles,bookings,audit:[],slots:array(w.slots).filter(s=>s.available===true).map(s=>({id:string(s.id),tutorId:string(s.tutor_id),startsAt:string(s.starts_at),endsAt:string(s.ends_at)}))},packages:{
  schema:1,requests:array(w.requests).map(r=>({id:string(r.id),ownerId:string(r.owner_id),kind:oneOf(r.kind,['company','school','organizer','tutor'] as const),message:string(r.message),createdAt:string(r.created_at)})),
  packages:array(w.packages).map(q=>({id:string(q.id),requestId:string(q.request_id),ownerId:string(q.owner_id),revision:number(q.revision),status:oneOf(q.status,['draft','sent','accepted','declined'] as const),terms:terms(q.terms),acceptedTerms:q.accepted_terms===null?null:terms(q.accepted_terms),acceptedAt:nullable(q.accepted_at),createdAt:string(q.created_at)} satisfies CustomPackage)),
  // Activation/renewal is intentionally unsupported until the payment provider is integrated.
  orders:array(w.orders).map(o=>({id:string(o.id),ownerId:string(o.owner_id),planId:null,packageId:string(o.package_id),amountMinor:number(o.amount_minor),status:oneOf(o.status,['awaiting_payment'] as const),createdAt:string(o.created_at),terms:terms(o.terms)})),
 }}
}
const messages: Record<string,string>={
 BUSINESS_CAPACITY:'Вільних місць уже немає. Оновіть список учасників.',BUSINESS_INVALID_INPUT:'Перевірте заповнені поля.',BUSINESS_UNVERIFIED:'Спочатку дочекайтеся перевірки профілю.',BUSINESS_INVALID_EVENT:'Заповніть опис, афішу й перевірте час події.',BUSINESS_OVERLAP:'Цей час перетинається з іншим заняттям.',BUSINESS_PLAN_LIMIT:'Ліміт вашого тарифу вичерпано. Завершіть іншу публікацію або змініть тариф.',
 BUSINESS_NOT_ENABLED:'Кабінет ще не запущено. Дані на пристрої не замінюють доступ до сервера.',
 BUSINESS_AUTH_REQUIRED:'Увійдіть у підтверджений обліковий запис.',BUSINESS_FORBIDDEN:'У вас немає доступу до цієї дії.',
 BUSINESS_STALE:'Дані змінилися. Оновіть сторінку й перевірте актуальні умови.',BUSINESS_SLOT_UNAVAILABLE:'Цей час уже зайнято або недоступний.',
 BUSINESS_CANCELLATION_CLOSED:'Заняття вже почалося. Натисніть «Повідомити про проблему», щоб звернутися до адміністрації.',
 BUSINESS_HOLD_EXPIRED:'Час очікування минув. Оберіть заняття знову.',BUSINESS_DURATION_HAS_SLOTS:'Спочатку приберіть майбутні вільні години, щоб змінити тривалість.',
 BUSINESS_IMMUTABLE:'Надіслані умови не можна змінити. Підготуйте нову пропозицію.',BUSINESS_STATE:'Цю дію вже неможливо виконати. Оновіть сторінку.',
}

/** Both adapters use the signed-in user's session. The UI actor is never sent as authorization. */
export interface TutoringAsyncRepository { mode: 'server'; load(): Promise<TutoringState>; loadRegular?(): Promise<RegularView>; execute(command: TutorCommand): Promise<TutoringState> }
export interface OrganizerAsyncRepository { mode: 'server'; load(): Promise<OrganizerState>; execute(command: OrganizerCommand): Promise<OrganizerState> }
const iso = (value: unknown) => { const parsed = Date.parse(string(value)); return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fail() }
function domainRows(value: unknown, stringKeys: string[], dateKeys: string[] = []): Row[] {
 return array(value).map(raw => { const item = { ...raw }; for (const key of stringKeys) string(item[key]); for (const key of dateKeys) item[key] = item[key] === null ? null : iso(item[key]); return item })
}
export function decodeTutoringWorkspace(value: unknown): TutoringState {
 const data = row(value); if (data.version !== 1) return fail()
 const profiles = domainRows(data.profiles, ['id','ownerId','name','subject','topics','about','languages','reviewNote']).map(p => ({...p, price:number(p.price), minutes:number(p.minutes),revision:number(p.revision), review:oneOf(p.review,['draft','pending','approved','changes'] as const)}))
 const offers = domainRows(data.offers,['id','tutorId','title','subject','description'],['createdAt','updatedAt']).map(o=>({...o,price:number(o.price),minutes:number(o.minutes),revision:number(o.revision),status:oneOf(o.status,['draft','published','paused'] as const)}))
 const slots = domainRows(data.slots,['id','tutorId'],['startsAt','endsAt']).map(s => { if(typeof s.reserved!=='boolean')return fail(); return {...s,offerId:s.offerId||undefined,urgentRequestId:s.urgentRequestId||undefined} })
 const bookings = domainRows(data.bookings,['id','tutorId','studentId','slotId','topic','tutorName','subject','note'],['startsAt','endsAt','holdUntil','createdAt']).map(b=>({...b,price:number(b.price),commissionBps:number(b.commissionBps),status:oneOf(b.status,['requested','awaiting_payment','confirmed','paid','completion_requested','completed','cancelled','disputed','expired'] as const)}))
 const chat = domainRows(data.messages,['id','bookingId','authorId','body'],['createdAt']).map(m=>({...m,authorRole:oneOf(m.authorRole,['student','tutor'] as const)}))
 const requests = domainRows(data.urgentRequests,['id','studentId','subject','topic'],['startsAt','createdAt']).map(r=>({...r,budget:number(r.budget),minutes:number(r.minutes),status:oneOf(r.status,['open','matched','cancelled','expired'] as const)}))
 const replies = domainRows(data.urgentReplies,['id','requestId','tutorId','offerId','message'],['createdAt']).map(r=>({...r,price:number(r.price),status:oneOf(r.status,['pending','accepted','declined','withdrawn'] as const)}))
 return {version:1, profiles,offers,slots,bookings,messages:chat,urgentRequests:requests,urgentReplies:replies,audit:[]} as unknown as TutoringState
}
export function decodeOrganizerWorkspace(value: unknown): OrganizerState {
 const data=row(value);if(data.version!==1)return fail()
 const profiles=domainRows(data.profiles,['id','ownerId','name','about','contact','website','reviewNote']).map(p=>({...p,revision:number(p.revision),status:oneOf(p.status,['draft','pending','approved','rejected'] as const)}))
 const events=domainRows(data.events,['id','organizerId','title','description','place','cover','reviewNote'],['startsAt','endsAt','registrationEndsAt','createdAt']).map(e=>({...e,publishedAt:e.publishedAt?iso(e.publishedAt):'',publicationEndsAt:e.publicationEndsAt?iso(e.publicationEndsAt):'',price:number(e.price),capacity:number(e.capacity),revision:number(e.revision),category:oneOf(e.category,['career','education','culture','community'] as const),format:oneOf(e.format,['online','offline'] as const),status:oneOf(e.status,['draft','pending','approved','published','rejected','closed'] as const)}))
 const registrations=domainRows(data.registrations,['id','eventId','organizerId','studentId','studentName','contact','note'],['createdAt','updatedAt']).map(r=>({...r,status:oneOf(r.status,['requested','accepted','cancelled'] as const),snapshot:r.snapshot?{...row(r.snapshot),title:string(row(r.snapshot).title),startsAt:iso(row(r.snapshot).startsAt),endsAt:iso(row(r.snapshot).endsAt),place:string(row(r.snapshot).place),price:number(row(r.snapshot).price),revision:number(row(r.snapshot).revision)}:undefined,messages:domainRows(r.messages,['id','authorId','authorName','body'],['createdAt'])}))
 return {version:1,profiles,events,registrations,audit:[]} as unknown as OrganizerState
}
async function callBusinessRpc(client:BusinessRpcClient,name:string,args?:Record<string,unknown>) {
 const result=await client.rpc(name,args)
 if(result.error){const code=result.error.message?.match(/BUSINESS_[A-Z_]+/)?.[0];throw new Error(code&&messages[code]||'Не вдалося виконати дію. Оновіть дані та перевірте поля.')}
 return result.data
}
export function createSupabaseTutoringRepository(client:BusinessRpcClient):TutoringAsyncRepository {
 const load=async()=>decodeTutoringWorkspace(await callBusinessRpc(client,'xelay_tutoring_workspace'))
 return {mode:'server',load,loadRegular:async()=>await callBusinessRpc(client,'xelay_regular_lessons',{command:{type:'load'}}) as RegularView,async execute(command){
  if(command.type==='profile.urgent'){await callBusinessRpc(client,'xelay_set_tutor_urgent',{p_enabled:command.enabled,p_revision:command.expectedRevision});return load()}
  if(command.type==='booking.demo-pay')throw new Error('Оплату підтверджує платіжний сервіс. Імітація недоступна.')
  await callBusinessRpc(client,'xelay_tutoring_command',{command});return load()
 }}
}
export function createSupabaseOrganizerRepository(client:BusinessRpcClient):OrganizerAsyncRepository {
 const load=async()=>decodeOrganizerWorkspace(await callBusinessRpc(client,'xelay_organizer_workspace'))
 return {mode:'server',load,async execute(command){await callBusinessRpc(client,'xelay_organizer_command',{command});return load()}}
}
export function createSupabaseBusinessRepository(client: BusinessRpcClient) {
 async function call(name:string,args?:Record<string,unknown>) {
  const result=await client.rpc(name,args)
  if(result.error){const code=result.error.message?.match(/BUSINESS_[A-Z_]+/)?.[0];throw new Error(code&&messages[code]||'Не вдалося виконати дію. Перевірте поля та спробуйте ще раз.')}
  return result.data
 }
 const load=async()=>decodeBusinessWorkspace(await call('xelay_business_workspace'))
 const execute=async(command:Record<string,unknown>)=>{await call('xelay_business_command',{command});return load()}
 return {
  mode:'supabase' as const,load,
  async executeTutor(command:LiveTutorCommand) {
   if((command as {type:string}).type==='booking.demo-pay')throw new Error('Оплату підтверджує платіжний сервіс. Демонстраційні платежі недоступні.')
   return execute(command)
  },
  requestPackage(kind:BusinessKind,message:string,companyId?:string){return execute({type:'package.request',kind,message,companyId:companyId||null})},
  draftPackage(requestId:string,value:PackageTerms){return execute({type:'package.draft',requestId,terms:value})},
  updatePackage(id:string,expectedRevision:number,value:PackageTerms){return execute({type:'package.update',id,expectedRevision,terms:value})},
  sendPackage(id:string,expectedRevision:number){return execute({type:'package.send',id,expectedRevision})},
  respondPackage(id:string,expectedRevision:number,accepted:boolean){return execute({type:'package.respond',id,expectedRevision,accepted})},
 }
}
