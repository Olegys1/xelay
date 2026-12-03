import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BadgeCheck, Check, CheckCircle2, ExternalLink, Eye, FileText, GraduationCap, Plus, Send, ShieldCheck, Trash2, Upload, Video } from 'lucide-react'
import { useOpportunities } from './OpportunitiesContext'
import { CareerModal, Field, dateLabel } from './shared'
import { emptyResume, KIND_LABELS } from '../../lib/opportunities/types'
import type { CareerResume, ResumeCredential, ResumeReviewItem } from '../../lib/opportunities/types'
import { blankResumeReview, RESUME_GUIDES, resumeChecklist, resumeSubmissionIssues, safeResumeUrl } from '../../lib/opportunities/resumeWorkflow'
import './StudentOpportunities.css'

const guideForStep = [2, 0, 1, 4, 3] as const
const guideExamples = [
  'Навчаюся на економіці. Працюю з Excel, аналізую дані в навчальних проєктах і шукаю стажування в аналітиці.',
  'КНУ імені Тараса Шевченка. Економіка, 2 курс. Excel: формули, зведені таблиці та діаграми.',
  'У командному проєкті зібрала дані про витрати, побудувала таблицю в Excel і підготувала висновки для презентації.',
  'Курс «Основи аналізу даних». Додай організатора, дату й посилання або PDF сертифіката.',
  'Перечитай опис, перевір контакт і відкрий попередній вигляд. Досвід роботи та сертифікати можна не додавати.',
]

function ResumeGuide({ step }: { step: number }) {
  const [expanded, setExpanded] = useState<number | null>(guideForStep[step])
  return <aside className="om-guide" aria-labelledby="resume-guide-title">
    <header className="om-guide-heading"><span className="op-eyebrow">ПОРАДИ Й ПРИКЛАДИ</span><h3 id="resume-guide-title">Гайд до резюме</h3><p>Читай під час заповнення. Поради для поточного розділу вже відкриті.</p></header>
    <div className="om-guide-list">{RESUME_GUIDES.map((tip, index) => <section key={tip.title} className={index === expanded ? 'is-open' : ''}>
      <h4><button type="button" aria-expanded={index === expanded} aria-controls={'resume-tip-' + index} onClick={() => setExpanded(index === expanded ? null : index)}><span>{String(index + 1).padStart(2, '0')}</span>{tip.title}<Plus size={15} /></button></h4>
      <div id={'resume-tip-' + index} hidden={index !== expanded} className="om-guide-tip"><p>{tip.text}</p><a href={tip.url} target="_blank" rel="noopener noreferrer">{tip.source}<ExternalLink size={12} /><span className="op-sr-only">, відкриється в новій вкладці</span></a></div>
    </section>)}</div>
    <div className="om-guide-example"><span>{step === 4 ? 'ПЕРЕД НАДСИЛАННЯМ' : 'ПРИКЛАД, АДАПТУЙ ПІД СЕБЕ'}</span><p>{guideExamples[step]}</p></div>
    <section className="om-video-placeholder" aria-label="Майбутній відеогайд Xelay"><div className="om-video-cover"><span>Xelay <span>GUIDE</span></span><Video size={25} /><strong>Твоє перше<br />резюме.</strong><small>ВІДЕО ГОТУЄТЬСЯ</small></div><h4>Покажемо на прикладі</h4><p>Тут з’явиться наш відеогайд. Поки всі поради доступні вище.</p></section>
  </aside>
}

