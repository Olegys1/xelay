import { useState } from 'react'
import { ArrowRight, Clock3, Send, Zap } from 'lucide-react'
import { tutorMoney, tutorTime, tutorUrgentShortlist, type TutorActor, type TutorCommand, type TutorUrgentRequest, type TutoringState } from '../../lib/business/tutoring'

type Props = { data: TutoringState; actor: TutorActor; busy: boolean; run: (command: TutorCommand) => Promise<void>; onBooking?: () => void }
const labels = { open: 'Шукаємо викладача', matched: 'Викладача обрано', cancelled: 'Скасовано', expired: 'Час заявки минув' }

function TutorReply({ request, data, actor, busy, run }: Props & { request: TutorUrgentRequest }) {
 const entries = tutorUrgentShortlist(data, request).filter(e => e.profile.ownerId === actor.id)
 const ownProfile = data.profiles.find(p => p.ownerId === actor.id)
 const current = (data.urgentReplies || []).find(r => r.requestId === request.id && r.tutorId === ownProfile?.id && r.status === 'pending')
 const [offerId, setOfferId] = useState(entries[0]?.offer.id || ''), [price, setPrice] = useState(Math.min(request.budget, entries[0]?.offer.price || request.budget)), [message, setMessage] = useState('')
 if (current) return <div className="tw-urgent-reply"><strong>Вашу пропозицію надіслано</strong><p>{current.message}</p><span>{tutorMoney(current.price)} за {request.minutes} хв</span><button disabled={busy} onClick={() => void run({ type: 'urgent.withdraw', id: current.id }).catch(() => {})}>Відкликати пропозицію</button></div>
 if (!entries.length) return <p className="tw-small">Зараз цей час зайнятий або немає опублікованої пропозиції з цього предмета.</p>
 return <form className="tw-form tw-urgent-response" onSubmit={e => { e.preventDefault(); void run({ type: 'urgent.reply', requestId: request.id, offerId, price, message }).catch(() => {}) }}>
  <div className="tw-field-row"><label>Ваша пропозиція<select required value={offerId} onChange={e => setOfferId(e.target.value)}>{entries.map(e => <option key={e.offer.id} value={e.offer.id}>{e.offer.title}</option>)}</select></label><label>Ціна за все заняття, грн<input type="number" required min={50} max={request.budget} step={1} value={price} onChange={e => setPrice(Number(e.target.value))} /></label></div>
  <label>Як допоможете<textarea required minLength={5} maxLength={1000} value={message} onChange={e => setMessage(e.target.value)} placeholder="Що встигнемо розібрати за цей час?" /></label>
  <p className="tw-small">Пропонуєте саме {tutorTime(request.startsAt)}, {request.minutes} хв. Час закріпиться, коли студент обере вас. До цього він залишається вільним.</p><button className="tw-primary" disabled={busy}><Send size={16} />Запропонувати заняття</button>
 </form>
}

