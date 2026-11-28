import type { CareerResume, ResumeReview, Company, Opportunity, WorkspaceActor, WorkspaceRole, WorkspaceSnapshot } from './types'
import { DEFAULT_SETTINGS, emptyResume } from './types'

export const LOCAL_WORKSPACE_KEY = 'xelay-opportunities-preview-v3'
export const LOCAL_APPROVED_STUDENT_ID = '10000000-0000-4000-8000-000000000009'
export const LOCAL_STUDENT_PROFILE = { name: 'Олександра Коваль', avatarUrl: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='20' fill='%23efdad1'/%3E%3Cpath d='M12 100v-18c0-20 76-20 76 0v18' fill='%2377314e'/%3E%3Cpath d='M27 45c-9-40 61-40 49 13l-5 19H25z' fill='%2336232b'/%3E%3Cpath d='M34 31q17 18 36 4v16c0 27-36 27-36 0z' fill='%23dbae93'/%3E%3C/svg%3E", education: 'КНУ імені Тараса Шевченка · Економічний факультет · бакалаврат · 2 курс', city: 'Київ', skills: ['Excel', 'Аналіз даних', 'Англійська B2'] }
export const LOCAL_ACTORS: Record<WorkspaceRole, WorkspaceActor> = {
  student: { id: '10000000-0000-4000-8000-000000000001', name: 'Олександра Коваль', role: 'student', companyIds: [], premium: false },
  company: { id: '10000000-0000-4000-8000-000000000002', name: 'Марія · команда Обрій', role: 'company', companyIds: [], premium: false },
  school: { id: '10000000-0000-4000-8000-000000000008', name: 'Ірина · школа Вектор', role: 'school', companyIds: [], premium: false },
  admin: { id: '10000000-0000-4000-8000-000000000003', name: 'Адміністратор Xelay', role: 'admin', companyIds: [], premium: false },
}
export interface LocalCareerStore extends Omit<WorkspaceSnapshot, 'actor' | 'resume' | 'candidateResumes' | 'savedIds' | 'hiddenIds' | 'preferences'> {
  resumeReviews?: Record<string, ResumeReview>; recruiterSubscriptions?: Array<{ companyId: string; status: 'paid' | 'refunded'; startsAt: string; endsAt: string }>;
  schema: 1; resumes: Record<string, CareerResume>; saved: Record<string, string[]>; hidden: Record<string, string[]>;
  preferencesByUser: Record<string, WorkspaceSnapshot['preferences']>; files: import('./types').CareerFile[];
  entryReservations?: Record<string, { campaignId: string; expiresAt: number }>;
}
export function demoDate(days: number) { const value = new Date(); value.setUTCDate(value.getUTCDate() + days); return value.toISOString().slice(0, 10) }
// A separate fictional student keeps the editable onboarding draft intact.
export function seedApprovedStudentPreview(store: LocalCareerStore): boolean {
  const id = LOCAL_APPROVED_STUDENT_ID
  let refreshed = false
  const shifts: Record<string, string> = {
    '30000000-0000-4000-8000-000000000001': 'Пн–Пт, 16:00–20:00',
    '30000000-0000-4000-8000-000000000002': 'Вт і Чт, 14:00–18:00',
    '30000000-0000-4000-8000-000000000004': '20 годин на тиждень, зміни за вибором',
  }
  for (const offer of store.opportunities) {
    if (offer.revision !== 1) continue
    if (!offer.schedule && shifts[offer.id]) { offer.schedule = shifts[offer.id]; refreshed = true }
    if (offer.id.endsWith('000000000008') && offer.title === 'Асистент проєктного менеджера' && offer.compensation === '15 000–20 000 грн') {
      offer.compensation = 'Ставку узгодимо на співбесіді'; refreshed = true
    }
  }
  if (store.resumes[id]) return refreshed
  const now = new Date().toISOString()
  const actor = { ...LOCAL_ACTORS.student, id }
  const resume: CareerResume = { ...emptyResume(actor), avatarUrl: LOCAL_STUDENT_PROFILE.avatarUrl, education: LOCAL_STUDENT_PROFILE.education, city: LOCAL_STUDENT_PROFILE.city, skills: [...LOCAL_STUDENT_PROFILE.skills],
    id: '40000000-0000-4000-8000-000000000009', fullName: actor.name, headline: 'Стажування в аналітиці',
    about: 'Навчаюся на економіці, працюю з таблицями та хочу спробувати аналітику в команді.',
    languages: 'Українська: вільно. Англійська: B2.', projects: 'Проаналізувала витрати студентської команди та підготувала звіт в Excel.',
    contact: 'student@example.test', availability: 'До 20 годин на тиждень', format: 'Гібридно',
    seeking: ['internship', 'course', 'event'], visibility: 'private', credentials: [], version: 1, updatedAt: now }
  store.resumes[id] = resume
  store.resumeReviews ||= {}
  store.resumeReviews[id] = { status: 'approved', note: '', submittedAt: now, reviewedAt: now, approvedResume: structuredClone(resume), discoverable: false }
  const visible = store.opportunities.filter(o => o.status === 'approved' && store.companies.some(c => c.id === o.companyId && c.status === 'approved'))
  store.saved[id] = visible.filter(o => o.kind === 'job' || o.kind === 'event').slice(0, 3).map(o => o.id)
  const examples = [visible.find(o => o.kind === 'internship'), visible.find(o => o.kind === 'course')].filter((o): o is Opportunity => Boolean(o))
  examples.forEach((offer, i) => {
    const company = store.companies.find(c => c.id === offer.companyId)!
    const course = offer.kind === 'course'
    store.applications.push({ id: '70000000-0000-4000-8000-' + String(20 + i).padStart(12, '0'), opportunityId: offer.id, companyId: company.id,
      studentId: id, studentName: resume.fullName, message: course ? 'Цікавить програма та записи занять.' : 'Хочу спробувати стажування. Чи можна поєднувати його з навчанням?',
      contact: resume.contact, resumeShared: !course, resumeSnapshot: course ? { ...emptyResume(actor), fullName: resume.fullName, contact: resume.contact } : structuredClone(resume),
      status: course ? 'sent' : 'invited', createdAt: now, updatedAt: now,
      messages: [{ id: crypto.randomUUID(), authorId: company.ownerId, authorName: company.contactName,
        body: course ? 'Вітаємо! Заняття двічі на тиждень, записи доступні після зустрічі.' : 'Вітаємо! Так, графік гнучкий. Запрошуємо на коротке знайомство з командою. Коли тобі зручно?', createdAt: now }] })
  })
  store.notifications.push({ id: crypto.randomUUID(), userId: id, title: 'Компанія відповіла на твій відгук', body: 'Приклад відповіді можна переглянути у розділі «Відгуки».', read: false, createdAt: now })
  return true
}
export function createCareerFixtures(): LocalCareerStore {
  const now = new Date().toISOString()
  const companies: Company[] = [
    { id: '20000000-0000-4000-8000-000000000001', ownerId: LOCAL_ACTORS.company.id, name: 'Обрій', tagline: 'Дані, що допомагають бізнесу зростати', description: 'Навчальна компанія для локального перегляду. Команда аналітики, фінансів і продукту, яка допомагає студентам отримати перший практичний досвід.', industry: 'Аналітика та фінанси', city: 'Київ', website: 'https://obriy.example', contactEmail: 'team@obriy.example', contactName: 'Марія', legalName: 'ТОВ «Обрій — приклад»', registrationCode: '00000000', logo: '', color: '#e3ecff', revision: 1, status: 'approved', partner: false, reviewNote: '', createdAt: now },
    { id: '20000000-0000-4000-8000-000000000002', ownerId: '10000000-0000-4000-8000-000000000004', name: 'Форма', tagline: 'Ідеї, які стають продуктами', description: 'Вигадана студія дизайну та маркетингу. Тут можна побачити, як виглядатиме сторінка роботодавця.', industry: 'Маркетинг і дизайн', city: 'Львів', website: 'https://forma.example', contactEmail: 'hello@forma.example', contactName: 'Андрій', legalName: 'ТОВ «Форма — приклад»', registrationCode: '00000001', logo: '', color: '#f1e7db', revision: 1, status: 'approved', partner: false, reviewNote: '', createdAt: now },
    { id: '20000000-0000-4000-8000-000000000003', ownerId: LOCAL_ACTORS.school.id, kind: 'school', name: 'Вектор', tagline: 'Перший крок до своєї кар’єри', description: 'Демонстраційний освітній простір. Заявка компанії очікує на перевірку адміністратором.', industry: 'Освіта', city: 'Київ', website: 'https://vector.example', contactEmail: 'team@vector.example', contactName: 'Марія', legalName: 'ТОВ «Вектор — приклад»', registrationCode: '00000002', logo: '', color: '#e5f0e9', revision: 1, status: 'approved', partner: false, reviewNote: '', createdAt: now },
  ]
  const specs: Array<[Opportunity['kind'], string, string, string, string, Opportunity['format'], string, string]> = [
    ['internship', 'Твій перший крок в аналітиці', 'Попрацюй з реальними задачами та ментором. Досвід не потрібен.', companies[0].id, 'Аналітика', 'hybrid', 'Оплачуване стажування', '8 000–12 000 грн'],
    ['job', 'Junior фінансовий аналітик', 'Долучайся до команди, що перетворює цифри на рішення.', companies[0].id, 'Фінанси', 'remote', 'Часткова зайнятість', '18 000–24 000 грн'],
    ['event', 'Як знайти першу роботу: відкрита зустріч', 'Практичні поради від команди рекрутингу та розбір резюме.', companies[1].id, 'Кар’єра', 'office', 'Одна зустріч', 'Участь безкоштовна'],
    ['internship', 'Стажування у маркетинговій команді', 'Дослідження аудиторії, контент і маленькі власні проєкти.', companies[1].id, 'Маркетинг', 'hybrid', '20 годин на тиждень', '10 000 грн'],
    ['course', 'Excel для економістів', 'Від базових формул до фінансової моделі на практиці.', companies[2].id, 'Аналітика', 'remote', '4 тижні', 'Безкоштовно'],
    ['scholarship', 'Конкурс студентських бізнес-ідей', 'Запропонуй ідею та отримай менторську підтримку для розвитку.', companies[0].id, 'Підприємництво', 'remote', 'Командний конкурс', 'Навчальна стипендія'],
    ['offer', 'Простір для твоєї студентської команди', 'Знижка на робочі місця для спільних проєктів.', companies[1].id, 'Для студентів', 'office', 'За домовленістю', 'Студентська пропозиція'],
    ['job', 'Асистент проєктного менеджера', 'Координуй невеликі задачі й навчайся планувати роботу команди.', companies[1].id, 'Менеджмент', 'hybrid', 'Часткова зайнятість', '15 000–20 000 грн'],
    ['event', 'День знайомства з командою Обрій', 'Побач, як проходить день аналітика, та постав свої запитання.', companies[0].id, 'Кар’єра', 'office', 'Одна зустріч', 'Безкоштовно'],
    ['course', 'Основи продуктового мислення', 'Навчальна чернетка, яку школа може надіслати на перевірку.', companies[2].id, 'Менеджмент', 'remote', '3 тижні', 'Безкоштовно'],
  ]
  const opportunities: Opportunity[] = specs.map((s, i) => ({ id: `30000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, kind: s[0], title: s[1], summary: s[2], companyId: s[3], direction: s[4], format: s[5], employment: s[6], compensation: s[7], description: `${s[2]}\n\nУ локальному прикладі всі компанії, оголошення та суми вигадані. На платформі тут буде повний опис можливості від перевіреної компанії.`, requirements: 'Зацікавленість у напрямі\nГотовність вчитися та працювати в команді\nБазові навички роботи з таблицями', benefits: 'Ментор і зрозумілі задачі\nГнучкий графік поруч із навчанням\nЗворотний зв’язок після кожного етапу', city: i % 3 === 0 ? 'Київ' : i % 3 === 1 ? 'Вся Україна' : 'Львів', paid: s[0] === 'job' || s[0] === 'internship' ? 'yes' : 'no', experience: 'Без досвіду', deadline: demoDate(30 + i), startsAt: demoDate(14 + i), syllabus: s[0] === 'course' ? 'Формули та очищення даних\nЗведені таблиці\nФінальна фінансова модель' : '', instructors: s[0] === 'course' ? 'Ірина — аналітикиня, 6 років практики' : '', schedule: s[0] === 'course' ? 'Вівторок і четвер, 18:00–19:30 · записи доступні' : '', applicationMode: 'internal', externalUrl: '', revision: 1, status: i === 9 ? 'draft' : 'approved', reviewNote: '', files: [], createdAt: now }))
  const candidate: CareerResume = { id: '40000000-0000-4000-8000-000000000001', ownerId: '10000000-0000-4000-8000-000000000005', fullName: 'Данило Левченко', headline: 'Шукаю стажування в аналітиці', about: 'Люблю знаходити закономірності в даних. Хочу застосувати знання з економіки на практиці.', education: 'Економічний факультет · бакалаврат · 2 курс', skills: ['Excel', 'SQL', 'Англійська B2'], languages: 'Українська — рідна\nАнглійська — B2', experience: 'Навчальні проєкти з аналізу даних', projects: 'Дослідження споживчих витрат студентів', city: 'Київ', format: 'Гібридний', availability: '20 годин на тиждень', salary: 'За домовленістю', portfolioUrl: '', contact: 'candidate@example.com', seeking: ['internship'], visibility: 'employers', file: null, version: 1, updatedAt: now }
  return { schema: 1, resumeReviews: {}, recruiterSubscriptions: [], companies, opportunities: opportunities.filter(o => ['job', 'internship', 'course', 'event'].includes(o.kind)), resumes: { [candidate.ownerId]: candidate }, saved: {}, hidden: {}, preferencesByUser: {}, files: [], applications: [{ id: '70000000-0000-4000-8000-000000000001', opportunityId: opportunities[0].id, companyId: companies[0].id, studentId: candidate.ownerId, studentName: candidate.fullName, message: 'Хочу розвиватися в аналітиці. Можу приділяти стажуванню 20 годин на тиждень.', contact: candidate.contact, resumeShared: true, resumeSnapshot: candidate, status: 'sent', messages: [], createdAt: now, updatedAt: now }], campaigns: [{ id: '50000000-0000-4000-8000-000000000001', companyId: companies[0].id, opportunityId: opportunities[0].id, title: 'Почни кар’єру з практики', body: 'Стажування в аналітиці з підтримкою ментора та гнучким графіком.', image: '', cta: 'Дізнатися більше', url: '', placements: ['catalog', 'home', 'news', 'entry'], universities: [], faculties: [], years: [], directions: [], startsAt: demoDate(-1), endsAt: demoDate(30), revision: 1, status: 'approved', reviewNote: '', frequencyDays: 7, createdAt: now }], orders: [{ id: '60000000-0000-4000-8000-000000000001', campaignId: '50000000-0000-4000-8000-000000000001', companyId: companies[0].id, label: 'Демонстраційне розміщення · 30 днів', amount: 1200, currency: 'UAH', status: 'paid', paymentMethod: 'invoice', reference: 'LOCAL-DEMO-ONLY', terms: 'Приклад для перегляду. Реальні ціни та строки погоджуються окремо. Жодних реальних платежів тут немає.', startsAt: demoDate(-1), endsAt: demoDate(30), createdAt: now, paidAt: now }], events: [], members: companies.filter(c => [LOCAL_ACTORS.company.id, LOCAL_ACTORS.school.id].includes(c.ownerId)).map(c => ({ id: crypto.randomUUID(), companyId: c.id, userId: c.ownerId, email: 'company@example.com', role: 'owner', status: 'accepted' })), reports: [], notifications: [{ id: crypto.randomUUID(), userId: LOCAL_ACTORS.student.id, title: 'Твоя кар’єра починається з тебе', body: 'Створи окреме резюме. Воно не змінює твій профіль Xelay і залишається приватним, доки ти не вирішиш інакше.', read: false, createdAt: now }], audit: [], settings: { ...DEFAULT_SETTINGS, enabled: true } }
}
