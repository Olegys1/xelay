import { closeLocalHighlights } from '../business/promotions'
import { opportunityAvailabilityIssue } from './availability'
import { blankResumeReview, employerResume, resumeSubmissionIssues } from './resumeWorkflow'
import { emptyResume } from './types'
import { checkCoverFile } from './featureApi'
import { organizationVerificationIssues, organizationOfferIssues } from './organizations'
import { createCareerFixtures, LOCAL_ACTORS, LOCAL_WORKSPACE_KEY, LOCAL_APPROVED_STUDENT_ID, seedApprovedStudentPreview } from './fixtures'
import type { LocalCareerStore } from './fixtures'
import type { CareerFile, OpportunitiesRepository, WorkspaceCommand, WorkspaceRole, WorkspaceSnapshot } from './types'

const DB_NAME = 'xelay-opportunities-preview-files-v1'
const clone = <T,>(value: T): T => structuredClone(value)
const fail = (message: string): never => { throw new Error(message) }
const required = (value: string, label: string, max = 20000) => { if (!value?.trim() || value.length > max) fail(`Перевір поле «${label}».`); return value.trim() }
const url = (value: string) => { if (!value) return; try { const parsed = new URL(value); if (parsed.protocol !== 'https:' || parsed.username || parsed.password) fail('Посилання має починатися з https://.'); } catch { fail('Вкажи коректне захищене посилання (https://).') } }
const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value
const dates = (start: string, end: string) => { if (!validDate(start) || !validDate(end) || start > end) fail('Перевір початок і завершення періоду.') }
const nowIso = () => new Date().toISOString()
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Kyiv' })
function readBrowserStore(): LocalCareerStore {
  const raw = localStorage.getItem(LOCAL_WORKSPACE_KEY)
  if (!raw) { const initial = createCareerFixtures(); localStorage.setItem(LOCAL_WORKSPACE_KEY, JSON.stringify(initial)); return initial }
  try { const value = JSON.parse(raw) as LocalCareerStore; if (value.schema !== 1 || !Array.isArray(value.companies) || !value.resumes) fail('Несумісний локальний приклад. Скористайся кнопкою «Скинути приклад».'); value.resumeReviews ||= {}; value.recruiterSubscriptions ||= []; value.companies.forEach(c => c.revision ||= 1); value.opportunities.forEach(o => o.revision ||= 1); value.campaigns.forEach(c => c.revision ||= 1); return value } catch { return fail('Не вдалося прочитати локальний приклад. Скористайся кнопкою «Скинути приклад».') }
}
function openFileDb(): Promise<IDBDatabase> { return new Promise((resolve, reject) => { const request = indexedDB.open(DB_NAME, 1); request.onupgradeneeded = () => request.result.createObjectStore('files'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error('Браузер не дозволив зберегти файл.')) }) }
async function fileStorage(id: string, blob?: Blob): Promise<Blob | null> {
  const db = await openFileDb()
  return new Promise((resolve, reject) => { const tx = db.transaction('files', blob ? 'readwrite' : 'readonly'); const request = blob ? tx.objectStore('files').put(blob, id) : tx.objectStore('files').get(id); let result: Blob | null = null; request.onsuccess = () => { result = blob || request.result || null }; tx.oncomplete = () => { db.close(); resolve(result) }; tx.onerror = () => { db.close(); reject(new Error('Не вдалося зберегти або прочитати файл.')) } })
}
export async function resetLocalOpportunities() { localStorage.removeItem(LOCAL_WORKSPACE_KEY); const db = await openFileDb(); await new Promise<void>((resolve, reject) => { const tx = db.transaction('files', 'readwrite'); tx.objectStore('files').clear(); tx.oncomplete = () => { db.close(); resolve() }; tx.onerror = () => { db.close(); reject(new Error('Не вдалося очистити файли прикладу.')) } }) }

export interface PreviewStorage {
  read: () => LocalCareerStore;
  write: (store: LocalCareerStore) => void;
  file: (id: string, blob?: Blob) => Promise<Blob | null>;
}

