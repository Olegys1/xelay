import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, MessageCircle, Send } from 'lucide-react'
import { tutorTime, type TutorActor, type TutorBooking, type TutorCommand, type TutorMessage } from '../../lib/business/tutoring'

export function TutorBookingMessages({ bookings, messages, actor, busy, run, initialBookingId }: { bookings: TutorBooking[]; messages: TutorMessage[]; actor: TutorActor; busy: boolean; run: (command: TutorCommand) => Promise<void>; initialBookingId?: string }) {
 const pending = useRef<Record<string, {body:string;key:string}>>({})
 const [selected, setSelected] = useState<string | null>(initialBookingId || null), [search, setSearch] = useState(''), [drafts, setDrafts] = useState<Record<string, string>>({})
 useEffect(() => { if (initialBookingId !== undefined) setSelected(initialBookingId || null) }, [initialBookingId])
 const log = useRef<HTMLDivElement>(null)
 const booking = bookings.find(b => b.id === selected)
 const thread = messages.filter(m => m.bookingId === booking?.id)
 const visible = bookings.filter(b => `${b.offerTitle || b.subject} ${b.topic} ${b.tutorName} ${b.studentName || ''}`.toLocaleLowerCase('uk').includes(search.toLocaleLowerCase('uk'))).sort((a, b) => {
  const last = (id: string, fallback: string) => messages.filter(m => m.bookingId === id).slice(-1)[0]?.createdAt || fallback
  return last(b.id, b.createdAt).localeCompare(last(a.id, a.createdAt))
 })
 useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'auto' }) }, [selected, thread.length])
 const closed = booking && ['completed', 'cancelled', 'expired'].includes(booking.status)
 return <section className={`tw-inbox ${booking ? 'has-selection' : ''}`} aria-label="Повідомлення про заняття">
  <aside className="tw-inbox-list"><label className="tw-inbox-search">Пошук у повідомленнях<input placeholder="Тема або заняття" value={search} onChange={e => setSearch(e.target.value)} /></label>
   {visible.map(b => { const last = messages.filter(m => m.bookingId === b.id).slice(-1)[0]; return <button key={b.id} aria-current={selected === b.id ? 'true' : undefined} onClick={() => setSelected(b.id)}><span className="tw-inbox-initial"><MessageCircle size={18} /></span><span><strong>{actor.role === 'student' ? b.tutorName : b.studentName || 'Студент'}</strong><small>Заняття: {b.offerTitle || b.subject}</small><small>{last?.body || b.topic}</small><time>{tutorTime(b.startsAt)}</time></span></button> })}
   {!visible.length && <p className="tw-inbox-empty">{search ? 'Нічого не знайдено.' : 'Після першого запису тут з’явиться розмова зі студентом.'}</p>}
  </aside>
  <div className="tw-inbox-conversation">{booking ? <><header><button className="tw-inbox-back" aria-label="Назад до розмов" onClick={() => setSelected(null)}><ArrowLeft size={18} /></button><div><h3>Заняття: {booking.offerTitle || booking.subject}</h3><p>{tutorTime(booking.startsAt)} · {actor.role === 'student' ? booking.tutorName : booking.studentName || 'Розмова зі студентом'}</p></div></header>
   <details className="tw-inbox-context"><summary>Тема звернення</summary><p>{booking.topic}</p></details>
   <div className="tw-inbox-log" ref={log} role="log" aria-label="Історія повідомлень" aria-live="polite">{thread.map(m => <article key={m.id} className={m.authorId === actor.id ? 'is-own' : ''}><small>{m.authorId === actor.id ? 'Ви' : m.authorRole === 'tutor' ? booking.tutorName : booking.studentName || 'Студент'}</small><p>{m.body}</p><time>{new Date(m.createdAt).toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time></article>)}{!thread.length && <p className="tw-inbox-empty">Тут можна уточнити тему, надіслати завдання текстом і домовитися про зустріч.</p>}</div>
   {closed ? <p className="tw-inbox-ended">Заняття завершено. Повідомлення збережено.</p> : <form className="tw-inbox-compose" onSubmit={e => { e.preventDefault(); const sent = drafts[booking.id] || ''; const prior = pending.current[booking.id]; const key = prior?.body === sent ? prior.key : crypto.randomUUID(); pending.current[booking.id] = {body:sent,key}; void run({ type: 'booking.message', id: booking.id, body: sent, clientRequestId:key }).then(() => { delete pending.current[booking.id]; setDrafts(current => ({ ...current, [booking.id]: current[booking.id] === sent ? '' : current[booking.id] })) }).catch(() => {}) }}><label>Повідомлення<textarea rows={2} maxLength={3000} placeholder="Напишіть повідомлення" value={drafts[booking.id] || ''} onChange={e => setDrafts(d => ({ ...d, [booking.id]: e.target.value }))} /></label><button className="tw-primary" disabled={busy || !(drafts[booking.id] || '').trim()} aria-label="Надіслати повідомлення"><Send size={18} /></button></form>}
  </> : <div className="tw-inbox-welcome"><MessageCircle size={35} strokeWidth={1.4} /><h2>Усі домовленості тут</h2><p>Оберіть заняття, щоб відкрити розмову. Вона доступна лише учасникам запису.</p></div>}</div>
 </section>
}
