import { useId, useState } from 'react'
import './OfferTypography.css'
import type { PointerEvent, RefObject } from 'react'
import { ArrowRight, ArrowUpRight, Bookmark, CalendarDays, Check, Clock3, Columns2, Layers, MapPin, Plus, Sparkles } from 'lucide-react'
import type { Company, Opportunity, OpportunityKind } from '../../lib/opportunities/types'
import { compareWeek, discoveryFormats, offeredPay, workingHours } from '../../lib/opportunities/studentDiscovery'
import type { WeeklyLesson } from '../../lib/opportunities/studentDiscovery'
import { CareerModal, CompanyMark, dateLabel } from './shared'
import workObject from '../../assets/opportunities/work-object.webp'
import compassDial from '../../assets/opportunities/internship-dial.webp'
import compassNeedle from '../../assets/opportunities/internship-needle.webp'
import coursePages from '../../assets/opportunities/course-pages.webp'
import courseLeaf from '../../assets/opportunities/course-leaf.webp'
import eventTickets from '../../assets/opportunities/event-ticket-pair.webp'
import ticketStub from '../../assets/opportunities/event-ticket-stub.webp'
import courseCover from '../../assets/opportunities/course-cover.webp'
import eventCover from '../../assets/opportunities/event-cover.webp'

const directions = [
  { kind: 'job', title: 'Вакансії', image: workObject, movingPart: null },
  { kind: 'internship', title: 'Стажування', image: compassDial, movingPart: compassNeedle },
  { kind: 'course', title: 'Курси', image: coursePages, movingPart: courseLeaf },
  { kind: 'event', title: 'Події', image: eventTickets, movingPart: ticketStub },
] as const

const offerPlural = new Intl.PluralRules('uk')
function categoryCount(count: number) {
  const form = offerPlural.select(count)
  return count + ' ' + (form === 'one' ? 'пропозиція' : form === 'few' ? 'пропозиції' : 'пропозицій')
}

export function DiscoveryCategories({ selected, items, onSelect }: {
  selected?: OpportunityKind | 'all'; items?: Opportunity[]; onSelect?: (kind: OpportunityKind) => void
}) {
  const galleryId = useId()
  function aim(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerType !== 'mouse' || !window.matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) return
    const tile = event.currentTarget
    const box = tile.getBoundingClientRect()
    const horizontal = 2 * (event.clientX - box.left) / box.width - 1
    tile.style.setProperty('--od-pan-x', (7 * horizontal).toFixed(1) + 'px')
    tile.style.setProperty('--od-pan-y', (4 * (2 * (event.clientY-box.top) / box.height - 1)).toFixed(1) + 'px')
    if (tile.dataset.kind === 'internship') tile.style.setProperty('--od-bearing', (horizontal * 17 - 7).toFixed(1) + 'deg')
  }
  return <div className="od-destinations" role="group" aria-label="Категорії можливостей">
    {directions.map(({kind,title,image,movingPart}) => {
      const active = selected === kind
      const countId = galleryId + '-' + kind
      const content = <><span className="od-category-field" aria-hidden="true" />
        <span className="od-category-image" aria-hidden="true"><span className="od-category-object">
          <img src={image} alt="" draggable={false} />
          {movingPart && <img className="od-moving-part" src={movingPart} alt="" draggable={false} />}
        </span></span>
        <span className="od-category-foot"><strong>{title}</strong>{items && <span className="od-category-count" id={countId}>{categoryCount(items.filter(item => item.kind === kind).length)}</span>}
          {onSelect && <span className="od-category-action" aria-hidden="true">{active ? <Check size={17} /> : <ArrowUpRight size={17} />}</span>}</span></>
      return onSelect ? <button type="button" key={kind} data-kind={kind} className={'od-destination od-destination-' + kind} aria-label={'Категорія «' + title + '»'} aria-describedby={items ? countId : undefined} aria-pressed={active} onPointerMove={aim} onClick={() => onSelect(kind)}>{content}</button>
        : <div key={kind} className={'od-destination od-destination-' + kind}>{content}</div>
    })}
  </div>
}

export const isWorkOffer = (item: Opportunity) => item.kind === 'job' || item.kind === 'internship'