export function createLocalOpportunitiesRepository(role: WorkspaceRole, premium = false, fresh = false, approvedStudent = false, storage?: PreviewStorage): OpportunitiesRepository {
  const readStore = storage?.read ?? readBrowserStore
  const writeStore = storage?.write ?? ((store: LocalCareerStore) => localStorage.setItem(LOCAL_WORKSPACE_KEY, JSON.stringify(store)))
  const storeFile = storage?.file ?? fileStorage
  const identity = { ...LOCAL_ACTORS[role], ...(fresh && (role === 'company' || role === 'school') ? { id: role === 'school' ? '10000000-0000-4000-8000-000000000007' : '10000000-0000-4000-8000-000000000006', name: 'Представник організації' } : {}), ...(role === 'student' && approvedStudent ? { id: LOCAL_APPROVED_STUDENT_ID } : {}), premium }
  const member = (store: LocalCareerStore, companyId: string, recruiting = false) => identity.role === 'admin' || store.members.some(m => m.companyId === companyId && m.userId === identity.id && m.status === 'accepted' && (recruiting ? m.role !== 'editor' : m.role !== 'recruiter'))
  const owner = (store: LocalCareerStore, companyId: string) => identity.role === 'admin' || store.companies.some(c => c.id === companyId && c.ownerId === identity.id)
  const admin = () => { if (identity.role !== 'admin') fail('Ця дія доступна лише адміністратору.') }
  const student = () => { if (identity.role !== 'student') fail('Перемкнися на студента, щоб виконати цю дію.') }
  const preferences = (store: LocalCareerStore) => store.preferencesByUser[identity.id] || { digest: false, directions: [], hiddenCompanyIds: [], lastEntryAt: null }
  const company = (store: LocalCareerStore, id: string) => store.companies.find(c => c.id === id) || fail('Компанію не знайдено.')
  const opportunity = (store: LocalCareerStore, id: string) => store.opportunities.find(o => o.id === id) || fail('Можливість не знайдено.')
  const campaign = (store: LocalCareerStore, id: string) => store.campaigns.find(c => c.id === id) || fail('Розміщення не знайдено.')
  const isLive = (store: LocalCareerStore, id: string) => {
    const c = campaign(store, id); const o = store.opportunities.find(o => o.id === c.opportunityId)
    return store.settings.enabled && store.settings.advertisingEnabled && c.status === 'approved' && c.startsAt <= today() && c.endsAt >= today() && company(store, c.companyId).status === 'approved'
      && (!c.opportunityId || Boolean(o && o.status === 'approved' && (!o.deadline || o.deadline >= today()))) && store.orders.some(order => order.campaignId === id && order.status === 'paid' && order.startsAt <= today() && order.endsAt >= today())
  }
  const snapshot = (store: LocalCareerStore): WorkspaceSnapshot => {
    const ids = store.members.filter(m => m.userId === identity.id && m.status === 'accepted').map(m => m.companyId)
    const ownCompany = (id: string) => ids.includes(id)
    const all = identity.role === 'admin'
    const actor = { ...identity, name: fresh ? store.companies.find(c => c.ownerId === identity.id)?.contactName || identity.name : identity.name, companyIds: ids }
    const visibleCompanies = store.companies.filter(c => all || ownCompany(c.id) || c.status === 'approved')
    const verifiedEmployer = ids.some(id => member(store, id, true) && company(store, id).status === 'approved' && company(store, id).kind !== 'school' && store.recruiterSubscriptions?.some(p => p.companyId === id && p.status === 'paid' && p.startsAt <= nowIso() && p.endsAt > nowIso()))
    const result: WorkspaceSnapshot = { actor, companies: visibleCompanies.map(c => all || c.ownerId === identity.id ? c : { ...c, contactEmail: '', contactName: '', legalName: '', registrationCode: '', ownerId: '', reviewNote: '', verificationNote: '', verificationFile: null }), opportunities: store.opportunities.filter(o => all || ownCompany(o.companyId) || ((o.status === 'approved' || o.status === 'closed') && company(store, o.companyId).status === 'approved') || store.applications.some(a => a.opportunityId === o.id && a.studentId === identity.id)), resume: store.resumes[identity.id] || null,
      candidateResumes: verifiedEmployer ? Object.values(store.resumeReviews || {}).filter(r => r.discoverable && r.approvedResume).map(r => employerResume(r.approvedResume!)).slice(0, 60) : [],
      applications: store.applications.filter(a => a.studentId === identity.id || member(store, a.companyId, true) && identity.role !== 'admin').map(a => a.studentId !== identity.id && a.status === 'withdrawn' ? { ...a, contact: '', resumeSnapshot: { ...a.resumeSnapshot, contact: '', file: null } } : a),
      savedIds: store.saved[identity.id] || [], hiddenIds: store.hidden[identity.id] || [], campaigns: store.campaigns.filter(c => all || ownCompany(c.companyId) || (!identity.premium && isLive(store, c.id) && !preferences(store).hiddenCompanyIds.includes(c.companyId))), orders: store.orders.filter(o => all || ownCompany(o.companyId)),
      events: [], metrics: store.campaigns.filter(c => all || ownCompany(c.companyId)).map(c => { const events = store.events.filter(e => e.campaignId === c.id); const reach = new Set(events.filter(e => e.type === 'impression').map(e => e.actorId)).size; const suppressed = reach < store.settings.minimumSegmentSize; return { campaignId: c.id, suppressed, impressions: suppressed ? null : events.filter(e => e.type === 'impression').length, clicks: suppressed ? null : events.filter(e => e.type === 'click').length, saves: suppressed ? null : events.filter(e => e.type === 'save').length, hides: suppressed ? null : events.filter(e => e.type === 'hide').length, reach: suppressed ? null : reach, applications: suppressed ? null : store.applications.filter(a => a.opportunityId === c.opportunityId && a.status !== 'withdrawn').length } }),
      members: store.members.filter(m => all || owner(store, m.companyId) || m.userId === identity.id), reports: store.reports.filter(r => all || r.actorId === identity.id), notifications: store.notifications.filter(n => n.userId === identity.id), audit: all ? store.audit : [], settings: store.settings, preferences: preferences(store) }
    result.resumeReview = store.resumeReviews?.[identity.id] || blankResumeReview()
    result.candidateAccess = verifiedEmployer
    result.resumeQueue = all ? Object.entries(store.resumeReviews || {}).filter(([, review]) => review.status === 'pending').map(([id, review]) => ({ resume: store.resumes[id], review })) : []
    if (identity.role === 'student' && !result.resumeReview.approvedResume) {
      result.companies = []; result.opportunities = []; result.campaigns = []
    }
    return clone(result)
  }
  const validateFile = (store: LocalCareerStore, file: CareerFile | null, kind: CareerFile['kind']) => { if (!file) return null; const canonical = store.files.find(f => f.id === file.id && f.ownerId === identity.id && f.kind === kind && f.path === file.path); if (!canonical) return fail('Прикріпи файл зі свого пристрою повторно.'); return clone(canonical) }
  const notify = (store: LocalCareerStore, userId: string, title: string, body: string) => { store.notifications.unshift({ id: crypto.randomUUID(), userId, title, body, read: false, createdAt: new Date().toISOString() }) }
  return {
    mode: 'local', async load() { const store = readStore(); if (role === 'student' && approvedStudent && seedApprovedStudentPreview(store)) writeStore(store); return snapshot(store) },
    async execute(command: WorkspaceCommand) {
      const store = readStore(); const now = new Date().toISOString()
      if (identity.role === 'student' && !store.resumeReviews?.[identity.id]?.approvedResume && ['saved.toggle','hidden.toggle','report.submit','event.record','entry.reserve'].includes(command.type)) fail('Спочатку дочекайся схвалення резюме.')
      switch (command.type) {
        case 'resume.save': {
          student(); const r = clone(command.resume), current = store.resumes[identity.id]
          const review = store.resumeReviews?.[identity.id] || blankResumeReview()
          if (review.status === 'pending') fail('Резюме на перевірці. Поверни його в чернетку.')
          if (r.version !== (current?.version || 0)) fail('Резюме вже змінилося. Онови сторінку.')
          required(r.fullName, 'Ім’я', 120); url(r.portfolioUrl); r.file = validateFile(store, r.file, 'resume')
          if ((r.credentials || []).length > 10) fail('Можна додати до 10 досягнень.')
          r.credentials = (r.credentials || []).map(c => { url(c.url); return { ...c, verified: false, file: validateFile(store, c.file, 'resume') } })
          if (r.file && r.credentials.some(c => c.file?.id === r.file?.id)) fail('Резюме і підтвердження мають бути окремими файлами.')
          r.visibility = 'private'; r.ownerId = identity.id; r.id = current?.id || crypto.randomUUID(); r.version = (current?.version || 0) + 1; r.updatedAt = now
          store.resumes[identity.id] = r; store.resumeReviews ||= {}
          store.resumeReviews[identity.id] = { ...review, status: 'draft', note: '', submittedAt: null }
          break
        }
        case 'resume.submit': {
          student(); const r = store.resumes[identity.id] || fail('Збережи резюме.')
          if (r.version !== command.expectedVersion) fail('Резюме змінилося. Онови сторінку.')
          const review = store.resumeReviews?.[identity.id] || blankResumeReview()

          if (resumeSubmissionIssues(r).length) fail('Заповни обов’язкові поля та підтвердження досягнень.')
          if ('discoverable' in command && typeof command.discoverable !== 'boolean') fail('Перевір налаштування видимості резюме.')
          store.resumeReviews ||= {}; store.resumeReviews[identity.id] = { ...review, status: 'approved', note: '', submittedAt: now, reviewedAt: null, approvedResume: clone(r), discoverable: command.discoverable ?? review.discoverable }
          break
        }
        case 'resume.withdraw': {
          student(); const r = store.resumes[identity.id], review = store.resumeReviews?.[identity.id] || fail('Резюме не знайдено.')
          if (!r || r.version !== command.expectedVersion || review?.status !== 'pending') fail('Статус резюме змінився.')
          review.status = 'draft'; review.submittedAt = null; break
        }
        case 'resume.visibility': {
          student(); const review = store.resumeReviews?.[identity.id] || fail('Резюме не знайдено.')
          if (!review?.approvedResume) fail('Спочатку потрібне схвалення резюме.')
          review.discoverable = command.visible === true; break
        }
        case 'resume.review': {
          admin(); const r = store.resumes[command.ownerId], review = store.resumeReviews?.[command.ownerId] || fail('Резюме не знайдено.')
          if (!r || r.version !== command.expectedVersion || review?.status !== 'pending') fail('Резюме вже змінилося.')
          if (command.status !== 'approved' && !command.note.trim()) fail('Напиши, що виправити.')
          if (command.status === 'approved') {
            if (resumeSubmissionIssues(r).length || (r.credentials || []).some(c => !command.verifiedCredentialIds.includes(c.id))) fail('Перевір усі додані підтвердження.')
            review.approvedResume = clone({ ...r, credentials: (r.credentials || []).map(c => ({ ...c, verified: true })) })
          }
          review.status = command.status; review.note = command.note.trim().slice(0, 2000); review.reviewedAt = now
          notify(store, command.ownerId, command.status === 'approved' ? 'Резюме схвалено' : 'Коментар до резюме', review.note || 'Відкрий можливості Xelay.'); break
        }
        case 'company.save': {
          if (identity.role === 'student') fail('Створи компанію з кабінету компанії.')
          const c = clone(command.company); c.kind ||= 'company'; if (!['company', 'school'].includes(c.kind)) fail('Оберіть тип організації.'); if (identity.role !== 'admin' && c.kind !== identity.role) fail('Тип організації має відповідати кабінету.'); const existing = store.companies.find(x => x.id === c.id)
          if (existing && !owner(store, c.id)) fail('Редагувати дані компанії може її власник.')
          if (existing && (existing.kind || 'company') !== c.kind) fail('Тип організації не можна змінити.'); if (existing?.status === 'pending') fail('Дочекайтеся рішення перевірки.'); c.verificationFile = validateFile(store, c.verificationFile || null, 'company'); required(c.name, 'Назва компанії', 160); required(c.contactName, 'Контактна особа', 120); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.contactEmail)) fail('Вкажи контактну пошту компанії.'); url(c.website); url(c.logo); if (!/^#[0-9a-f]{6}$/i.test(c.color)) fail('Оберіть колір компанії.')
          if (existing && c.revision !== existing.revision) fail('Матеріал уже змінився. Перезавантаж його.'); c.revision = (existing?.revision || 0) + 1; c.status = 'draft'; c.partner = existing?.partner || false; c.reviewNote = ''; c.ownerId = existing?.ownerId || identity.id; c.createdAt = existing?.createdAt || now
          if (existing) Object.assign(existing, c); else { store.companies.push(c); store.members.push({ id: crypto.randomUUID(), companyId: c.id, userId: identity.id, email: 'company@example.com', role: 'owner', status: 'accepted' }) }; break
        }
        case 'company.submit': { const c = company(store, command.id); if (!owner(store, c.id)) fail('Доступно власнику компанії.'); required(c.description, 'Про компанію'); required(c.legalName, 'Юридична назва'); required(c.registrationCode, 'Код реєстрації'); const issues = organizationVerificationIssues(c); if (issues.length) fail(issues.join(' ')); if (!['draft', 'changes', 'rejected'].includes(c.status)) fail('Заявку вже надіслано.'); c.revision += 1; c.status = 'pending'; c.reviewNote = ''; notify(store, LOCAL_ACTORS.admin.id, 'Нова компанія на перевірці', c.name); break }
        case 'company.review': { admin(); const c = company(store, command.id); if (command.status !== 'approved') required(command.note, 'Причина'); if (command.expectedRevision !== c.revision) fail('Матеріал змінився після відкриття. Переглянь актуальну версію.'); c.revision += 1; c.status = command.status; c.reviewNote = command.note.trim(); if (typeof command.partner === 'boolean') c.partner = command.partner; notify(store, c.ownerId, `Перевірка компанії «${c.name}»`, command.status === 'approved' ? 'Компанію схвалено. Можна подавати можливості.' : command.note); break }
        case 'company.invite': { if (!owner(store, command.companyId)) fail('Запрошувати команду може власник.'); const email = command.email.trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Вкажи коректну пошту.'); if (store.members.some(m => m.companyId === command.companyId && m.email === email && m.status !== 'revoked')) fail('Таке запрошення вже існує.'); const userId = email === 'student@example.com' ? LOCAL_ACTORS.student.id : email === 'company@example.com' ? LOCAL_ACTORS.company.id : ''; store.members.push({ id: crypto.randomUUID(), companyId: command.companyId, userId, email, role: command.role, status: 'pending' }); if (userId) notify(store, userId, 'Запрошення до команди компанії', `Компанія «${company(store, command.companyId).name}» запрошує тебе. Прийняти його можна в кабінеті компанії.`); break }
        case 'company.member': { const m = store.members.find(m => m.id === command.id) || fail('Запрошення не знайдено.'); if (m.role === 'owner') fail('Власника не можна видалити.'); if (command.status === 'accepted' ? m.userId !== identity.id || m.status !== 'pending' : !owner(store, m.companyId) && m.userId !== identity.id) fail('Немає доступу до цього запрошення.'); m.status = command.status; break }
        case 'opportunity.save': {
          const o = clone(command.opportunity); if (o.cover && !store.files.some(f => f.id === o.cover?.id && f.path === o.companyId + '/' + o.cover.id && f.mime.startsWith('image/'))) fail('Обкладинка належить іншій організації або відсутня.'); if (company(store, o.companyId).kind === 'school' ? !['course', 'event'].includes(o.kind) : !['job', 'internship', 'course', 'event'].includes(o.kind)) fail('Оберіть пропозицію для свого типу організації.'); const existing = store.opportunities.find(x => x.id === o.id); if (!member(store, o.companyId) || existing && existing.companyId !== o.companyId) fail('Немає права змінювати це оголошення.'); required(o.title, 'Назва', 180); required(o.summary, 'Короткий опис', 500); url(o.externalUrl); if (o.deadline && !validDate(o.deadline) || o.startsAt && !validDate(o.startsAt)) fail('Перевір дати.'); if (o.files.length > 5) fail('Можна прикріпити до 5 PDF-файлів.'); o.files.forEach(f => { if (!existing?.files.some(x => x.id === f.id)) validateFile(store, f, 'opportunity') }); if (existing && o.revision !== existing.revision) fail('Матеріал уже змінився. Перезавантаж його.'); if (existing && ['pending', 'closed'].includes(existing.status)) fail('Публікацію вже надіслано на перевірку або завершено.'); o.revision = (existing?.revision || 0) + 1; o.status = 'draft'; o.publisherPaused = false; o.reviewNote = ''; o.createdAt = existing?.createdAt || now; if (existing) Object.assign(existing, o); else store.opportunities.push(o); break
        }
        case 'opportunity.submit': { const o = opportunity(store, command.id); if (!member(store, o.companyId)) fail('Немає доступу.'); if (company(store, o.companyId).status !== 'approved') fail('Спочатку дочекайся перевірки компанії.'); required(o.description, 'Опис'); const issues = organizationOfferIssues(o); if (issues.length) fail(issues.join(' ')); if (o.applicationMode === 'external') required(o.externalUrl, 'Посилання для відгуку'); if (!['draft', 'changes', 'rejected'].includes(o.status)) fail('Оголошення вже на перевірці або опубліковане.'); o.revision += 1; o.status = 'pending'; notify(store, LOCAL_ACTORS.admin.id, 'Нова можливість на перевірці', o.title); break }
        case 'opportunity.availability': {
          const o = opportunity(store, command.id)
          if (!member(store, o.companyId)) fail('Немає права змінювати цю публікацію.')
          if (command.expectedRevision !== o.revision) fail('Матеріал змінився після відкриття. Переглянь актуальну версію.')
          const issue = opportunityAvailabilityIssue(o, company(store, o.companyId), command.action)
          if (issue) fail(issue)
          o.status = command.action === 'pause' ? 'paused' : command.action === 'resume' ? 'approved' : 'closed'
          o.publisherPaused = command.action === 'pause'; o.revision += 1
          break
        }
        case 'opportunity.review': { const o = opportunity(store, command.id); if (command.status === 'closed' || command.status === 'paused') { if (!member(store, o.companyId)) fail('Немає доступу.'); } else admin(); if (command.status === 'approved' && company(store, o.companyId).status !== 'approved') fail('Спочатку схвали компанію.'); if (command.status === 'changes' || command.status === 'rejected') required(command.note, 'Причина'); if (command.expectedRevision !== o.revision) fail('Матеріал змінився після відкриття. Переглянь актуальну версію.'); o.revision += 1; o.status = command.status; o.publisherPaused = false; o.reviewNote = command.note; notify(store, company(store, o.companyId).ownerId, 'Статус можливості оновлено', o.title + (command.note ? `: ${command.note}` : '')); break }
        case 'saved.toggle': { student(); opportunity(store, command.id); const list = store.saved[identity.id] ||= []; const index = list.indexOf(command.id); if (index >= 0) list.splice(index, 1); else list.push(command.id); break }
        case 'hidden.toggle': { student(); opportunity(store, command.id); const list = store.hidden[identity.id] ||= []; const index = list.indexOf(command.id); if (index >= 0) list.splice(index, 1); else list.push(command.id); break }
        case 'application.submit': {
          student(); const approvedResume = store.resumeReviews?.[identity.id]?.approvedResume || fail('Спочатку дочекайся схвалення резюме.'); if (command.resumeVersion !== undefined && command.resumeVersion !== approvedResume.version) fail('Схвалене резюме змінилося. Перевір його перед відгуком.'); if (!command.consent) fail('Підтвердь передачу резюме цій компанії.'); const o = opportunity(store, command.opportunityId); if (o.status !== 'approved' || company(store, o.companyId).status !== 'approved' || o.deadline && o.deadline < today()) fail('Прийом відгуків уже завершився.'); if (o.applicationMode !== 'internal') fail('Відгук на цю можливість подається на сайті компанії.'); const r = ['course', 'event'].includes(o.kind) ? { ...emptyResume(identity), fullName: approvedResume.fullName } : employerResume(approvedResume!, true); required(command.contact, 'Контакт', 300); if (store.applications.some(a => a.studentId === identity.id && a.opportunityId === o.id)) fail('Відгук на цю можливість уже існує. Переглянь його у «Мої відгуки».'); store.applications.push({ id: crypto.randomUUID(), opportunityId: o.id, opportunityTitle: o.title, companyId: o.companyId, studentId: identity.id, studentName: r.fullName, message: command.message.trim().slice(0, 5000), contact: command.contact.trim(), resumeShared: !['course', 'event'].includes(o.kind), resumeSnapshot: clone({ ...r, contact: command.contact.trim() }), status: 'sent', messages: [], createdAt: now, updatedAt: now }); notify(store, company(store, o.companyId).ownerId, 'Новий відгук', `${r.fullName} · ${o.title}`); break
        }
        case 'application.status': { const a = store.applications.find(a => a.id === command.id) || fail('Відгук не знайдено.'); if (command.status === 'withdrawn') { if (a.studentId !== identity.id) fail('Відкликати відгук може лише кандидат.') } else { if (!member(store, a.companyId, true) || identity.role === 'admin') fail('Немає доступу до відгуку.'); if (a.status === 'withdrawn' || a.status === 'completed') fail('Цей відгук завершено.'); if (command.status === 'sent') fail('Оберіть новий етап розгляду.'); } a.status = command.status; a.updatedAt = now; notify(store, a.studentId === identity.id ? company(store, a.companyId).ownerId : a.studentId, 'Статус відгуку оновлено', opportunity(store, a.opportunityId).title); break }
        case 'application.message': { const a = store.applications.find(a => a.id === command.id) || fail('Відгук не знайдено.'); if (identity.role === 'admin' || a.studentId !== identity.id && !member(store, a.companyId, true)) fail('Немає доступу до переписки.'); if (a.status === 'withdrawn' || a.status === 'completed') fail('Цей відгук завершено.'); a.messages.push({ id: crypto.randomUUID(), authorId: identity.id, authorName: identity.name, body: required(command.body, 'Повідомлення', 3000), createdAt: now }); a.updatedAt = now; notify(store, a.studentId === identity.id ? company(store, a.companyId).ownerId : a.studentId, 'Повідомлення щодо відгуку', opportunity(store, a.opportunityId).title); break }
        case 'report.submit': { student(); opportunity(store, command.opportunityId); store.reports.unshift({ id: crypto.randomUUID(), actorId: identity.id, opportunityId: command.opportunityId, reason: required(command.reason, 'Причина скарги', 2000), status: 'open', createdAt: now }); notify(store, LOCAL_ACTORS.admin.id, 'Скарга на можливість', opportunity(store, command.opportunityId).title); break }
        case 'report.resolve': { admin(); const r = store.reports.find(r => r.id === command.id) || fail('Скаргу не знайдено.'); r.status = 'resolved'; break }
        case 'campaign.save': { const c = clone(command.campaign); const existing = store.campaigns.find(x => x.id === c.id); if (!member(store, c.companyId) || existing && existing.companyId !== c.companyId) fail('Немає доступу до розміщення.'); required(c.title, 'Заголовок', 160); required(c.body, 'Опис', 1000); required(c.cta, 'Кнопка', 60); url(c.url); url(c.image); dates(c.startsAt, c.endsAt); if (!c.placements.length || c.placements.some(p => !['catalog', 'home', 'news', 'entry'].includes(p))) fail('Оберіть місце показу.'); if (c.opportunityId && opportunity(store, c.opportunityId).companyId !== c.companyId) fail('Можна просувати лише свою можливість.'); if (!Number.isInteger(c.frequencyDays) || c.frequencyDays < 1 || c.frequencyDays > 365) fail('Частота показів: від 1 до 365 днів.'); if (existing && c.revision !== existing.revision) fail('Матеріал уже змінився. Перезавантаж його.'); c.revision = (existing?.revision || 0) + 1; c.status = 'draft'; c.reviewNote = ''; c.createdAt = existing?.createdAt || now; if (existing) Object.assign(existing, c); else store.campaigns.push(c); break }
        case 'campaign.submit': { const c = campaign(store, command.id); if (!member(store, c.companyId)) fail('Немає доступу.'); if (company(store, c.companyId).status !== 'approved') fail('Компанія ще не пройшла перевірку.'); if (!c.opportunityId && !c.url) fail('Додай можливість або посилання для кнопки.'); if (!['draft', 'changes', 'rejected', 'paused'].includes(c.status)) fail('Розміщення вже надіслано.'); c.revision += 1; c.status = 'pending'; notify(store, LOCAL_ACTORS.admin.id, 'Нове розміщення на перевірці', c.title); break }
        case 'campaign.review': { const c = campaign(store, command.id); if (command.status === 'closed' || command.status === 'paused') { if (!member(store, c.companyId)) fail('Немає доступу.'); } else admin(); if (command.status === 'approved' && company(store, c.companyId).status !== 'approved') fail('Спочатку схвали компанію.'); if (command.status === 'changes' || command.status === 'rejected') required(command.note, 'Причина'); if (command.expectedRevision !== c.revision) fail('Матеріал змінився після відкриття. Переглянь актуальну версію.'); c.revision += 1; c.status = command.status; c.reviewNote = command.note; notify(store, company(store, c.companyId).ownerId, 'Статус розміщення оновлено', c.title + (command.note ? `: ${command.note}` : '')); break }
        case 'order.save': { admin(); const order = clone(command.order); const c = campaign(store, order.campaignId); if (c.companyId !== order.companyId) fail('Рахунок має належати компанії цього розміщення.'); if (!Number.isFinite(order.amount) || order.amount < 1 || order.amount > 149999 || Math.abs(Math.round(order.amount * 100) - order.amount * 100) > 0.000001) fail('Сума: від 1 до 149 999 грн, до двох знаків після коми.'); required(order.label, 'Призначення', 200); required(order.terms, 'Умови розміщення', 5000); dates(order.startsAt, order.endsAt); if (order.paymentMethod !== 'invoice') fail('Автоматична оплата ще не підключена. Використай погоджений рахунок.'); const existing = store.orders.find(o => o.id === order.id); if (existing && ['paid', 'refunded'].includes(existing.status)) fail('Оплачений рахунок не можна переписати.'); order.status = 'draft'; order.reference = ''; order.paidAt = null; order.createdAt = existing?.createdAt || now; if (existing) Object.assign(existing, order); else store.orders.push(order); break }
        case 'order.status': { admin(); const order = store.orders.find(o => o.id === command.id) || fail('Рахунок не знайдено.'); const allowed: Record<string, string[]> = { draft: ['awaiting_payment', 'cancelled'], awaiting_payment: ['paid', 'cancelled'], paid: ['refunded'], cancelled: [], refunded: [] }; if (!allowed[order.status]?.includes(command.status)) fail('Такий перехід статусу рахунку недоступний.'); if (command.status === 'paid' || command.status === 'refunded') required(command.reference, 'Підтвердження операції', 300); order.status = command.status; order.reference = command.reference.trim(); order.paidAt = command.status === 'paid' ? now : order.paidAt; notify(store, company(store, order.companyId).ownerId, 'Статус рахунку оновлено', order.label); break }
        case 'entry.reserve': { student(); const c = campaign(store, command.campaignId); if (identity.premium || !isLive(store, c.id) || !store.settings.entryEnabled || !c.placements.includes('entry')) fail('Екран при відкритті зараз вимкнений.'); const p = preferences(store); const days = Math.max(7, store.settings.entryFrequencyDays, c.frequencyDays); if (p.lastEntryAt && Date.now() - Date.parse(p.lastEntryAt) < days * 86400000) fail('Цей екран уже показувався нещодавно.'); store.preferencesByUser[identity.id] = { ...p, lastEntryAt: now }; (store.entryReservations ||= {})[identity.id] = { campaignId: c.id, expiresAt: Date.now() + 600000 }; break }
        case 'event.record': { student(); if (identity.premium || !isLive(store, command.campaignId)) fail('Розміщення зараз не показується.'); const c = campaign(store, command.campaignId); if (!c.placements.includes(command.placement) || command.placement === 'entry' && !store.settings.entryEnabled) fail('Це місце показу вимкнене.'); if (command.placement === 'entry' && (!store.entryReservations?.[identity.id] || store.entryReservations[identity.id].campaignId !== c.id || store.entryReservations[identity.id].expiresAt < Date.now())) fail('Показ завершився.'); if (!['impression', 'click', 'save', 'hide'].includes(command.event)) fail('Невідома подія.'); if (!store.events.some(e => e.actorId === identity.id && e.campaignId === c.id && e.type === command.event && e.placement === command.placement && e.createdAt.slice(0, 10) === now.slice(0, 10))) store.events.push({ id: crypto.randomUUID(), campaignId: c.id, actorId: identity.id, type: command.event, placement: command.placement, createdAt: now }); break }
        case 'notification.read': { const n = store.notifications.find(n => n.id === command.id && n.userId === identity.id) || fail('Повідомлення не знайдено.'); n.read = true; break }
        case 'preferences.save': { const p = clone(command.preferences); p.hiddenCompanyIds = p.hiddenCompanyIds.filter(id => store.companies.some(c => c.id === id)); if (p.lastEntryAt && !Number.isFinite(Date.parse(p.lastEntryAt))) fail('Некоректна дата показу.'); store.preferencesByUser[identity.id] = { ...p, lastEntryAt: preferences(store).lastEntryAt }; break }
        case 'settings.save': { admin(); const s = clone(command.settings); if (!Number.isInteger(s.entryFrequencyDays) || s.entryFrequencyDays < 7 || !Number.isInteger(s.promotedEvery) || s.promotedEvery < 8 || !Number.isInteger(s.minimumSegmentSize) || s.minimumSegmentSize < 30) fail('Мінімум: 7 днів між показами, 8 звичайних карток, 30 людей у сегменті.'); store.settings = s; break }
        default: fail('Невідома дія.')
      }
      if (!['event.record', 'saved.toggle', 'hidden.toggle', 'notification.read', 'preferences.save'].includes(command.type)) store.audit.unshift({ id: crypto.randomUUID(), actorId: identity.id, action: command.type, entityId: 'id' in command ? command.id : 'companyId' in command ? command.companyId : '', note: 'Локальна демонстраційна дія', createdAt: now })
      if (store.audit.length > 500) store.audit.length = 500
      writeStore(store)
      if (!storage && typeof localStorage !== 'undefined') closeLocalHighlights(localStorage, store.opportunities.filter(o => o.status === 'closed').map(o => o.id))
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('xelay-business-notifications-source-change'))
      return snapshot(store)
    },
    async uploadCover(file, companyId) {
      const store = readStore()
      if (company(store, companyId).ownerId !== identity.id && !store.members.some(m => m.companyId === companyId && m.userId === identity.id && m.status === 'accepted' && ['owner', 'editor'].includes(m.role))) fail('Обкладинку додає власник або редактор організації.')
      checkCoverFile(file)
      const id = crypto.randomUUID()
      const metadata: CareerFile = { id, name: file.name.slice(0, 160), ownerId: identity.id, kind: 'opportunity', mime: file.type, size: file.size, path: companyId + '/' + id }
      await storeFile(id, file); store.files.push(metadata); writeStore(store)
      return { id, name: metadata.name, companyId }
    },
    async coverUrl(cover) {
      const store = readStore(), registered = store.files.find(f => f.id === cover.id && f.path === cover.companyId + '/' + cover.id)
      const allowed = member(store, cover.companyId) || identity.role === 'admin' || store.opportunities.some(o => o.cover?.id === cover.id && o.status === 'approved' && company(store,o.companyId).status === 'approved' && store.resumeReviews?.[identity.id]?.approvedResume)
      if (!registered || !allowed) return fail('Обкладинка недоступна.')
      const blob = await storeFile(cover.id)
      if (!blob) return fail('Обкладинку не знайдено у цьому браузері.')
      return URL.createObjectURL(blob)
    },
    async upload(file, kind) {
      if (kind === 'resume') student(); else if (!readStore().members.some(m => m.userId === identity.id && m.status === 'accepted' && m.role !== 'recruiter') && identity.role !== 'admin') fail('Файли оголошень додає команда компанії.')
      if (file.size < 5 || file.size > 10 * 1024 * 1024 || !file.name.toLowerCase().endsWith('.pdf') || !['application/pdf', ''].includes(file.type)) fail('Додай PDF-файл розміром до 10 МБ.')
      const signature = new TextDecoder().decode(await file.slice(0, 5).arrayBuffer()); if (signature !== '%PDF-') fail('Цей файл не схожий на PDF.')
      const id = crypto.randomUUID(); const metadata: CareerFile = { id, ownerId: identity.id, kind, name: file.name.slice(0, 160), size: file.size, mime: 'application/pdf', path: `${identity.id}/${kind}/${id}.pdf` }
      await storeFile(id, file); const store = readStore(); store.files.push(metadata); writeStore(store); return metadata
    },
    async fileUrl(file) {
      const store = readStore(); const registered = store.files.find(f => f.id === file.id && f.path === file.path) || fail('Файл не знайдено.')
      const allowed = registered.ownerId === identity.id || (identity.role === 'admin' && registered.kind === 'resume' && Object.entries(store.resumeReviews || {}).some(([id, review]) => review.status === 'pending' && (store.resumes[id]?.file?.id === registered.id || store.resumes[id]?.credentials?.some(c => c.file?.id === registered.id)))) || store.applications.some(a => a.status !== 'withdrawn' && a.resumeSnapshot.file?.id === registered.id && member(store, a.companyId, true) && identity.role !== 'admin') || store.opportunities.some(o => o.files.some(f => f.id === registered.id) && (o.status === 'approved' && company(store, o.companyId).status === 'approved' || member(store, o.companyId)))
      if (!allowed) fail('Немає доступу до цього файлу.'); const blob = await storeFile(registered.id); if (!blob) return fail('Файл відсутній у цьому браузері. Додай його повторно.'); const objectUrl = URL.createObjectURL(blob); setTimeout(() => URL.revokeObjectURL(objectUrl), 60000); return objectUrl
    },
  }
}
