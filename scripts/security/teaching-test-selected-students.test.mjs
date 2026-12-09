import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { notificationCenterFixture } from './notification-center-fixture.mjs'
import { personalRetakesFixture } from './teaching-test-personal-retakes-fixture.mjs'

test('selected students retain the personal-retake and admission guards', async t => {
 const fx=await personalRetakesFixture();t.after(()=>fx.close())
 await fx.db.exec(await readFile(new URL('../../supabase/migrations/20261209170000_teaching_test_selected_students.sql',import.meta.url),'utf8'))
 const {definition}=await fx.createTest({targets:[{group_id:fx.groups[0],audience_mode:'all',subgroup_ids:[],student_ids:[fx.ids.studentA]}]})
 await fx.testDetail(fx.ids.studentA,definition.id)
 await assert.rejects(fx.testDetail(fx.ids.headA,definition.id),/FORBIDDEN/)
 await assert.rejects(fx.testMutate(fx.ids.headA,'start',{id:definition.id,group_id:fx.groups[0]}),/FORBIDDEN/)
 const detail=await fx.testMutate(fx.ids.studentA,'start',{id:definition.id,group_id:fx.groups[0]})
 assert.equal(detail.attempt.status,'in_progress')
})

test('selected test students: persisted audience, list/detail/start denial, membership validation and notifications', async t => {
 const fx=await notificationCenterFixture();t.after(()=>fx.close())
 const {db,ids,groups,rpc}=fx
 await db.exec(await readFile(new URL('../../supabase/migrations/20261209170000_teaching_test_selected_students.sql',import.meta.url),'utf8'))
 const target={group_id:groups[0],audience_mode:'all',subgroup_ids:[],student_ids:[ids.studentA]}
 const definition={id:randomUUID(),course_id:ids.course,version:0,title:'Selected students',description:'Local only',status:'published',
  opens_at:new Date(Date.now()-60000).toISOString(),closes_at:new Date(Date.now()+86400000).toISOString(),duration_seconds:1200,
  max_points:5,category:'',allow_skip:true,allow_return:true,question_timer_policy:'continue',restrict_copy:true,bonus_percent:0,bonus_points:0,
  targets:[target],questions:[{id:'q1',kind:'choice',text:'Local question',points:5,partial_credit:false,time_limit_seconds:30,buckets:[],options:[{id:'a',text:'A'},{id:'b',text:'B'}],answer:'a'}]}
 const save=value=>rpc(ids.owner,'xelay_teaching_test_mutate',['save_test',JSON.stringify(value)])
 await save(definition)
 assert.deepEqual((await rpc(ids.owner,'xelay_teaching_test',[definition.id])).test.targets[0].student_ids,[ids.studentA])
 assert.ok((await rpc(ids.studentA,'xelay_teaching_tests',[null,groups[0]])).tests.some(item=>item.id===definition.id))
 assert.ok(!(await rpc(ids.headA,'xelay_teaching_tests',[null,groups[0]])).tests.some(item=>item.id===definition.id))
 await assert.rejects(rpc(ids.headA,'xelay_teaching_test',[definition.id]),/FORBIDDEN/)
 await assert.rejects(rpc(ids.headA,'xelay_teaching_test_mutate',['start',JSON.stringify({id:definition.id,group_id:groups[0]})]),/FORBIDDEN/)
 for(const student_ids of [[],[ids.studentB],[ids.studentA,ids.studentA],['bad'],[123]]) {
  await assert.rejects(save({...definition,id:randomUUID(),targets:[{...target,student_ids}]}),/TEST_STUDENTS_INVALID/)
 }
 const notices=(await db.query('select recipient_id from notifications where teaching_event_key like $1',[`teaching-test-published:${definition.id}:%`])).rows
 assert.ok(notices.some(row=>row.recipient_id===ids.studentA))
 assert.ok(!notices.some(row=>row.recipient_id===ids.headA))
 const whole={...definition,id:randomUUID(),targets:[{...target,student_ids:null}]}
 await save(whole)
 assert.ok((await rpc(ids.headA,'xelay_teaching_tests',[null,groups[0]])).tests.some(item=>item.id===whole.id))
 const mixed={...definition,id:randomUUID(),targets:[target,{group_id:groups[1],audience_mode:'all',subgroup_ids:[]}]}
 await save(mixed)
 assert.ok((await rpc(ids.studentB,'xelay_teaching_tests',[null,groups[1]])).tests.some(item=>item.id===mixed.id))
 assert.ok(!(await rpc(ids.headA,'xelay_teaching_tests',[null,groups[0]])).tests.some(item=>item.id===mixed.id))
 await assert.rejects(rpc(ids.studentA,'xelay_teaching_test_mutate',['save_test',JSON.stringify({...definition,id:randomUUID()})]),/FORBIDDEN|ACCESS_EXPIRED_OR_UNVERIFIED/)
 const draft={...definition,id:randomUUID(),status:'draft'}
 await save(draft)
 const saved=(await rpc(ids.owner,'xelay_teaching_test',[draft.id])).test
 await save({...saved,targets:[{...target,student_ids:[ids.headA]}]})
 assert.deepEqual((await rpc(ids.owner,'xelay_teaching_test',[draft.id])).test.targets[0].student_ids,[ids.headA])
 await rpc(ids.studentA,'xelay_teaching_test_mutate',['start',JSON.stringify({id:definition.id,group_id:groups[0]})])
 await assert.rejects(db.query('update teaching_tests set targets=$1 where id=$2',[JSON.stringify([{...target,student_ids:null}]),definition.id]),/TEST_HAS_ATTEMPTS/)
})
