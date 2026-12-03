import { createCareerFixtures, LOCAL_ACTORS, LOCAL_WORKSPACE_KEY, type LocalCareerStore } from '../opportunities/fixtures'
import { emptyResume, type ApplicationStatus, type CareerApplication, type Opportunity } from '../opportunities/types'

/** Explicitly synthetic browser-only examples. Never called by a production repository. */
export function ensureBusinessPreviewExamples(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage, now = Date.now()): void {
  let store: LocalCareerStore
  try {
    const raw = storage.getItem(LOCAL_WORKSPACE_KEY)
    store = raw ? JSON.parse(raw) : createCareerFixtures()
    if (store.schema !== 1 || !Array.isArray(store.applications) || !Array.isArray(store.companies) || !Array.isArray(store.opportunities)) return
    const company = store.companies.find(item => item.id === '20000000-0000-4000-8000-000000000001' && item.ownerId === LOCAL_ACTORS.company.id)
    const school = store.companies.find(item => item.id === '20000000-0000-4000-8000-000000000003' && item.ownerId === LOCAL_ACTORS.school.id)
    const jobs = store.opportunities.filter(item => item.companyId === company?.id && ['job', 'internship'].includes(item.kind) && item.status === 'approved')
    const course = store.opportunities.find(item => item.companyId === school?.id && item.kind === 'course' && item.status === 'approved')
    const iso = (time: number) => new Date(time).toISOString()
    let added = false
    const append = (number: number, offer: Opportunity | undefined, name: string, status: ApplicationStatus, days: number, question: string, reply?: string, followup?: string) => {
      if (!offer) return
      const id = `72000000-0000-4000-8000-${String(number).padStart(12, '0')}`
      if (store.applications.some(application => application.id === id)) return
      const organization = store.companies.find(item => item.id === offer.companyId)!
      const studentId = `12000000-0000-4000-8000-${String(number).padStart(12, '0')}`
      const actor = { ...LOCAL_ACTORS.student, id: studentId, name }
      const createdAt = now - days * 86_400_000
      const contact = `student${number}@example.test`
      const shared = offer.kind !== 'course' && offer.kind !== 'event'
      const resume = { ...emptyResume(actor), id: `42000000-0000-4000-8000-${String(number).padStart(12, '0')}`, fullName: name, contact, updatedAt: iso(createdAt), version: 1,
        ...(shared ? { headline: 'Шукаю перший досвід в аналітиці', about: 'Це вигаданий профіль для перевірки кабінету. Працюю з таблицями та навчаюся аналізувати дані.', education: 'Економіка, бакалаврат', skills: ['Excel', 'Англійська B2'], projects: 'Навчальний звіт про витрати студентської команди.' } : {}) }
      const messages: CareerApplication['messages'] = []
      if (reply) messages.push({ id: `${id}-reply`, authorId: organization.ownerId, authorName: organization.contactName || 'Команда', body: reply, createdAt: iso(createdAt + 40 * 60_000) })
      if (followup) messages.push({ id: `${id}-followup`, authorId: studentId, authorName: name, body: followup, createdAt: iso(createdAt + 70 * 60_000) })
      store.applications.push({ id, opportunityId: offer.id, companyId: offer.companyId, studentId, studentName: name, message: question, contact, resumeShared: shared, resumeSnapshot: resume, status, messages, createdAt: iso(createdAt), updatedAt: messages.slice(-1)[0]?.createdAt || iso(createdAt) })
      added = true
    }
    append(101, jobs[0], 'Софія Кравець', 'reviewing', 3, 'Вітаю! Цікавить стажування. Чи можна працювати після 15:00?', 'Так, можемо обговорити другу половину дня. Розкажіть, з якими таблицями вже працювали.', 'Робила фінансову модель для навчального проєкту. Можу показати її на знайомстві.')
    append(102, jobs[1] || jobs[0], 'Назар Мартиненко', 'invited', 8, 'Маю досвід у навчальній команді та хочу спробувати аналітику.', 'Дякуємо за заявку. Запрошуємо на коротку зустріч у четвер о 16:00.')
    append(103, course, 'Марта Савчук', 'sent', 1, 'Підкажіть, будь ласка, чи залишаться записи після завершення курсу?')
    append(104, course, 'Денис Романюк', 'invited', 4, 'Хочу приєднатися до навчання. Чи потрібні вже знання формул?', 'Почнемо з основ. Можна прийти без досвіду, а перше завдання допоможе визначити ваш рівень.', 'Дякую! Тоді надішліть, будь ласка, деталі старту.')
    append(105, course, 'Ірина Петренко', 'completed', 12, 'Цікавить курс і можливість отримувати відгук на домашні завдання.', 'Так, викладач перевіряє практичні роботи та пояснює помилки.', 'Дякую, усі умови зрозумілі.')
    if (added || !storage.getItem(LOCAL_WORKSPACE_KEY)) storage.setItem(LOCAL_WORKSPACE_KEY, JSON.stringify(store))
  } catch { /* Existing user data is never replaced when storage is unavailable or invalid. */ }
}
