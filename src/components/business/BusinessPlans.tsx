import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, CheckCircle2, Clock3, FileText, MessageSquare, Send, ShieldCheck, Sparkles } from 'lucide-react'
import { BUSINESS_KIND_LABELS, BUSINESS_PLANS, plansForKind, type BusinessKind } from '../../lib/business/plans'
import { createLocalPackageRepository, type CustomPackage, type PackageStore, type PackageTerms } from '../../lib/business/customOffers'
import './BusinessPlans.css'

const money = (minor: number) => new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH', maximumFractionDigits: 2 }).format(minor / 100)
const date = (value: string) => new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value))
const dateTime = (value: string) => new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(new Date(value))
const localInputDateTime = (value: string) => { const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '' }
const emptyStore = (): PackageStore => ({ schema: 1, requests: [], packages: [], orders: [] })
const defaultTerms = (): PackageTerms => ({ title: 'Індивідуальний пакет', amountMinor: 300000, days: 30, activeOffers: 10, seats: 5, candidateSearch: false, commissionBps: 0, details: '', expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() })

/** Local development surface. Never mount this repository-backed component in production. */
export function BusinessPlans({ kind = 'company', admin = false, organizationId, promotionOnly = false, promotionTarget }: { kind?: BusinessKind; admin?: boolean; organizationId?: string; promotionOnly?: boolean; promotionTarget?: string }) {
  const identity = organizationId || `business-${kind}`
  const repository = useMemo(() => createLocalPackageRepository(localStorage, { id: admin ? 'business-preview-admin' : identity, admin }), [identity, admin])
  const [data, setData] = useState<PackageStore>(emptyStore)
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [requestOpen, setRequestOpen] = useState(promotionOnly)
  const [message, setMessage] = useState('')
  const draftKey = `xelay.business.package-request.${identity}.${promotionOnly ? "promotion" : "workspace"}`
  useEffect(() => { try { setData(repository.load()); setMessage(localStorage.getItem(draftKey) || ''); setError('') } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не вдалося відкрити умови.') } }, [repository, draftKey])
  useEffect(() => { const reload = () => { try { setData(repository.load()) } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не вдалося оновити умови.') } }; window.addEventListener('storage', reload); return () => window.removeEventListener('storage', reload) }, [repository])
  function run(action: () => unknown, success: string) {
    try { action(); setData(repository.load()); setError(''); setNotice(success) } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не вдалося зберегти зміни.'); setNotice('') }
  }
  const plans = plansForKind(kind)
  const requestIds = new Set(data.requests.filter(r => !promotionOnly || r.purpose === "promotion").map(r => r.id))
  const visibleRequests = data.requests.filter(r => requestIds.has(r.id))
  const visiblePackages = data.packages.filter(p => requestIds.has(p.requestId))
  const visibleOrders = data.orders.filter(o => !promotionOnly || visiblePackages.some(p => p.id === o.packageId))
  return <section className="bp-workspace" aria-label={admin ? 'Індивідуальні пропозиції клієнтам' : 'Тарифи та індивідуальні умови'}>
    <header className="bp-heading"><div><span className="bp-eyebrow">{admin ? 'РОБОТА З КЛІЄНТАМИ' : promotionOnly ? 'ПРОСУВАННЯ ЗА ВАШИМИ УМОВАМИ' : 'ТАРИФ І ОПЛАТИ'}</span><h1>{admin ? 'Індивідуальні умови' : promotionOnly ? 'Ваш рекламний пакет' : kind === 'tutor' ? 'Більше часу викладати.' : 'Місце для вашого зростання.'}</h1><p>{admin ? 'Підготуйте пропозицію у відповідь на запит. Клієнт перегляне її та прийме умови у своєму кабінеті.' : promotionOnly ? 'Вкажіть оголошення, бюджет, аудиторію та бажані дати. Адміністратор запропонує місця показу, строк і ціну. Ви переглянете їх до оплати.' : kind === 'company' ? 'Оберіть масштаб наступного набору. Всі відгуки й розмови залишаються у вашому кабінеті.' : kind === 'tutor' ? 'Створіть профіль без абонплати. Xelay отримує 15% лише за проведене заняття.' : 'Покажіть студентам ваш наступний набір або подію. Умови розміщення відомі заздалегідь.'}</p></div><div className="bp-local"><ShieldCheck size={16} /> Локальна версія · без списань</div></header>
    {error && <div className="bp-feedback bp-error" role="alert">{error}</div>}
    {notice && <div className="bp-feedback" role="status"><CheckCircle2 size={18} />{notice}</div>}
    {!admin && <>
      {!promotionOnly && <div className={`bp-plans ${plans.length === 1 ? 'bp-single' : ''}`}>
        {plans.map((plan, index) => {
          const requested = data.orders.some(order => order.planId === plan.id)
          return <article className={`bp-plan ${index === 1 ? 'bp-featured' : ''}`} key={plan.id} style={{ animationDelay: `${index * 70}ms` }}>
            <div className="bp-plan-top"><span className="bp-plan-name">{plan.title}</span>{index === 1 && <span className="bp-recommendation">Для команди</span>}</div>
            <div className="bp-price">{plan.pricePending ? <span>Ціну погоджуємо</span> : <>{plan.price.toLocaleString('uk-UA')}<span>грн</span></>}</div><p className="bp-period">{plan.kind === 'tutor' ? 'за створення та розміщення профілю' : 'за 30 днів'}</p>
            <ul>{plan.features.map(feature => <li key={feature}><Check size={16} aria-hidden="true" />{feature}</li>)}</ul>
            {plan.kind === 'tutor' ? <div className="bp-free-note"><ShieldCheck size={17} /> Профіль відкриється після перевірки</div> : <button className={`bp-button ${index === 1 ? 'bp-primary' : ''}`} onClick={() => run(() => repository.selectPlan(plan.id), 'Вибір збережено. Оплату в локальній версії ще не підключено. Доступ не змінено.')} disabled={requested || plan.pricePending}>{plan.pricePending ? 'Ціна ще не погоджена' : requested ? 'Вибір збережено' : 'Обрати пакет'}{!requested && !plan.pricePending && <ArrowRight size={16} />}</button>}
          </article>
        })}
      </div>}
      {!promotionOnly && <div className="bp-custom-intro"><div className="bp-custom-icon"><Sparkles size={23} /></div><div><h2>Потрібно більше можливостей?</h2><p>Кілька команд, великий набір чи особливий формат роботи. Розкажіть про вашу задачу — погодимо окремі умови.</p></div><button className="bp-button" onClick={() => setRequestOpen(!requestOpen)} aria-expanded={requestOpen} aria-controls="bp-request-form">Індивідуальні умови<ArrowRight size={16} /></button></div>}
      {requestOpen && <form className="bp-request-form" id="bp-request-form" onSubmit={event => { event.preventDefault(); run(() => { repository.request(kind, promotionOnly ? `ПРОСУВАННЯ. ${promotionTarget ? `Оголошення: ${promotionTarget}. ` : ""}${message}` : message, promotionOnly ? "promotion" : "workspace"); localStorage.removeItem(draftKey); setMessage(''); setRequestOpen(false) }, 'Запит збережено. Адміністратор може підготувати пропозицію в цій локальній версії.') }}>
        <label htmlFor="bp-request-message">{promotionOnly ? "Яке просування вам потрібне?" : "Що ви плануєте?"}</label>{promotionOnly && promotionTarget && <p>Оголошення: <strong>{promotionTarget}</strong></p>}<textarea id="bp-request-message" value={message} minLength={20} maxLength={3000} required rows={4} placeholder={promotionOnly ? "Наприклад, курс з аналітики для початківців. Набір до 20 грудня. Потрібні ТОП і вітрина на 10 днів, бюджет до 500 грн." : "Наприклад, три відділи, дванадцять стажувань та спільний доступ для шести менеджерів."} onChange={event => { const value = event.target.value; setMessage(value); try { localStorage.setItem(draftKey, value) } catch { setError('Не вдалося зберегти чернетку на цьому пристрої.') } }} />
        <div className="bp-form-bottom"><span>Чернетка зберігається на цьому пристрої</span><button className="bp-button bp-primary" type="submit"><Send size={16} />Надіслати запит</button></div>
      </form>}
    </>}
    {admin ? <AdminPackages data={data} repository={repository} run={run} /> : <>
      {visibleRequests.length > 0 && <section className="bp-section"><h2>Ваші запити</h2><div className="bp-request-list">{visibleRequests.map(request => <article key={request.id}><MessageSquare size={18} /><div><strong>{request.purpose === "promotion" ? "Індивідуальне просування" : BUSINESS_KIND_LABELS[request.kind]}</strong><p>{request.message}</p><small>{date(request.createdAt)}</small></div><span className="bp-status">{data.packages.some(pkg => pkg.requestId === request.id) ? 'Є пропозиція' : 'Очікує відповіді'}</span></article>)}</div></section>}
      {visiblePackages.length > 0 && <section className="bp-section"><h2>Пропозиції для вас</h2><div className="bp-offer-list">{visiblePackages.map(pkg => <PackageCard key={pkg.id} pkg={pkg} promotion={data.requests.find(r=>r.id===pkg.requestId)?.purpose==='promotion'}>{pkg.status === 'sent' && Date.parse(pkg.terms.expiresAt) > Date.now() && <div className="bp-offer-actions"><button className="bp-button bp-primary" onClick={() => run(() => repository.respond(pkg.id, pkg.revision, true), 'Умови прийнято та збережено. Пакет очікує оплати, доступ ще не активовано.')}>Прийняти умови<Check size={16} /></button><button className="bp-button" onClick={() => run(() => repository.respond(pkg.id, pkg.revision, false), 'Пропозицію відхилено. Ви можете надіслати новий запит.')}>Відхилити</button></div>}</PackageCard>)}</div></section>}
      {visibleOrders.length > 0 && <section className="bp-section"><h2>Очікують оплати</h2><p className="bp-section-note">Це збережений вибір, а не активна підписка. Платіжний сервіс у цій локальній версії не підключено.</p><div className="bp-order-list">{visibleOrders.map(order => <article key={order.id}><div className="bp-order-icon"><FileText size={20} /></div><div><strong>{order.terms?.title || BUSINESS_PLANS.find(plan => plan.id === order.planId)?.title || 'Пакет'}</strong><small>{date(order.createdAt)}</small></div><strong>{money(order.amountMinor)}</strong><span className="bp-status"><Clock3 size={14} />Очікує оплати</span></article>)}</div></section>}
    </>}
    {promotionOnly && !requestOpen && <button className="bp-button" onClick={()=>setRequestOpen(true)}>Новий запит на просування<ArrowRight size={16}/></button>}
    <footer className="bp-footer"><ShieldCheck size={16} /><p>Після завершення тарифу історія заявок і повідомлень зберігається. Персональні дані студентів доступні лише за їхніми налаштуваннями видимості.</p></footer>
  </section>
}

function PackageCard({ pkg, children, promotion = false }: { pkg: CustomPackage; children?: React.ReactNode; promotion?: boolean }) {
  const terms = pkg.acceptedTerms || pkg.terms
  const status = pkg.status === 'sent' && Date.parse(terms.expiresAt) <= Date.now() ? 'Строк минув' : ({ draft: 'Чернетка', sent: 'Очікує рішення', accepted: 'Прийнято · очікує оплати', declined: 'Відхилено' }[pkg.status])
  return <article className="bp-offer"><div className="bp-offer-top"><span className="bp-status">{status}</span><span>Версія {pkg.revision}</span></div><h3>{terms.title}</h3><div className="bp-offer-price">{money(terms.amountMinor)} <small>/ {terms.days} днів</small></div><p className="bp-details">{terms.details}</p>{!promotion && <dl><div><dt>Активні публікації</dt><dd>{terms.activeOffers}</dd></div><div><dt>Співробітники</dt><dd>{terms.seats}</dd></div><div><dt>Пошук резюме</dt><dd>{terms.candidateSearch ? 'Включено' : 'Не включено'}</dd></div><div><dt>Комісія із занять</dt><dd>{terms.commissionBps / 100}%</dd></div></dl>}<p className="bp-validity">Пропозиція діє до {dateTime(terms.expiresAt)}. Відлік пакета починається після активації.</p>{children}</article>
}

function AdminPackages({ data, repository, run }: { data: PackageStore; repository: ReturnType<typeof createLocalPackageRepository>; run: (action: () => unknown, success: string) => void }) {
  const [selected, setSelected] = useState('')
  return <section className="bp-section"><h2>Запити на індивідуальні умови <span className="bp-count">{data.requests.length}</span></h2>
    {!data.requests.length && <div className="bp-empty"><MessageSquare size={28} /><h3>Запитів поки немає</h3><p>У кабінеті компанії, школи, організатора або репетитора відкрийте «Індивідуальні умови» та надішліть запит.</p></div>}
    {data.requests.map(request => <article className="bp-admin-request" key={request.id}><div className="bp-admin-request-heading"><div><span className="bp-eyebrow">{BUSINESS_KIND_LABELS[request.kind]}{request.purpose === "promotion" ? " · Просування" : ""}</span><h3>Запит від {date(request.createdAt)}</h3></div><button className="bp-button" onClick={() => setSelected(selected === request.id ? '' : request.id)} aria-expanded={selected === request.id}>Підготувати умови<ArrowRight size={16} /></button></div><p className="bp-details">{request.message}</p>{selected === request.id && <TermsEditor promotion={request.purpose==='promotion'} requestId={request.id} onSave={terms => run(() => repository.draft(request.id, terms), 'Чернетку збережено. Перевірте умови й надішліть клієнту.')} />}
      <div className="bp-offer-list">{data.packages.filter(pkg => pkg.requestId === request.id).map(pkg => <PackageCard pkg={pkg} key={pkg.id} promotion={request.purpose==='promotion'}>{pkg.status === 'draft' && <><details className="bp-edit-details"><summary>Редагувати чернетку</summary><TermsEditor promotion={request.purpose==='promotion'} requestId={pkg.id} initial={pkg.terms} onSave={terms => run(() => repository.update(pkg.id, pkg.revision, terms), 'Чернетку оновлено.')} /></details><button className="bp-button bp-primary" onClick={() => run(() => repository.send(pkg.id, pkg.revision), 'Пропозицію надіслано в кабінет клієнта.')}><Send size={16} />Надіслати клієнту</button></>}</PackageCard>)}</div>
    </article>)}
  </section>
}

function TermsEditor({ requestId, initial, onSave, promotion = false }: { requestId: string; initial?: PackageTerms; promotion?: boolean; onSave: (terms: PackageTerms) => void }) {
  const key = `xelay.business.quote-draft.${requestId}`
  const [terms, setTerms] = useState<PackageTerms>(() => { try { const stored = localStorage.getItem(key); return stored ? JSON.parse(stored) : initial || defaultTerms() } catch { return initial || defaultTerms() } })
  const [storageError, setStorageError] = useState('')
  const update = (patch: Partial<PackageTerms>) => { const next = { ...terms, ...patch }; setTerms(next); try { localStorage.setItem(key, JSON.stringify(next)); setStorageError('') } catch { setStorageError('Не вдалося зберегти чернетку на пристрої.') } }
  const id = `bp-terms-${requestId}`
  return <form className="bp-terms-editor" onSubmit={event => { event.preventDefault(); onSave(promotion ? {...terms, activeOffers:0, seats:1, candidateSearch:false, commissionBps:0} : terms) }}>
    <label htmlFor={`${id}-title`}>Назва пакета<input id={`${id}-title`} value={terms.title} maxLength={120} required onChange={e => update({ title: e.target.value })} /></label>
    <div className="bp-form-grid"><label htmlFor={`${id}-amount`}>Вартість, грн<input id={`${id}-amount`} type="number" min="0" max="1000000" step="0.01" required value={terms.amountMinor / 100} onChange={e => update({ amountMinor: Math.round(Number(e.target.value) * 100) })} /></label><label htmlFor={`${id}-days`}>Тривалість, днів<input id={`${id}-days`} type="number" min="1" max="366" required value={terms.days} onChange={e => update({ days: Number(e.target.value) })} /></label>{!promotion && <><label htmlFor={`${id}-offers`}>Активних публікацій<input id={`${id}-offers`} type="number" min="0" max="10000" required value={terms.activeOffers} onChange={e => update({ activeOffers: Number(e.target.value) })} /></label><label htmlFor={`${id}-seats`}>Співробітників<input id={`${id}-seats`} type="number" min="1" max="1000" required value={terms.seats} onChange={e => update({ seats: Number(e.target.value) })} /></label><label htmlFor={`${id}-commission`}>Комісія із занять, %<input id={`${id}-commission`} type="number" min="0" max="100" step="0.01" required value={terms.commissionBps / 100} onChange={e => update({ commissionBps: Math.round(Number(e.target.value) * 100) })} /></label></>}<label htmlFor={`${id}-expires`}>Прийняти до (ваш час)<input id={`${id}-expires`} type="datetime-local" required value={localInputDateTime(terms.expiresAt)} onChange={e => update({ expiresAt: e.target.value ? new Date(e.target.value).toISOString() : '' })} /></label></div>
    {!promotion && <label className="bp-check"><input type="checkbox" checked={terms.candidateSearch} onChange={e => update({ candidateSearch: e.target.checked })} />Пошук добровільно відкритих резюме</label>}
    <label htmlFor={`${id}-details`}>Що входить і як це працює<textarea id={`${id}-details`} rows={3} minLength={10} maxLength={4000} required value={terms.details} onChange={e => update({ details: e.target.value })} placeholder={promotion ? "Вкажіть оголошення, місця показу, аудиторію, точні дати й години піднять та умови паузи. Не обіцяйте гарантовану кількість заявок." : "Перелічіть можливості, ліміти та важливі умови. Клієнт побачить цей текст перед прийняттям."} /></label>
    {storageError && <p role="alert">{storageError}</p>}<button type="submit" className="bp-button">Зберегти чернетку</button>
  </form>
}
