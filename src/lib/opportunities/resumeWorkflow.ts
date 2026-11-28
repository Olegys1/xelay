import type { CareerResume, ResumeReview } from './types'

export const blankResumeReview = (): ResumeReview => ({
  status: 'draft', note: '', submittedAt: null, reviewedAt: null, approvedResume: null, discoverable: false,
})
export const resumeApproved = (review?: ResumeReview) => Boolean(review?.approvedResume)
export function safeResumeUrl(value: string): string {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : '' } catch { return '' }
}
/** Completeness only. This is not a candidate score or an automatic approval. */
export function resumeChecklist(resume: CareerResume) {
  return [
    { key: 'identity', title: 'Ім’я, фото та напрям', complete: resume.fullName.trim().length >= 2 && Boolean(resume.avatarUrl) && resume.headline.trim().length >= 3 },
    { key: 'education', title: 'Про себе та освіта', complete: resume.about.trim().length >= 30 && resume.education.trim().length >= 8 },
    { key: 'skills', title: 'Навички й мови', complete: resume.skills.length > 0 && resume.languages.trim().length >= 2 },
    { key: 'contact', title: 'Місто, інтереси та контакт', complete: resume.city.trim().length >= 2 && resume.seeking.length > 0 && resume.contact.trim().length >= 4 },
    { key: 'proof', title: 'Підтвердження доданих досягнень', complete: (resume.credentials || []).every(c => c.title.trim().length >= 2 && c.issuer.trim().length >= 2 && Boolean(c.file || safeResumeUrl(c.url))) },
  ]
}
export function resumeSubmissionIssues(resume: CareerResume): string[] {
  return resumeChecklist(resume).filter(item => !item.complete).map(item => item.title)
}
export function employerResume(resume: CareerResume, application = false): CareerResume {
  return { ...resume, visibility: application ? 'private' : 'employers', contact: application ? resume.contact : '', file: application ? resume.file : null,
    credentials: (resume.credentials || []).map(c => ({ ...c, file: null, url: '' })) }
}

// Short original summaries. Sources are visible beside each tip, never implied endorsements.
export const RESUME_GUIDES = [
  { title: 'Почни з того, що вже робив', text: 'Навчальний проєкт, волонтерство чи студентська команда можуть показати твої навички. Опиши свою роль і результат.', source: 'UC Berkeley', url: 'https://www.career.berkeley.edu/prepare-for-success/resumes/sample-resumes/' },
  { title: 'Покажи свій внесок', text: 'Напиши, що саме ти зробив, якими інструментами користувався і який результат отримав. Додавай цифри, якщо можеш їх підтвердити.', source: 'UC Berkeley', url: 'https://www.career.berkeley.edu/prepare-for-success/resumes/' },
  { title: 'Підлаштуй резюме під вакансію', text: 'Прочитай вимоги й виділи доречні навички та приклади. У короткому описі поясни, чим цікавий саме цей напрям.', source: 'Europass', url: 'https://europass.europa.eu/en/create-europass-cv' },
  { title: 'Допоможи швидко прочитати', text: 'Короткі речення, зрозумілі назви розділів і найновіший досвід на початку. Перед подачею перевір текст і контакти.', source: 'Europass', url: 'https://europass.europa.eu/en/create-europass-cv' },
  { title: 'Залиш особисте приватним', text: 'У резюме не потрібні домашня адреса, документи, дані про здоров’я або переконання. Додавай лише те, що стосується навчання та роботи.', source: 'Europass', url: 'https://europass.europa.eu/en/faq?page=2&title=' },
] as const