export function ResumeDocument({ resume, evidence = false }: { resume: CareerResume; evidence?: boolean }) {
  const { fileUrl, toast } = useOpportunities()
  const openFile = async (file: NonNullable<ResumeCredential['file']>) => {
    try { const href = await fileUrl(file); const url = new URL(href, location.origin); if (url.origin !== location.origin && !['https:', 'blob:'].includes(url.protocol)) throw new Error('Документ недоступний.'); window.open(href, '_blank', 'noopener,noreferrer') }
    catch (error) { toast(error instanceof Error ? error.message : 'Документ недоступний.') }
  }
  return <article className="om-resume-paper">
    <header>{resume.avatarUrl && <img src={resume.avatarUrl} alt="" referrerPolicy="no-referrer" />}<div><h2>{resume.fullName}</h2><p>{resume.headline}</p><small>{resume.city} · {resume.format}</small></div></header>
    {[['Про себе', resume.about], ['Освіта', resume.education], ['Мови', resume.languages], ['Досвід', resume.experience], ['Проєкти', resume.projects], ['Коли зручно', resume.availability]].filter(([, text]) => Boolean(text)).map(([title, text]) => <section key={title}><h3>{title}</h3><p>{text}</p></section>)}
    <section><h3>Навички</h3><div className="om-skill-list">{resume.skills.map(skill => <span key={skill}>{skill}</span>)}</div></section>
    {(resume.credentials || []).length > 0 && <section><h3>Досягнення та сертифікати</h3>{resume.credentials!.map(item => <div className="om-proof-read" key={item.id}><strong>{item.title}</strong><p>{item.issuer}{item.issuedOn && ' · ' + item.issuedOn}</p>{item.verified && <small><BadgeCheck size={14} />Підтвердження переглянуто</small>}{item.description && <p>{item.description}</p>}{evidence && item.file && <button className="op-button op-button-secondary" onClick={() => void openFile(item.file!)}><FileText size={16} />{item.file.name}</button>}{evidence && safeResumeUrl(item.url) && <a href={safeResumeUrl(item.url)} target="_blank" rel="noopener noreferrer">Джерело підтвердження <ExternalLink size={14} /></a>}</div>)}</section>}
    {safeResumeUrl(resume.portfolioUrl) && <a href={safeResumeUrl(resume.portfolioUrl)} target="_blank" rel="noopener noreferrer">Портфоліо <ExternalLink size={14} /></a>}
    {evidence && resume.file && <button className="op-button op-button-secondary" onClick={() => void openFile(resume.file!)}><FileText size={16} />PDF резюме</button>}
    {resume.contact && <section><h3>Контакт</h3><p>{resume.contact}</p></section>}
  </article>
}

