import { CalendarPlus, Download } from 'lucide-react'
import type { TutorBooking } from '../../lib/business/tutoring'
import { canExportTutorBooking, tutorBookingIcs, tutorGoogleCalendarUrl } from '../../lib/business/tutorCalendar'

export function TutorCalendarActions({ booking }: { booking: TutorBooking }) {
 if (!canExportTutorBooking(booking)) return null
 function download() {
  const url = URL.createObjectURL(new Blob([tutorBookingIcs(booking)], { type: 'text/calendar;charset=utf-8' })), link = document.createElement('a')
  link.href = url; link.download = 'xelay-zaniattia.ics'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
 }
 return <div className="tw-calendar-actions"><div className="tw-actions"><a href={tutorGoogleCalendarUrl(booking)} target="_blank" rel="noopener noreferrer"><CalendarPlus size={16} />Додати в Google Calendar</a><button onClick={download}><Download size={16} />Файл для календаря</button></div><p className="tw-small">Google відкриє подію для вашого підтвердження. Автоматичної синхронізації поки немає. Після зміни чи скасування заняття оновіть подію у своєму календарі.</p></div>
}
