/** Local organizer workflows. These records are never proof of payment or production authorization. */
export type OrganizerActor = { id: string; role: 'organizer' | 'student' | 'admin'; name: string }
export type OrganizerProfile = { id: string; ownerId: string; name: string; about: string; contact: string; website: string; status: 'draft' | 'pending' | 'approved' | 'rejected'; reviewNote: string; revision: number }
export type OrganizerEvent = {
  id: string; organizerId: string; title: string; description: string; category: 'career' | 'education' | 'culture' | 'community';
  startsAt: string; endsAt: string; registrationEndsAt: string; format: 'offline' | 'online'; place: string;
  capacity: number; price: number; cover: string; status: 'draft' | 'pending' | 'approved' | 'published' | 'rejected' | 'closed';
  reviewNote: string; revision: number; createdAt: string; publishedAt: string; publicationEndsAt: string;
}
export type EventMessage = { id: string; clientRequestId?: string; authorId: string; authorName: string; body: string; createdAt: string }
export type EventRegistration = { snapshot?: Pick<OrganizerEvent,'title'|'startsAt'|'endsAt'|'place'|'price'> & {revision:number}; id: string; eventId: string; organizerId: string; studentId: string; studentName: string; contact: string; note: string; status: 'requested' | 'accepted' | 'cancelled'; createdAt: string; updatedAt: string; messages: EventMessage[] }
export type OrganizerState = { version: 1; profiles: OrganizerProfile[]; events: OrganizerEvent[]; registrations: EventRegistration[]; audit: { id: string; actorId: string; action: string; at: string }[] }
export type OrganizerCommand =
  | { type: 'profile.save'; profile: OrganizerProfile; revision: number }
  | { type: 'profile.submit'; id: string; revision: number }
  | { type: 'profile.review'; id: string; revision: number; approved: boolean; note: string }
  | { type: 'event.save'; event: OrganizerEvent; revision: number }
  | { type: 'event.submit' | 'event.publish' | 'event.close' | 'event.delete'; id: string; revision: number }
  | { type: 'event.review'; id: string; revision: number; approved: boolean; note: string }
  | { type: 'registration.request'; eventId: string; contact: string; note: string }
  | { type: 'registration.accept' | 'registration.cancel'; id: string }
  | { type: 'message.send'; registrationId: string; body: string; clientRequestId?: string }