interface CardProps {
  item: Opportunity; company?: Company; promoted: boolean; expired: boolean; saved: boolean; busy: boolean;
  compared: boolean; showDeadline: boolean; weeklyLessons?: readonly WeeklyLesson[]; elementRef: RefObject<HTMLElement | null>;
  onCompare: () => void; onOpen: () => void; onSave: () => void;
}
export function DiscoveryCard({ item, company, promoted, expired, saved, busy, compared, showDeadline, weeklyLessons, elementRef, onCompare, onOpen, onSave }: CardProps) {
  const work = isWorkOffer(item)
  const course = item.kind === 'course'
  const match = work ? compareWeek(item.schedule, weeklyLessons) : null
  const pay = offeredPay(item)
  const eventDate = !work && item.startsAt ? dateLabel(item.startsAt) : ''
  const dateParts = eventDate && /^(\d{1,2})\s+(.+)$/u.exec(eventDate)
  const save = <button type="button" className="od-icon" aria-label={saved ? 'Прибрати зі збереженого' : 'Зберегти можливість'} aria-pressed={saved} onClick={onSave} disabled={busy}><Bookmark size={17} fill={saved ? 'currentColor' : 'none'} /></button>
  const kind = item.kind === 'internship' ? 'Стажування' : item.kind === 'job' ? 'Вакансія' : course ? 'Курс' : item.kind === 'event' ? 'Подія' : item.direction
  const tags = <>{promoted && <span className="od-disclosure">Реклама</span>}{expired && <span className="od-disclosure">Завершено</span>}</>
  const deadline = showDeadline && item.deadline && <span className="od-due"><CalendarDays size={13} aria-hidden="true" />{expired ? 'Термін минув' : 'Відгук до'} <time dateTime={item.deadline}>{dateLabel(item.deadline)}</time></span>
  if (!work) return <article ref={elementRef} className={'op-student-card od-story od-story-' + item.kind}>
    <button type="button" className="od-poster" onClick={onOpen} aria-label={'Детальніше: ' + item.title}>
      <img src={course ? courseCover : eventCover} width={880} height={439} loading="lazy" alt="" />
      <span className="od-poster-type">{course ? <Layers size={14} /> : <CalendarDays size={14} />}{kind}{tags}</span>
      <h3>{item.title}</h3><span className="od-poster-arrow"><ArrowUpRight size={17} /></span>
    </button>
    <div className="od-story-body"><div className="od-story-by"><span>{company?.name}</span>{save}</div>
      {course && item.summary && <p className="od-outcome">{item.summary}</p>}
      <div className="od-story-admission">
        {eventDate && <time className="od-start-date" dateTime={item.startsAt}>{dateParts ? <><b>{dateParts[1]}</b>{' '}<span>{dateParts[2]}</span></> : eventDate}</time>}
        <div className="od-venue-price"><span><MapPin size={14} aria-hidden="true" />{item.format === 'remote' ? discoveryFormats.remote : item.city || discoveryFormats[item.format]}</span><strong>{pay}</strong></div>
      </div>{deadline}
    </div>
  </article>
  return <article ref={elementRef} className={'op-student-card od-work od-work-' + item.kind}>
    <div className="od-offer-by"><CompanyMark company={company} size={30} /><span>{company?.name || 'Компанія'}</span><span className={'od-offer-kind od-kind-'+item.kind}>{kind}</span>{tags}{save}</div>
    <button className="op-student-card-title od-offer-title" type="button" onClick={onOpen}><h3>{item.title}</h3></button>
    <dl className="od-terms od-offer-facts">
      <div className="od-pay"><dt>Оплата</dt><dd><strong className={/\d/.test(pay) ? 'od-pay-amount' : undefined}>{pay}</strong></dd></div>
      <div><dt>Графік</dt><dd>{workingHours(item)}
        {match && <span className={match.clear ? 'od-fit' : 'od-clash'}>{match.clear ? <Check size={13} aria-hidden="true" /> : <Clock3 size={13} aria-hidden="true" />}{match.label}</span>}
      </dd></div>
      <div><dt>Формат</dt><dd>{discoveryFormats[item.format]}{item.format !== 'remote' && item.city && <small>{item.city}</small>}</dd></div>
    </dl>
    <div className="od-offer-footer">{deadline}
      <button type="button" className="od-compare-toggle" aria-pressed={compared} onClick={onCompare}>{compared ? <Check size={15}/> : <Plus size={15}/>} {compared ? 'У порівнянні' : 'До порівняння'}</button>
      <button type="button" className="od-details" onClick={onOpen} aria-label={'Детальніше: '+item.title}>Деталі <ArrowRight size={14}/></button>
    </div>
  </article>
}

