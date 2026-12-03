import type { TutorBooking } from './tutoring'

export function canExportTutorBooking(booking: TutorBooking) { return ['confirmed', 'paid', 'completion_requested', 'completed'].includes(booking.status) }
function timestamp(value: string) {
 const date = new Date(value)
 if (!Number.isFinite(date.getTime())) throw new Error('Некоректна дата заняття.')
 return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}
function calendarFields(booking: TutorBooking) {
 if (!canExportTutorBooking(booking)) throw new Error('Додати в календар можна лише підтверджене заняття.')
 if (!(Date.parse(booking.endsAt) > Date.parse(booking.startsAt))) throw new Error('Кінець заняття має бути пізніше початку.')
 return { title: `${booking.offerTitle || booking.subject} · ${booking.tutorName}`, start: timestamp(booking.startsAt), end: timestamp(booking.endsAt), description: 'Заняття в Xelay. Домовленості та зміни часу перевіряйте у своєму кабінеті.' }
}
/** Opens a Google-owned draft; the person chooses the calendar and confirms Save. No OAuth or synchronization. */
export function tutorGoogleCalendarUrl(booking: TutorBooking) {
 const { title, start, end, description } = calendarFields(booking)
 const params = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: `${start}/${end}`, details: description, ctz: 'Europe/Kyiv' })
 return `https://calendar.google.com/calendar/render?${params}`
}
function escapeText(value: string) { return value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,') }
function foldLine(value: string) {
 const lines: string[] = []; let line = '', size = 0
 for (const char of value) {
  const point = char.codePointAt(0) || 0, bytes = point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4
  if (size + bytes > 75) { lines.push(line); line = ' '; size = 1 }
  line += char; size += bytes
 }
 lines.push(line); return lines.join('\r\n')
}
export function tutorBookingIcs(booking: TutorBooking) {
 const { title, start, end, description } = calendarFields(booking)
 return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Xelay//Tutoring//UK', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:tutor-${encodeURIComponent(booking.id)}@xelay.ink`, `DTSTAMP:${timestamp(booking.createdAt)}`, `DTSTART:${start}`, `DTEND:${end}`, `SUMMARY:${escapeText(title)}`, `DESCRIPTION:${escapeText(description)}`, 'STATUS:CONFIRMED', 'END:VEVENT', 'END:VCALENDAR'].map(foldLine).join('\r\n') + '\r\n'
}
