import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {opportunitiesPlusFixture} from './helpers/opportunitiesPlusFixture.mjs'
import {businessReleaseMigrations} from '../scripts/business-release-migrations.mjs'
test('regular SQL ledger, notifications, weekly invoice and authenticated payment', {timeout:120000},async t=>{
 const f=await opportunitiesPlusFixture();t.after(()=>f.close());const {db,run,ids}=f
 await db.exec(`alter table universities add column is_active boolean default true;create table academic_units(id uuid primary key,name text,university_id uuid,is_active boolean);create table academic_specialties(id uuid primary key,name text,academic_unit_id uuid,university_id uuid,is_active boolean);alter table profiles add specialty_id uuid;alter table profiles add experience text;`)
 for(const file of businessReleaseMigrations)await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'))
 await db.exec('update business_private.settings set enabled=true')
 const call=async(who,c,opts)=>(await run(who,'select xelay_regular_lessons($1::jsonb) data',[JSON.stringify(c)],opts))[0].data
 const service=async(action,user,data)=>(await run(null,'select xelay_business_checkout_service($1,$2,$3::jsonb) data',[action,user,JSON.stringify(data)],{service:true}))[0].data
 const tutor=(await db.query("insert into business_private.tutors(owner_id,status,data,price_minor,minutes)values($1,'approved',$2,40000,60)returning id",[ids.editor,JSON.stringify({name:'Tutor',subject:'Math'})])).rows[0].id
 const offer=(await db.query("insert into business_private.tutor_offers(tutor_id,title,subject,description,price_minor,minutes,status)values($1,'Math lesson','Math','Complete explanation of mathematics',40000,60,'published')returning id",[tutor])).rows[0].id

 await t.test('urgent availability is owner-only, persisted, and enforced for discovery and replies',async()=>{
  const workspace=async who=>(await run(who,'select xelay_tutoring_workspace() data'))[0].data;
  const change=async(who,enabled,revision)=>run(who,'select xelay_set_tutor_urgent($1,$2)',[enabled,revision]);
  let rev=(await workspace('editor')).profiles.find(p=>p.id===tutor).revision;
  await assert.rejects(change('student',false,rev),/BUSINESS_FORBIDDEN/);
  const cmd=async(who,command)=>(await run(who,'select xelay_tutoring_command($1::jsonb) data',[JSON.stringify(command)]))[0].data;
  const request=await cmd('student',{type:'urgent.create',subject:'Math',topic:'Help with equations',budget:500,startsAt:new Date(Date.now()+3600000).toISOString(),minutes:60});
  await change('editor',false,rev);
  const hidden=await workspace('editor');assert.equal(hidden.profiles.find(p=>p.id===tutor).acceptsUrgent,false);assert.equal(hidden.urgentRequests.some(r=>r.id===request.id),false);
  await assert.rejects(cmd('editor',{type:'urgent.reply',requestId:request.id,offerId:offer,price:400,message:'Can explain the topic'}),/BUSINESS_FORBIDDEN/);
  assert.equal((await db.query('select business_private.notification_urgent_eligible($1,$2) ok',[request.id,ids.editor])).rows[0].ok,false);
  await assert.rejects(change('editor',true,rev),/BUSINESS_STALE/);
  await change('editor',true,rev+1);
  assert.equal((await workspace('editor')).urgentRequests.some(r=>r.id===request.id),true);
  await cmd('student',{type:'urgent.cancel',id:request.id});
 });
 const slot=(await db.query("insert into business_private.slots(tutor_id,starts_at,ends_at) values($1,now()-interval '2 days',now()-interval '2 days'+interval '1 hour') returning id",[tutor])).rows[0].id
 await db.query("insert into business_private.bookings(tutor_id,slot_id,student_id,status,topic,starts_at,ends_at,price_minor,snapshot) values($1,$2,$3,'cancelled','Previous contact',now()-interval '2 days',now()-interval '2 days'+interval '1 hour',40000,'{}')",[tutor,slot,ids.student])
 const first=new Date(Date.now()+2*86400000).toISOString().slice(0,10)+'T15:00'
 let state=await call('editor',{type:'plan.create',offerId:offer,studentId:ids.student,first,count:4});const plan=state.plans[0]
 assert.equal(plan.bps,1500);assert.equal(state.lessons.length,0)
 assert.equal((await call('student',{type:'load'})).plans.length,1)
 await assert.rejects(call('stranger',{type:'plan.accept',id:plan.id}),/доступу/)
 state=await call('student',{type:'plan.accept',id:plan.id});assert.equal(state.lessons.length,4)
 const [one,two,three,four]=state.lessons
 await t.test('notifications are scoped and regular controls cannot be bypassed',async()=>{
  const n=(await run('student','select xelay_business_notifications($1::jsonb) data',['{}']))[0].data
  assert.ok(n.items.some(x=>x.title==='Новий план занять'))
  const hidden=(await run('stranger','select xelay_business_notifications($1::jsonb) data',['{}']))[0].data
  assert.ok(!hidden.items.some(x=>x.title==='Новий план занять'))
  await assert.rejects(run('editor','select xelay_tutoring_command($1::jsonb)',[JSON.stringify({type:'booking.complete',id:one.id})]),/Регулярні/)
  await assert.rejects(run('student','select * from business_private.regular_plans'),/permission denied/)
 })
 await t.test('reschedule needs other party; cancellation persists',async()=>{
  const start=new Date(Date.now()+3*86400000).toISOString().slice(0,10)+'T17:00'
  state=await call('editor',{type:'lesson.move',id:one.id,start,note:'Another suitable time'});const proposal=state.lessons.find(x=>x.id===one.id).proposal
  await assert.rejects(call('editor',{type:'lesson.move.accept',id:one.id,proposalId:proposal.id}),/іншу сторону/)
  state=await call('student',{type:'lesson.move.accept',id:one.id,proposalId:proposal.id});assert.equal(state.lessons.find(x=>x.id===one.id).start,proposal.start)
  await call('student',{type:'lesson.cancel',id:one.id,note:'Cannot attend today'})
  assert.equal((await call('editor',{type:'load'})).lessons.find(x=>x.id===one.id).fee,0)
 })
 await t.test('server accrual, dispute and admin decision',async()=>{
  await db.query("update business_private.bookings set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1",[two.id])
  state=await call('student',{type:'load'});assert.equal(state.lessons.find(x=>x.id===two.id).fee,6000)
  await call('student',{type:'lesson.dispute',id:two.id,note:'Lesson did not happen'})
  await assert.rejects(call('editor',{type:'lesson.resolve',id:two.id,outcome:'cancelled',note:'Not authorized'}),/2FA/)
  state=await call('admin',{type:'lesson.resolve',id:two.id,outcome:'cancelled',note:'Cancelled after checking both parties'});assert.equal(state.lessons.find(x=>x.id===two.id).status,'cancelled')
 })
 let invoice,checkout
 await t.test('weekly invoice uses immutable server amount, once',async()=>{
  await db.query("update business_private.bookings set starts_at=now()-interval '15 days',ends_at=now()-interval '15 days'+interval '1 hour' where id=$1",[three.id])
  state=await call('editor',{type:'load'});invoice=state.invoices[0];assert.equal(invoice.amountMinor,6000)
  assert.equal((await call('editor',{type:'load'})).invoices.length,1)
  await assert.rejects(service('prepare',ids.student,{kind:'commission',orderId:invoice.id,mode:'test',reference:'xelay_biz_'+randomUUID(),termsVersion:'business-2026-12-02'}),/UNAVAILABLE/)
  checkout=await service('prepare',ids.editor,{kind:'commission',orderId:invoice.id,mode:'test',reference:'xelay_biz_'+randomUUID(),termsVersion:'business-2026-12-02'})
  assert.equal(checkout.amount_minor,6000)
 })
 await t.test('verified payment event settles once; unpaid page return does not',async()=>{
  assert.equal((await call('editor',{type:'load'})).invoices[0].status,'pending')
  const data={reference:checkout.reference,mode:'test',amountMinor:6000,currency:'UAH',status:'Approved',fingerprint:'test-event'}
  await service('event',null,data);await service('event',null,data)
  assert.equal((await call('editor',{type:'load'})).invoices[0].status,'paid')
  const c=(await db.query('select status from business_private.service_charges where source_id=$1',[three.id])).rows[0];assert.equal(c.status,'paid')
  const notices=(await run('editor','select xelay_business_notifications($1::jsonb) data',['{}']))[0].data
  assert.ok(notices.items.some(n=>n.title==='Комісію Xelay оплачено'&&n.target.view==='regular-finance'))
 })
 await t.test('free volume tier applies only to new plans; previous plan price remains frozen',async()=>{
  await db.query(`with days as(select generate_series(0,19) n), slots as(
   insert into business_private.slots(tutor_id,starts_at,ends_at)
   select $1,date_trunc('month',now())-interval '28 days'+n*interval '3 hours',date_trunc('month',now())-interval '28 days'+n*interval '3 hours'+interval '1 hour' from days returning *)
   insert into business_private.bookings(tutor_id,slot_id,student_id,status,topic,starts_at,ends_at,price_minor,snapshot)
   select $1,id,$2,'completed','Synthetic tier fixture',starts_at,ends_at,40000,'{"commissionPolicy":"regular-v1"}' from slots`,[tutor,ids.student])
  await db.query("insert into business_private.regular_lessons(booking_id,plan_id,status) select id,$1,'settled' from business_private.bookings where topic='Synthetic tier fixture'",[plan.id])
  state=await call('editor',{type:'load'});assert.equal(state.level.bps,1300)
  assert.equal(state.plans.find(p=>p.id===plan.id).bps,1500)
  state=await call('editor',{type:'plan.create',offerId:offer,studentId:ids.student,first:new Date(Date.now()+40*86400000).toISOString().slice(0,10)+'T15:00',count:1})
  assert.ok(state.plans.some(p=>p.bps===1300))
 })
})
