import test from 'node:test'
import assert from 'node:assert/strict'
import {teacherModuleLoader} from './helpers/loadTeacherModule.mjs'
const {combinedTutorAnalytics:analytics}=teacherModuleLoader()('src/lib/business/tutorCombinedAnalytics.ts')
const now=Date.parse('2026-12-03T20:00:00Z'),profile={id:'t',ownerId:'owner'}
const booking=(id,studentId='s',status='completed')=>({id,tutorId:'t',studentId,status,startsAt:new Date(now-7200000).toISOString(),endsAt:new Date(now-3600000).toISOString(),price:400,commissionBps:1500,subject:'Math'})
const lesson=(id,status='settled',studentId='s')=>({id,ownerId:'owner',studentId,status,start:now-7200000,end:now-3600000,title:'Math plan',priceMinor:40000,bps:1300,fee:5200})
test('one-off and recurring share totals, deduplicate booking IDs and students; dispute/cancel/pending excluded',()=>{
 const data={bookings:[booking('one'),booking('rec'),booking('cancel','s','cancelled'),booking('foreign','s')]};data.bookings[3].tutorId='another'
 const regular={lessons:[lesson('rec'),lesson('pending','pending'),lesson('dispute','disputed'),lesson('cancel','cancelled'),{...lesson('other'),ownerId:'another'}]}
 const s=analytics(data,profile,regular,30,now)
 assert.equal(s.completed.length,2);assert.equal(s.gross,80000);assert.equal(s.fee,11200);assert.equal(s.net,68800);assert.equal(s.students,1)
 assert.equal(s.oneOff,1);assert.equal(s.regular,1);assert.equal(s.pending.length,1);assert.equal(s.disputed.length,1)
})
test('period uses actual end, future lessons excluded, stored fee retained after tier changes',()=>{
 const old={...lesson('old'),end:now-40*86400000,fee:6000}
 const future={...lesson('future'),end:now+1000}
 assert.equal(analytics({bookings:[]},profile,{lessons:[old,future]},30,now).gross,0)
 assert.equal(analytics({bookings:[]},profile,{lessons:[old,future]},null,now).fee,6000)
})