const steps = ['Про себе', 'Освіта й навички', 'Досвід і проєкти', 'Досягнення', 'Перевірка']
export function ResumeStudio() {
  const { data, execute, busy, upload, profileSeed, toast, setNavigationBlocked } = useOpportunities()
  const review = data.resumeReview || blankResumeReview()
  const [draft, setDraft] = useState<CareerResume>(() => data.resume || { ...emptyResume(data.actor), avatarUrl: profileSeed?.avatarUrl || '' })
  const [dirty, setDirty] = useState(false), [step, setStep] = useState(0), [preview, setPreview] = useState(false)
  const [uploading, setUploading] = useState(false), [error, setError] = useState(''), [consent, setConsent] = useState(false)
  const [discoveryRequested, setDiscoveryRequested] = useState(() => review.approvedResume ? review.discoverable : review.status === 'draft')
  const [skills, setSkills] = useState((data.resume?.skills || []).join(', '))
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (data.resume && !dirty) { setDraft(data.resume); setSkills(data.resume.skills.join(', ')) } }, [data.resume?.version, data.resume?.updatedAt, dirty])
  useEffect(() => { setNavigationBlocked(dirty || uploading); return () => setNavigationBlocked(false) }, [dirty, uploading, setNavigationBlocked])
  useEffect(() => { const warn = (event: BeforeUnloadEvent) => { if (dirty || uploading) { event.preventDefault(); event.returnValue = '' } }; window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn) }, [dirty, uploading])
  const patch = <K extends keyof CareerResume>(key: K, value: CareerResume[K]) => { setDraft(old => ({ ...old, [key]: value })); setDirty(true); setError('') }
  const normalized = { ...draft, skills: [...new Set(skills.split(',').map(s => s.trim()).filter(Boolean))] }
  const checklist = resumeChecklist(normalized), complete = checklist.filter(c => c.complete).length
  const pending = review.status === 'pending'
  const changeStep = (next: number) => { setStep(next); requestAnimationFrame(() => heading.current?.focus({ preventScroll: true })) }
  const save = async () => {
    if (!draft.fullName.trim()) { setError('Додай ім’я та прізвище.'); return }
    if (normalized.skills.length > 30 || normalized.skills.some(s => s.length > 80)) { setError('Можна додати до 30 навичок по 80 символів.'); return }
    if (draft.portfolioUrl && !safeResumeUrl(draft.portfolioUrl)) { setError('Перевір посилання на портфоліо: воно має починатися з https://.'); return }
    if (await execute({ type: 'resume.save', resume: normalized })) { setDirty(false); setError(''); toast('Чернетку збережено.') }
  }
  const submit = async () => {
    const issues = resumeSubmissionIssues(normalized)
    if (dirty || !data.resume) { setError('Спочатку збережи зміни.'); return }
    if (issues.length) { setError('Заверши розділи: ' + issues.join(', ') + '.'); return }
    if (!consent) { setError('Підтвердь, що дані правильні.'); return }
    if (await execute({ type: 'resume.submit', expectedVersion: data.resume.version, discoverable: review.approvedResume ? review.discoverable : discoveryRequested })) { setConsent(false); toast('Резюме готове. Можливості відкрито.') }
  }
  const updateCredential = (id: string, values: Partial<ResumeCredential>) => patch('credentials', (draft.credentials || []).map(c => c.id === id ? { ...c, ...values, verified: false } : c))
  const attach = async (file: File | undefined, id?: string) => {
    if (!file) return
    setUploading(true); setError('')
    try { const result = await upload(file, 'resume'); if (id) updateCredential(id, { file: result }); else patch('file', result) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Не вдалося прикріпити файл.') }
    finally { setUploading(false) }
  }
  return <div className="om-resume-studio">
    <div className="om-section-heading om-heading-row"><div><span className="op-eyebrow">ПРОФІЛЬ СТУДЕНТА</span><h2>Моє резюме<span className="om-title-dot">.</span></h2><p>Розкажи про себе. З прикладами й порадами буде простіше.</p></div><button className="op-button op-button-secondary" onClick={() => setPreview(true)}><Eye size={17} />Переглянути</button></div>
    {review.status !== 'draft' && <div className={'om-review-state om-review-' + review.status} role="status"><ShieldCheck size={23} /><div><strong>{({ pending: 'Резюме на перевірці', approved: 'Резюме готове', changes: 'Є коментар адміністрації', rejected: 'Потрібно доопрацювати резюме' })[review.status]}</strong><p>{review.note || (pending ? 'Адміністратор перевірить профіль і додані підтвердження. Рішення з’явиться тут.' : 'Можна переглядати пропозиції та відгукуватися.')}</p></div>{pending && <button className="op-button op-button-secondary" disabled={busy} onClick={() => void execute({ type: 'resume.withdraw', expectedVersion: draft.version })}>Повернути в чернетку</button>}</div>}
    <section className="om-visibility"><div><strong>Видимість для компаній</strong><p id="resume-discovery-explanation">{review.approvedResume ? 'Готове резюме бачать перевірені компанії з оплаченою підпискою, якщо цей перемикач увімкнений.' : 'Після натискання «Завершити резюме» профіль з’явиться в пошуку перевірених компаній з оплаченою підпискою. Можеш вимкнути це зараз.'} Контакт і документи не потрапляють у пошук. Вимкнення не видаляє вже надіслані відгуки.</p></div><label className="om-switch"><input type="checkbox" aria-label="Показувати резюме компаніям з оплаченою підпискою" aria-describedby="resume-discovery-explanation" checked={review.approvedResume ? review.discoverable : discoveryRequested} disabled={busy || pending} onChange={event => { if (review.approvedResume) void execute({ type: 'resume.visibility', visible: event.target.checked }); else setDiscoveryRequested(event.target.checked) }} /><span aria-hidden="true" /></label></section>
    <div className="om-studio-grid"><div className="om-resume-workbench"><div className="om-step-sidebar"><nav aria-label="Розділи резюме">{steps.map((name, i) => <button key={name} onClick={() => changeStep(i)} aria-current={step === i ? 'step' : undefined}><span>{String(i + 1).padStart(2, '0')}</span>{name}</button>)}</nav><div className="om-completeness"><div><strong>{complete} із {checklist.length}</strong><span>пунктів готові</span></div><progress max={checklist.length} value={complete} aria-label="Заповнення резюме" /></div></div>
    <section className="om-editor"><div className="om-editor-head"><span>КРОК {step + 1} / 5</span><h3 ref={heading} tabIndex={-1}>{steps[step]}</h3></div>
      <fieldset disabled={pending || busy || uploading} className="om-form-fields" key={step}>
      {step === 0 && <>
        <div className="om-avatar-field">{draft.avatarUrl ? <img src={draft.avatarUrl} alt="Твоє фото" referrerPolicy="no-referrer" /> : <span><GraduationCap size={30} /></span>}<div><strong>Фото з твого профілю Xelay</strong><p>Додається до резюме разом з ім’ям.</p>{profileSeed?.avatarUrl && profileSeed.avatarUrl !== draft.avatarUrl && <button type="button" className="om-link" onClick={() => patch('avatarUrl', profileSeed.avatarUrl || '')}>Взяти актуальне фото</button>}<a className="om-link" href="/profile" target="_blank" rel="noopener noreferrer">Налаштувати фото в профілі <ExternalLink size={13} /></a></div></div>
        <div className="op-form-grid"><Field label="Ім’я та прізвище *"><input maxLength={120} autoComplete="name" value={draft.fullName} onChange={e => patch('fullName', e.target.value)} /></Field><Field label="Цікавий напрям або посада *"><input maxLength={160} value={draft.headline} placeholder="Наприклад, стажування в аналітиці" onChange={e => patch('headline', e.target.value)} /></Field></div>
        <Field label="Про себе *" hint="Від 30 символів. Що вмієш, чим цікавишся і що хочеш спробувати."><textarea rows={4} maxLength={2500} value={draft.about} onChange={e => patch('about', e.target.value)} /></Field>
        <div className="op-form-grid"><Field label="Місто *"><input maxLength={120} value={draft.city} onChange={e => patch('city', e.target.value)} /></Field><Field label="Контакт для відгуків *" hint="Його побачить лише організація, якій ти сам надішлеш заявку."><input maxLength={240} value={draft.contact} placeholder="Email або Telegram" onChange={e => patch('contact', e.target.value)} /></Field></div>
        <div className="om-interests"><span>Мене цікавить *</span>{(['job', 'internship', 'course', 'event'] as const).map(kind => <label key={kind}><input type="checkbox" checked={draft.seeking.includes(kind)} onChange={e => patch('seeking', e.target.checked ? [...draft.seeking, kind] : draft.seeking.filter(k => k !== kind))} />{KIND_LABELS[kind]}</label>)}</div>
      </>}
      {step === 1 && <><Field label="Освіта *" hint="Університет, спеціальність і курс або роки навчання."><textarea rows={4} maxLength={3000} value={draft.education} onChange={e => patch('education', e.target.value)} /></Field>{profileSeed?.education && <button type="button" className="om-link" onClick={() => patch('education', profileSeed.education)}>Взяти освіту з профілю <ArrowRight size={15} /></button>}<Field label="Навички *" hint="Через кому. Вкажи те, що вже можеш застосувати."><input maxLength={2400} value={skills} placeholder="Excel, аналіз даних, презентації" onChange={e => { setSkills(e.target.value); setDirty(true) }} /></Field><Field label="Мови *"><input maxLength={1000} value={draft.languages} placeholder="Українська: вільно. Англійська: B1." onChange={e => patch('languages', e.target.value)} /></Field><p className="om-field-note">Краще кілька навичок із прикладами, ніж великий список, який не можеш пояснити.</p></>}
      {step === 2 && <><p className="om-field-note">Досвід роботи необов’язковий. Можеш описати навчальний проєкт, волонтерство чи власну ініціативу.</p><Field label="Досвід"><textarea rows={4} maxLength={5000} value={draft.experience} onChange={e => patch('experience', e.target.value)} /></Field><Field label="Проєкти"><textarea rows={4} maxLength={5000} placeholder="Що зробив, за що відповідав і чим усе завершилося" value={draft.projects} onChange={e => patch('projects', e.target.value)} /></Field><Field label="Портфоліо"><input type="url" maxLength={2000} value={draft.portfolioUrl} placeholder="https://" onChange={e => patch('portfolioUrl', e.target.value)} /></Field><div className="op-form-grid"><Field label="Формат роботи"><select value={draft.format} onChange={e => patch('format', e.target.value)}>{['Будь-який', 'Дистанційно', 'На місці', 'Гібридно'].map(v => <option key={v}>{v}</option>)}</select></Field><Field label="Коли зручно"><input maxLength={240} value={draft.availability} placeholder="Наприклад, до 20 годин на тиждень" onChange={e => patch('availability', e.target.value)} /></Field></div></>}
      {step === 3 && <><p className="om-field-note">Сертифікати необов’язкові. Якщо додаєш досягнення, прикріпи підтвердження або посилання на джерело. Файли перегляне тільки адміністрація.</p>{(draft.credentials || []).map((item, i) => <section className="om-proof-editor" key={item.id}><header><strong>Досягнення {i + 1}</strong><button className="op-icon-button" aria-label={'Прибрати досягнення ' + (i + 1)} onClick={() => patch('credentials', draft.credentials!.filter(c => c.id !== item.id))}><Trash2 size={16} /></button></header><Field label="Назва *"><input maxLength={180} value={item.title} onChange={e => updateCredential(item.id, { title: e.target.value })} /></Field><div className="op-form-grid"><Field label="Хто видав або підтверджує *"><input maxLength={180} value={item.issuer} onChange={e => updateCredential(item.id, { issuer: e.target.value })} /></Field><Field label="Дата"><input type="date" value={item.issuedOn} onChange={e => updateCredential(item.id, { issuedOn: e.target.value })} /></Field></div><Field label="Посилання на підтвердження"><input type="url" maxLength={2000} value={item.url} placeholder="https://" onChange={e => updateCredential(item.id, { url: e.target.value })} /></Field><label className="om-file-upload"><Upload size={18} /><span>{item.file ? item.file.name : 'Прикріпити PDF до 10 МБ'}</span><input type="file" accept=".pdf,application/pdf" onChange={e => void attach(e.target.files?.[0], item.id)} /></label>{item.file && <button className="om-link" onClick={() => updateCredential(item.id, { file: null })}>Прибрати файл</button>}</section>)}<button className="op-button op-button-secondary" disabled={(draft.credentials?.length || 0) >= 10} onClick={() => patch('credentials', [...(draft.credentials || []), { id: crypto.randomUUID(), title: '', issuer: '', issuedOn: '', description: '', url: '', file: null }])}><Plus size={17} />Додати досягнення</button><label className="om-file-upload"><FileText size={19} /><span>{draft.file?.name || 'Готове PDF резюме, якщо є'}<small>Необов’язково, до 10 МБ. Передається лише з твоїм відгуком на вакансію.</small></span><input type="file" accept=".pdf,application/pdf" onChange={e => void attach(e.target.files?.[0])} /></label>{draft.file && <button className="om-link" onClick={() => patch('file', null)}>Прибрати PDF резюме</button>}</>}
      {step === 4 && <><div className="om-checklist">{checklist.map(item => <div className={item.complete ? 'is-complete' : ''} key={item.key}>{item.complete ? <CheckCircle2 size={20} /> : <span className="om-check-empty" />}<span>{item.title}</span></div>)}</div><p className="om-field-note">Після підтвердження заповненого резюме одразу відкриються робота, стажування, курси та події.</p>{review.approvedResume && <p className="om-field-note">Доступ працює за попередньою версією, доки ти не підтвердиш зміни. Компанії не побачать цю чернетку.</p>}<label className="op-check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /><span>Підтверджую, що дані в резюме правильні.</span></label><button className="op-button om-submit" disabled={dirty || !data.resume || complete !== checklist.length || !consent} onClick={() => void submit()}><Send size={17} />Завершити резюме</button></>}
      </fieldset>
      {error && <p className="op-form-error" role="alert">{error}</p>}
      <footer className="om-editor-footer"><span role="status">{uploading ? 'Завантажуємо документ…' : dirty ? 'Є незбережені зміни' : data.resume ? 'Збережено ' + dateLabel(data.resume.updatedAt) : 'Чернетку ще не збережено'}</span><button className="op-button op-button-secondary" disabled={busy || uploading || pending} onClick={() => void save()}><Check size={16} />Зберегти чернетку</button></footer>
      <div className="om-step-controls"><button className="om-link" disabled={step === 0} onClick={() => changeStep(step - 1)}><ArrowLeft size={16} />Назад</button><button className="om-link" disabled={step === 4} onClick={() => changeStep(step + 1)}>Далі<ArrowRight size={16} /></button></div>
    </section></div><ResumeGuide key={step} step={step} /></div>
    {preview && <CareerModal portal title="Попередній вигляд" description="Чернетка. Видимість у пошуку компаній визначає перемикач у формі резюме." wide onClose={() => setPreview(false)}><ResumeDocument resume={normalized} evidence /></CareerModal>}
  </div>
}

export function ResumeModeration() {
  const { data, busy, execute, toast } = useOpportunities()
  const [item, setItem] = useState<ResumeReviewItem | null>(null), [note, setNote] = useState(''), [checked, setChecked] = useState<string[]>([])
  const pending = (data.resumeQueue || []).filter(row => row.review.status === 'pending')
  const open = (row: ResumeReviewItem) => { setItem(row); setNote(''); setChecked([]) }
  const decide = async (status: 'approved' | 'changes' | 'rejected') => {
    if (!item || status !== 'approved' && !note.trim()) { toast('Напиши, що саме потрібно виправити.'); return }
    if (await execute({ type: 'resume.review', ownerId: item.resume.ownerId, expectedVersion: item.resume.version, status, note, verifiedCredentialIds: checked })) { setItem(null); toast('Рішення збережено.') }
  }
  return <section className="om-moderation"><div className="om-section-heading"><span className="op-eyebrow">СТУДЕНТСЬКІ РЕЗЮМЕ</span><h2>На перевірці <span>{pending.length}</span></h2><p>Перевір заповнення та підтвердження. Досвід роботи й сертифікати не є умовою допуску.</p></div>{pending.length ? pending.map(row => <button className="om-review-row" key={row.resume.ownerId} onClick={() => open(row)}><span className="om-review-avatar">{row.resume.avatarUrl ? <img src={row.resume.avatarUrl} alt="" referrerPolicy="no-referrer" /> : <GraduationCap size={22} />}</span><span><strong>{row.resume.fullName}</strong><small>{row.resume.headline}</small></span><span>{(row.resume.credentials || []).length} підтверджень</span><ArrowRight size={18} /></button>) : <p className="om-field-note">Нових резюме немає.</p>}
    {item && <CareerModal portal title="Перевірка резюме" description={'Версія ' + item.resume.version + '. Рішення приймає адміністратор.'} wide onClose={() => setItem(null)}><ResumeDocument resume={item.resume} evidence />{(item.resume.credentials || []).map(c => <label key={c.id} className="op-check"><input type="checkbox" checked={checked.includes(c.id)} onChange={e => setChecked(e.target.checked ? [...checked, c.id] : checked.filter(id => id !== c.id))} /><span>Переглянув підтвердження: {c.title}</span></label>)}<Field label="Коментар студенту"><textarea rows={3} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} /></Field><div className="op-modal-actions om-review-actions"><button className="op-button op-button-secondary" disabled={busy || !note.trim()} onClick={() => void decide('changes')}>На доопрацювання</button><button className="op-button" disabled={busy || checked.length !== (item.resume.credentials || []).length} onClick={() => void decide('approved')}><ShieldCheck size={17} />Схвалити</button></div></CareerModal>}
  </section>
}
