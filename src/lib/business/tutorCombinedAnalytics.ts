import type { TutoringState, TutorProfile } from './tutoring'
import type { RegularView } from '../../components/business/RegularLessons'

export function combinedTutorAnalytics(data: TutoringState, profile: TutorProfile, regular: RegularView | null, days: number | null, now = Date.now()) {
  const since = days === null ? -Infinity : now - days * 86400000
  const recurring = (regular?.lessons || []).filter(l => l.ownerId === profile.ownerId)
  // Both APIs expose the same booking ID for a recurring lesson.
  const regularIds = new Set(recurring.map(l => l.id))
  const rows = [
    ...data.bookings.filter(b => b.tutorId === profile.id && !regularIds.has(b.id)).map(b => {
      const gross = Math.round(b.price * 100)
      return {id:b.id, title:b.offerTitle || b.subject, studentId:b.studentId, start:Date.parse(b.startsAt), end:Date.parse(b.endsAt), kind:'Разове' as const,
        state:b.status==='completed'?'settled':b.status==='cancelled'||b.status==='expired'?'cancelled':b.status==='disputed'?'disputed':'pending',
        gross, fee:Math.round(gross * b.commissionBps / 10000)}
    }),
    ...recurring.map(l => ({id:l.id,title:l.title,studentId:l.studentId,start:l.start,end:l.end,kind:'Регулярне' as const,state:l.status,gross:l.priceMinor,fee:l.status==='settled'?l.fee:Math.round(l.priceMinor*l.bps/10000)})),
  ].filter(l => Number.isFinite(l.end) && l.end >= since && l.end <= now).sort((a,b)=>b.end-a.end)
  const completed = rows.filter(l => l.state==='settled')
  const pending = rows.filter(l => l.state==='pending'||l.state==='scheduled')
  const disputed = rows.filter(l => l.state==='disputed')
  const gross = completed.reduce((n,l)=>n+l.gross,0), fee = completed.reduce((n,l)=>n+l.fee,0)
  return {rows,completed,pending,disputed,gross,fee,net:gross-fee,students:new Set(completed.map(l=>l.studentId)).size,
    oneOff:completed.filter(l=>l.kind==='Разове').length,regular:completed.filter(l=>l.kind==='Регулярне').length}
}