export function TutorUrgentRequests({ data, actor, busy, run, onBooking }: Props) {
 const [showForm, setShowForm] = useState(false), [subject, setSubject] = useState(''), [topic, setTopic] = useState(''), [budget, setBudget] = useState('400'), [starts, setStarts] = useState(''), [minutes, setMinutes] = useState('60')
 const student = actor.role === 'student', now = Date.now()
 const subjects = [...new Set((data.offers || []).filter(o => o.status === 'published' && data.profiles.some(p => p.id === o.tutorId && p.review === 'approved')).map(o => o.subject))]
 const tutorProfile = data.profiles.find(p => p.ownerId === actor.id)
 const requests = (data.urgentRequests || []).filter(r => student ? r.studentId === actor.id : r.status === 'open' && Date.parse(r.startsAt) > now && (tutorUrgentShortlist(data, r).some(e => e.profile.ownerId === actor.id) || (data.urgentReplies || []).some(reply => reply.requestId === r.id && reply.tutorId === tutorProfile?.id))).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
 return <section className="tw-urgent" aria-label={student ? 'Термінова заявка на заняття' : 'Термінові заявки студентів'}>
  <div className="tw-urgent-heading"><span className="tw-urgent-icon"><Zap size={24} /></span><div><h2>{student ? 'Потрібен репетитор сьогодні?' : 'Студентам потрібна допомога сьогодні'}</h2><p>{student ? 'Вкажіть час, тему й бюджет. Оберіть викладача з тих, хто відгукнеться.' : 'Відповідайте на заявки зі своїх предметів. Студент сам обере викладача.'}</p></div>{student && <button className="tw-primary" aria-expanded={showForm} aria-controls="tutor-urgent-form" onClick={() => setShowForm(!showForm)}>{showForm ? 'Закрити форму' : 'Залишити заявку'}<ArrowRight size={16} /></button>}</div>
  {student && showForm && <form id="tutor-urgent-form" className="tw-form tw-panel" onSubmit={e => { e.preventDefault(); void run({ type: 'urgent.create', subject, topic, budget: Number(budget), startsAt: new Date(starts).toISOString(), minutes: Number(minutes) }).then(() => { setShowForm(false); setTopic('') }).catch(() => {}) }}>
   <label>Предмет<select required value={subject} onChange={e => setSubject(e.target.value)}><option value="" disabled>Оберіть предмет</option>{subjects.map(s => <option key={s}>{s}</option>)}</select></label>
   <label>Що потрібно пояснити<textarea autoFocus required minLength={5} maxLength={1000} value={topic} onChange={e => setTopic(e.target.value)} placeholder="Тема, конкретна задача та що саме не виходить." /></label>
   <div className="tw-field-row"><label>Коли почати<input type="datetime-local" required value={starts} onChange={e => setStarts(e.target.value)} /><small>Час вашого пристрою. Протягом наступних 24 годин.</small></label><label>Тривалість, хв<input type="number" required min={15} max={240} step={1} value={minutes} onChange={e => setMinutes(e.target.value)} /></label></div>
   <label>Максимальний бюджет за все заняття, грн<input type="number" required min={50} max={10000} step={1} value={budget} onChange={e => setBudget(e.target.value)} /></label><p className="tw-small">Заявка не списує гроші. Викладачі зможуть запропонувати ціну в межах бюджету. Після вибору одного з них з’явиться окремий запис на заняття.</p><button className="tw-primary" disabled={busy || !subjects.length}><Send size={16} />Надіслати заявку</button>
  </form>}
  <div className="tw-urgent-list">{requests.map(request => {
   const expired = request.status === 'open' && Date.parse(request.startsAt) <= now, open = request.status === 'open' && !expired
   const replies = (data.urgentReplies || []).filter(r => r.requestId === request.id && ['pending', 'accepted'].includes(r.status))
   const eligibleCount = new Set(tutorUrgentShortlist(data, request).map(e => e.profile.id)).size
   return <article className="tw-panel" key={request.id}><div className="tw-panel-heading"><h3>{request.subject}</h3><span className="tw-status">{labels[expired ? 'expired' : request.status]}</span></div><p className="tw-booking-topic">{request.topic}</p><div className="tw-offer-facts"><span><Clock3 size={15} />{tutorTime(request.startsAt)}</span><span>{request.minutes} хв</span><strong>До {tutorMoney(request.budget)}</strong></div>
    {student ? <><p className="tw-small">{open ? `${eligibleCount} викладачів можуть отримати заявку. Час вони підтвердять у відповіді. Відповідей: ${replies.length}.` : request.bookingId ? 'Домовленість збережена в «Моїх заняттях». Статус оплати та запису перевіряйте там.' : 'Заявку закрито. За потреби створіть нову.'}</p>{replies.map(reply => { const p = data.profiles.find(p => p.id === reply.tutorId), available = tutorUrgentShortlist(data, request).some(e => e.offer.id === reply.offerId); return <div key={reply.id} className="tw-urgent-reply"><div><strong>{p?.name || 'Репетитор'}</strong><span>{tutorMoney(reply.price)} за {request.minutes} хв</span></div><p>{reply.message}</p>{reply.status === 'accepted' ? <span className="tw-status">Обрано</span> : open && <button className="tw-primary" disabled={busy || !available} onClick={() => void run({ type: 'urgent.accept', id: reply.id }).then(onBooking).catch(() => {})}>{available ? 'Обрати викладача' : 'Час уже недоступний'}</button>}</div> })}{open && <button disabled={busy} onClick={() => void run({ type: 'urgent.cancel', id: request.id }).catch(() => {})}>Скасувати заявку</button>}{request.bookingId && <button onClick={onBooking}>Відкрити мої заняття<ArrowRight size={15} /></button>}</> : open && <TutorReply key={request.id} request={request} data={data} actor={actor} busy={busy} run={run} />}
   </article>
  })}</div>{!student && !requests.length && <p className="tw-muted">Поки немає термінових заявок з ваших предметів на вільний час.</p>}
 </section>
}