export const ORGANIZER_DEMO_ID = 'organizer-preview'
export const ORGANIZER_DEMO_OWNER = 'organizer-owner-preview'
export const EVENT_CATEGORIES = { career: 'Кар’єра', education: 'Навчання', culture: 'Культура', community: 'Зустрічі' }
export const EVENT_STATUS = { draft: 'Чернетка', pending: 'На перевірці', approved: 'Готова до публікації', published: 'Опубліковано', rejected: 'Потрібні зміни', closed: 'Прийом завершено' }
export const REGISTRATION_STATUS = { requested: 'Нова заявка', accepted: 'Участь підтверджено', cancelled: 'Скасовано' }
export function kyivInput(value: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return ''
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value))
  return parts.replace(' ', 'T')
}
export function fromKyivInput(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return ''
  const desired = Date.parse(`${value}:00Z`); let guess = desired
  for (let i = 0; i < 3; i++) { const shown = Date.parse(`${kyivInput(new Date(guess).toISOString())}:00Z`); guess += desired - shown }
  const result = new Date(guess).toISOString()
  if (kyivInput(result) !== value) throw new Error('Цього часу немає через перехід на літній час. Оберіть інший час.')
  return result
}
export function newOrganizerEvent(organizerId: string, now = Date.now()): OrganizerEvent {
  return { id: '', organizerId, title: '', description: '', category: 'career', startsAt: new Date(now + 7 * 86400000).toISOString(), endsAt: new Date(now + 7 * 86400000 + 7200000).toISOString(), registrationEndsAt: new Date(now + 7 * 86400000 - 3600000).toISOString(), format: 'offline', place: '', capacity: 40, price: 0, cover: '', status: 'draft', reviewNote: '', revision: 0, createdAt: '', publishedAt: '', publicationEndsAt: '' }
}
export function organizerEventIssues(event: OrganizerEvent, now = Date.now()) {
  const issues: string[] = []
  if (event.title.trim().length < 5) issues.push('Додайте назву щонайменше з 5 символів.')
  if (event.description.trim().length < 30) issues.push('Опишіть програму й те, для кого ця подія.')
  if (!Number.isFinite(Date.parse(event.startsAt)) || Date.parse(event.startsAt) <= now) issues.push('Початок події має бути в майбутньому.')
  if (!Number.isFinite(Date.parse(event.endsAt)) || Date.parse(event.endsAt) <= Date.parse(event.startsAt)) issues.push('Завершення має бути після початку.')
  if (!Number.isFinite(Date.parse(event.registrationEndsAt)) || Date.parse(event.registrationEndsAt) > Date.parse(event.startsAt) || Date.parse(event.registrationEndsAt) <= now) issues.push('Завершіть реєстрацію до початку події, але не раніше поточного часу.')
  if (event.place.trim().length < 4) issues.push(event.format === 'online' ? 'Вкажіть адресу сторінки зустрічі або спосіб отримати посилання.' : 'Вкажіть місце й адресу проведення.')
  if (!Number.isSafeInteger(event.capacity) || event.capacity < 1 || event.capacity > 10000) issues.push('Вкажіть від 1 до 10 000 місць.')
  if (!Number.isFinite(event.price) || event.price < 0 || event.price > 100000 || Math.abs(Math.round(event.price * 100) - event.price * 100) > 0.000001) issues.push('Перевірте вартість участі.')
  return issues
}
export function createOrganizerSeed(now = Date.now()): OrganizerState {
  const iso = (days: number) => new Date(now + days * 86400000).toISOString()
  const base = newOrganizerEvent(ORGANIZER_DEMO_ID, now)
  return {
    version: 1,
    profiles: [{ id: ORGANIZER_DEMO_ID, ownerId: ORGANIZER_DEMO_OWNER, name: 'Campus Events', about: 'Зустрічі з роботодавцями, відкриті дискусії та події для студентів Києва.', contact: 'events@example.test', website: '', status: 'approved', reviewNote: 'Демонстраційний профіль', revision: 1 }],
    events: [
      { ...base, id: 'event-preview-career', title: 'Перша робота: зустріч із командами', description: 'Знайомимося з командами, які запрошують студентів на стажування. Обговоримо перший відгук, співбесіду та роботу під час навчання. Наприкінці буде час для особистих запитань.', place: 'Київ, університетський простір. Аудиторію уточнимо учасникам.', capacity: 40, status: 'published', revision: 1, createdAt: iso(-8), publishedAt: iso(-5), publicationEndsAt: base.endsAt },
      { ...base, id: 'event-preview-workshop', title: 'Майстерня студентських проєктів', category: 'education', description: 'Практична зустріч для тих, хто хоче перевірити ідею свого проєкту, знайти команду та визначити наступні кроки.', place: 'Київ, місце буде уточнено', capacity: 25, price: 200, startsAt: iso(12), endsAt: new Date(now + 12 * 86400000 + 10800000).toISOString(), registrationEndsAt: iso(11), revision: 1, createdAt: iso(-2) },
    ],
    registrations: [
      { id: 'event-registration-demo-one', eventId: 'event-preview-career', organizerId: ORGANIZER_DEMO_ID, studentId: 'organizer-student-one', studentName: 'Дарина Савчук', contact: 'daryna@example.test', note: 'Цікавлять стажування в аналітиці.', status: 'accepted', createdAt: iso(-3), updatedAt: iso(-2), messages: [{ id: 'event-message-demo-one', authorId: 'organizer-student-one', authorName: 'Дарина Савчук', body: 'Добрий день! Чи потрібно брати з собою резюме?', createdAt: iso(-1) }] },
      { id: 'event-registration-demo-two', eventId: 'event-preview-career', organizerId: ORGANIZER_DEMO_ID, studentId: 'organizer-student-two', studentName: 'Максим Петренко', contact: 'maksym@example.test', note: 'Хочу дізнатися про літні стажування.', status: 'requested', createdAt: iso(-1), updatedAt: iso(-1), messages: [] },
    ], audit: [],
  }
}
export function eventOpen(event: OrganizerEvent, now = Date.now()) { return event.status === 'published' && Date.parse(event.publicationEndsAt) > now && Date.parse(event.registrationEndsAt) > now }
export function organizerPublicProfile(state: OrganizerState, profileId: string, now = Date.now()) {
  const profile = state.profiles.find(item => item.id === profileId)
  if (!profile) return null
  return {
    id: profile.id, name: profile.name, about: profile.about,
    website: /^https:\/\//i.test(profile.website) ? profile.website : '',
    available: profile.status === 'approved',
    events: profile.status === 'approved' ? state.events.filter(event => event.organizerId === profile.id && eventOpen(event, now)).map(({ id, title, description, category, startsAt, endsAt, format, place, capacity, price, cover }) => ({ id, title, description, category, startsAt, endsAt, format, place, capacity, price, cover })) : [],
  }
}
export function organizerMetrics(state: OrganizerState, organizerId: string, days: number | null, now = Date.now()) {
  const since = days === null ? -Infinity : now - days * 86400000
  const events = state.events.filter(e => e.organizerId === organizerId)
  const registrations = state.registrations.filter(r => r.organizerId === organizerId && Date.parse(r.createdAt) >= since && Date.parse(r.createdAt) <= now)
  return { published: events.filter(e => e.status === 'published' && Date.parse(e.publicationEndsAt) > now).length, upcoming: events.filter(e => ['published', 'approved'].includes(e.status) && Date.parse(e.startsAt) > now).length, total: registrations.length, accepted: registrations.filter(r => r.status === 'accepted').length, requested: registrations.filter(r => r.status === 'requested').length, cancelled: registrations.filter(r => r.status === 'cancelled').length, awaitingReply: registrations.filter(r => r.status !== 'cancelled' && r.messages.slice(-1)[0]?.authorId === r.studentId).length, byEvent: events.map(e => ({ id: e.id, title: e.title, total: registrations.filter(r => r.eventId === e.id).length, accepted: registrations.filter(r => r.eventId === e.id && r.status === 'accepted').length, capacity: e.capacity })) }
}
export function organizerSnapshot(state: OrganizerState, actor: OrganizerActor, now = Date.now()): OrganizerState {
  const copy = structuredClone(state)
  if (actor.role === 'admin') return copy
  if (actor.role === 'organizer') {
    const ids = copy.profiles.filter(p => p.ownerId === actor.id).map(p => p.id)
    return { ...copy, profiles: copy.profiles.filter(p => ids.includes(p.id)), events: copy.events.filter(e => ids.includes(e.organizerId)), registrations: copy.registrations.filter(r => ids.includes(r.organizerId)), audit: copy.audit.filter(a => a.actorId === actor.id) }
  }
  const my = copy.registrations.filter(r => r.studentId === actor.id)
  return { ...copy, profiles: copy.profiles.filter(p => p.status === 'approved').map(p => ({ ...p, contact: '' })), events: copy.events.filter(e => (eventOpen(e, now) && copy.profiles.some(p => p.id === e.organizerId && p.status === 'approved')) || my.some(r => r.eventId === e.id)), registrations: my, audit: [] }
}
export function applyOrganizerCommand(original: OrganizerState, actor: OrganizerActor, command: OrganizerCommand, options: { now?: number; id?: () => string } = {}): OrganizerState {
  const state = structuredClone(original), now = options.now ?? Date.now(), stamp = new Date(now).toISOString(), id = options.id ?? (() => crypto.randomUUID())
  const fail = (message: string): never => { throw new Error(message) }
  const profile = (pid: string) => state.profiles.find(p => p.id === pid) || fail('Профіль організатора не знайдено.')
  const own = (pid: string) => { const p = profile(pid); if (actor.role !== 'organizer' || p.ownerId !== actor.id) fail('Немає доступу до цього організатора.'); return p }
  const admin = () => { if (actor.role !== 'admin') fail('Ця дія доступна адміністратору.') }
  const current = (revision: number, actual: number) => { if (revision !== actual) fail('Дані вже змінилися. Оновіть сторінку й повторіть дію.') }
  const event = (eid: string) => state.events.find(e => e.id === eid) || fail('Подію не знайдено.')
  const validateEvent = (e: OrganizerEvent) => { const errors = organizerEventIssues(e, now); if (errors.length) fail(errors.join(' ')) }
  if (command.type === 'profile.save') {
    const p = own(command.profile.id); current(command.revision, p.revision)
    const { name, about, contact, website } = command.profile
    if (!name.trim() || name.length > 120 || about.length > 3000 || contact.length > 200 || website.length > 300 || website && !/^https:\/\//i.test(website)) fail('Перевірте назву, контакт і адресу сайту. Сайт має починатися з https://.')
    Object.assign(p, { name: name.trim(), about: about.trim(), contact: contact.trim(), website: website.trim(), status: 'draft', reviewNote: '', revision: p.revision + 1 })
  } else if (command.type === 'profile.submit') {
    const p = own(command.id); current(command.revision, p.revision)
    if (p.name.length < 3 || p.about.length < 30 || p.contact.length < 5) fail('Заповніть назву, опис організатора та контакт для зв’язку.')
    p.status = 'pending'; p.revision++
  } else if (command.type === 'profile.review') {
    admin(); const p = profile(command.id); current(command.revision, p.revision)
    if (p.status !== 'pending') fail('Профіль не очікує перевірки.')
    if (!command.approved && command.note.trim().length < 5) fail('Поясніть, що потрібно виправити.')
    p.status = command.approved ? 'approved' : 'rejected'; p.reviewNote = command.note.trim().slice(0,2000); p.revision++
  } else if (command.type === 'event.save') {
    own(command.event.organizerId)
    const previous = command.event.id ? event(command.event.id) : null
    if (previous) { own(previous.organizerId); current(command.revision, previous.revision); if (previous.organizerId !== command.event.organizerId) fail('Не можна змінити організатора події.') }
    const input = command.event
    if (input.title.length > 180 || input.description.length > 10000 || input.place.length > 1000 || !(input.category in EVENT_CATEGORIES) || !['offline','online'].includes(input.format)) fail('Перевірте поля події.')
    if (input.cover && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(input.cover) || input.cover.length > 2100000)) fail('Виберіть зображення PNG, JPG або WebP розміром до 1,5 МБ.')
    if (!Number.isSafeInteger(input.capacity) || input.capacity < 1 || input.capacity > 10000 || !Number.isFinite(input.price) || input.price < 0 || input.price > 100000) fail('Перевірте кількість місць і вартість участі.')
    const accepted = state.registrations.filter(r => r.eventId === input.id && r.status === 'accepted').length
    if (input.capacity < accepted) fail('Місць не може бути менше, ніж уже підтверджених учасників.')
    const saved: OrganizerEvent = { ...input, id: previous?.id || id(), organizerId: input.organizerId, status: 'draft', reviewNote: '', revision: (previous?.revision || 0) + 1, createdAt: previous?.createdAt || stamp, publishedAt: previous?.publishedAt || '', publicationEndsAt: '', title: input.title.trim(), description: input.description.trim(), place: input.place.trim() }
    if (previous) Object.assign(previous, saved); else state.events.push(saved)
  } else if (command.type.startsWith('event.')) {
    if (!('id' in command) || !('revision' in command)) fail('Неправильна дія.')
    const c = command as Extract<OrganizerCommand, { id: string; revision: number }>, e = event(c.id); current(c.revision, e.revision)
    if (command.type === 'event.review') {
      admin(); if (e.status !== 'pending') fail('Подія не очікує перевірки.')
      if (!command.approved && command.note.trim().length < 5) fail('Поясніть, що потрібно виправити.')
      if (command.approved) validateEvent(e)
      e.status = command.approved ? 'approved' : 'rejected'; e.reviewNote = command.note.trim().slice(0,2000)
    } else {
      const p = own(e.organizerId)
      if (command.type === 'event.submit') { if (p.status !== 'approved') fail('Спочатку підтвердьте профіль організатора.'); validateEvent(e); if (!['draft','rejected'].includes(e.status)) fail('Цю подію вже надіслано.'); e.status = 'pending' }
      if (command.type === 'event.publish') { if (p.status !== 'approved' || e.status !== 'approved') fail('Спочатку дочекайтеся схвалення події та організатора.'); validateEvent(e); e.status = 'published'; e.publishedAt = stamp; e.publicationEndsAt = new Date(Math.min(now + 30 * 86400000, Date.parse(e.endsAt))).toISOString() }
      if (command.type === 'event.close') { if (e.status !== 'published') fail('Прийом заявок уже завершено або ще не відкрито.'); e.status = 'closed' }
      if (command.type === 'event.delete') { if (!['draft','rejected'].includes(e.status) || state.registrations.some(r => r.eventId === e.id)) fail('Видалити можна лише чернетку без заявок. Для опублікованої події завершіть прийом.'); state.events = state.events.filter(item => item.id !== e.id) }
    }
    e.revision++
  } else if (command.type === 'registration.request') {
    if (actor.role !== 'student') fail('Подати заявку може студент.')
    const e = event(command.eventId), p = profile(e.organizerId)
    if (!eventOpen(e, now) || p.status !== 'approved') fail('Реєстрацію на цю подію закрито.')
    if (state.registrations.some(r => r.eventId === e.id && r.studentId === actor.id && r.status !== 'cancelled')) fail('Ваша заявка вже є у списку.')
    if (state.registrations.filter(r => r.eventId === e.id && r.status === 'accepted').length >= e.capacity) fail('Усі місця вже зайняті.')
    if (command.contact.trim().length < 3 || command.contact.length > 200 || command.note.length > 2000) fail('Вкажіть контакт для організатора й коротке повідомлення.')
    state.registrations.push({ id: id(), eventId: e.id, organizerId: e.organizerId, studentId: actor.id, studentName: actor.name, contact: command.contact.trim(), note: command.note.trim(), status: 'requested', createdAt: stamp, updatedAt: stamp, messages: [] })
  } else {
    const registrationId = command.type === 'message.send' ? command.registrationId : command.id
    const r = state.registrations.find(item => item.id === registrationId) || fail('Заявку не знайдено.')
    const e = event(r.eventId), p = profile(r.organizerId), isOwner = actor.role === 'organizer' && p.ownerId === actor.id, isStudent = actor.role === 'student' && r.studentId === actor.id
    if (!isOwner && !isStudent) fail('Немає доступу до цієї заявки.')
    if (command.type === 'registration.accept') { if (!isOwner) fail('Підтверджує участь організатор.'); if (r.status !== 'requested') fail('Заявку вже опрацьовано.'); if (Date.parse(e.endsAt) <= now || e.status === 'closed') fail('Прийом участі завершено.'); if (state.registrations.filter(item => item.eventId === e.id && item.status === 'accepted').length >= e.capacity) fail('Усі місця вже зайняті.'); r.status = 'accepted' }
    if (command.type === 'registration.cancel') { if (r.status === 'cancelled') fail('Заявку вже скасовано.'); r.status = 'cancelled' }
    if (command.type === 'message.send') {
      if (r.status === 'cancelled') fail('Цю заявку скасовано. Історія залишається доступною.')
      const body = command.body.trim(), clientRequestId = command.clientRequestId
      if (!body || body.length > 3000) fail('Напишіть повідомлення до 3000 символів.')
      if (clientRequestId !== undefined && (!/^[a-zA-Z0-9_-]{8,100}$/.test(clientRequestId))) fail('Не вдалося визначити повідомлення. Повторіть надсилання.')
      const existing = clientRequestId && r.messages.find(message => message.clientRequestId === clientRequestId && message.authorId === actor.id)
      if (existing) { if (existing.body !== body) fail('Цей запит уже використано для іншого повідомлення.'); return state }
      r.messages.push({ id: id(), ...(clientRequestId ? { clientRequestId } : {}), authorId: actor.id, authorName: actor.name, body, createdAt: stamp })
    }
    r.updatedAt = stamp
  }
  state.audit.push({ id: id(), actorId: actor.id, action: command.type, at: stamp })
  return state
}
