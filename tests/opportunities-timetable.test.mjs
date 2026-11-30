import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const load=teacherModuleLoader({DOMException})
const {loadOpportunityTimetable}=load('src/lib/opportunities/studentTimetable.ts')
const {compareWeek}=load('src/lib/opportunities/studentDiscovery.ts')
const user=randomUUID(),group=randomUUID(),foreign=randomUUID()
const row={id:randomUUID(),group_id:group,subject:'English',weekday:2,starts_at:'09:40:00',ends_at:'11:00:00',lesson_type:'practice',created_by:user,valid_from:'2026-11-01',valid_until:'2026-12-31',week_pattern:'upper',week_anchor_date:'2026-11-30'}
function source(rows=[row]) {
 let assertions=0
 return {assertActor:async id=>{assert.equal(id,user);assertions++},get assertions(){return assertions},access:async()=>({groups:[{id:group,representative_id:foreign},{id:foreign,representative_id:foreign}],memberships:[{group_id:group,user_id:user,status:'accepted'},{group_id:foreign,user_id:user,status:'pending'}],deputies:[]}),schedule:async id=>{assert.equal(id,group);return rows},electivePlans:async()=>[]}
}
test('loads only accepted groups, respects alternating weeks and date bounds',async()=>{
 const data=source(),result=await loadOpportunityTimetable(user,undefined,data,'2026-11-30T08:00:00Z')
 assert.equal(data.assertions,2);assert.equal(result.lessons.length,2)
 assert.deepEqual(Array.from(result.lessons,l=>l.date),['2026-12-01','2026-12-15'])
 assert.match(compareWeek('Вт 10:00–12:00',result.lessons).label,/01.12.2026/)
 assert.match(compareWeek('Пн–Пт 16:00–20:00',result.lessons).label,/27.12.2026/)
})
test('missing elective plan, empty calendar or foreign data never claims clear availability',async()=>{
 for(const rows of [[],[{...row,is_elective_block:true}]]){
  const result=await loadOpportunityTimetable(user,undefined,source(rows),'2026-11-30T08:00:00Z')
  assert.equal(result.lessons,undefined);assert.match(result.note,/неповний/)
 }
 await assert.rejects(loadOpportunityTimetable(user,undefined,source([{...row,group_id:foreign}])) ,/SCHEDULE_INVALID/)
 const controller=new AbortController();controller.abort()
 await assert.rejects(loadOpportunityTimetable(user,controller.signal,source()),/Abort/)
})