export function DiscoveryComparison({ items, companies, weeklyLessons, preview, onClose }: {
  items: Opportunity[]; companies: Map<string, Company>; weeklyLessons?: readonly WeeklyLesson[]; preview: boolean; onClose: () => void
}) {
  const [advice, setAdvice] = useState(false)
  const [priority, setPriority] = useState<'classes' | 'remote' | 'pay' | null>(null)
  const [allowUnknown, setAllowUnknown] = useState<boolean | null>(null)
  const fields = [
    ['Оплата', offeredPay], ['Графік', workingHours], ['Формат', (it: Opportunity) => discoveryFormats[it.format]],
    ['Досвід', (it: Opportunity) => it.experience || 'Не вказано'],
    ...(weeklyLessons ? [['Мої пари', (it: Opportunity) => compareWeek(it.schedule, weeklyLessons)?.label || 'Потрібні точні години']] as const : []),
    ['Відгук до', (it: Opportunity) => it.deadline ? dateLabel(it.deadline) : 'Не вказано']
  ] as const
  const numericPay = (it: Opportunity) => /\d/.test(it.compensation)
  const suggested = !priority || allowUnknown === null ? [] : items.filter(it => {
    const matched = compareWeek(it.schedule, weeklyLessons)
    if (!allowUnknown && (!numericPay(it) || !matched)) return false
    return priority === 'classes' ? matched?.clear === true : priority === 'remote' ? it.format === 'remote' : numericPay(it)
  })
  return <CareerModal portal wide title="Порівняння пропозицій" onClose={onClose}>
    <div className="od-comparison-scroll" role="region" aria-label="Умови обраних пропозицій" tabIndex={0}><table className="od-comparison-table">
      <thead><tr><th scope="col">Умови</th>{items.map(it => <th scope="col" key={it.id}><small>{companies.get(it.companyId)?.name}</small>{it.title}</th>)}</tr></thead>
      <tbody>{fields.map(([label,value]) => <tr key={label}><th scope="row">{label}</th>{items.map(it => <td key={it.id}>{value(it)}</td>)}</tr>)}</tbody>
    </table></div>
    {preview && <section className="od-advice"><div className="od-advice-title"><Sparkles size={19}/><strong>Можливості+</strong><small>Демо підбору</small></div>
      {!advice ? <button type="button" className="od-advice-action" onClick={() => setAdvice(true)}>Підібрати зі списку <ArrowRight size={15}/></button> : <>
        <fieldset><legend>Що для тебе найважливіше?</legend>{([['classes','Встигати на пари'],['remote','Працювати дистанційно'],['pay','Знати суму оплати']] as const).map(([value,label]) => <button type="button" key={value} aria-pressed={priority===value} onClick={() => {setPriority(value);setAllowUnknown(null)}}>{label}</button>)}</fieldset>
        {priority && <fieldset><legend>Розглядати оголошення, де ще треба уточнити оплату або години?</legend>{[true,false].map(value => <button type="button" key={String(value)} aria-pressed={allowUnknown===value} onClick={() => setAllowUnknown(value)}>{value ? 'Так, можу запитати' : 'Лише з відомими умовами'}</button>)}</fieldset>}
        {allowUnknown !== null && <div className="od-advice-result" aria-live="polite">{suggested.length ? suggested.map(it => <p key={it.id}><strong>{it.title}</strong>{priority === 'classes' ? workingHours(it) : priority === 'remote' ? discoveryFormats[it.format] : offeredPay(it)} · {compareWeek(it.schedule,weeklyLessons)?.label || 'Точні години варто уточнити'}</p>) : <p>Серед обраних пропозицій немає підтвердженого збігу з цими умовами.</p>}</div>}
      </>}
    </section>}
  </CareerModal>
}

export function CompareButton({ count, onClick }: { count: number; onClick: () => void }) {
  return <button type="button" className="od-compare-open" disabled={count < 2} onClick={onClick}><Columns2 size={16}/>Порівняти{count > 0 && <b>{count}</b>}</button>
}
