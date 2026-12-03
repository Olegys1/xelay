import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { opportunitiesFixture } from './helpers/opportunitiesFixture.mjs'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const {createSupabaseBusinessRepository}=teacherModuleLoader()('src/lib/business/supabaseRepository.ts')

test('business SQL: isolated access, tutor booking and immutable custom packages', {timeout:120000}, async t=>{
 const fx=await opportunitiesFixture();t.after(()=>fx.close());const {db,ids,asUser}=fx
 await db.exec(await readFile(new URL('../supabase/migrations/20261202154729_business_tutoring_foundation.sql',import.meta.url),'utf8'))
 const cmd=async(user,c,aal)=> (await asUser(user,'select xelay_business_command($1::jsonb) data',[JSON.stringify(c)],'authenticated',aal)).rows[0].data
 const load=async user=>(await asUser(user,'select xelay_business_workspace() data')).rows[0].data
 const pay=async(id,ref,amount,user=ids.admin,role='service_role')=>(await asUser(user,'select xelay_business_confirm_payment($1,$2,$3) data',[id,ref,amount],role)).rows[0].data
 const profile={name:'Synthetic Tutor',subject:'Mathematics',topics:'Integrals and matrices',about:'Synthetic private tutor with detailed verified experience for isolated test.',languages:'Ukrainian',price:400,minutes:60,status:'approved',ownerId:ids.stranger}
 let tutor,slot,booking
 const now=Date.now(), date=hours=>new Date(now+hours*3600000).toISOString()
 await t.test('disabled by default and no direct table access',async()=>{
  await assert.rejects(load(ids.student),/BUSINESS_NOT_ENABLED/)
  await db.exec('update business_private.settings set enabled=true')
  for (const table of ['tutors','slots','bookings','packages','package_orders','settings','audit']) {
   assert.equal((await db.query('select relrowsecurity from pg_class where oid=$1::regclass',[`business_private.${table}`])).rows[0].relrowsecurity,true)
   await assert.rejects(asUser(ids.student,`select * from business_private.${table}`),e=>e.code==='42501')
  }
  await assert.rejects(asUser(null,'select xelay_business_workspace()',[],'anon'),e=>e.code==='42501')
  await assert.rejects(cmd(null,{type:'profile.save',profile,expectedRevision:0}),/AUTH_REQUIRED/)
 })
 await t.test('profiles cannot self-approve or impersonate another owner; moderation requires 2FA',async()=>{
  tutor=await cmd(ids.editor,{type:'profile.save',profile,expectedRevision:0});assert.equal(tutor.owner_id,ids.editor);assert.equal(tutor.status,'draft')
  assert.equal((await load(ids.student)).profiles.length,0)
  tutor=await cmd(ids.editor,{type:'profile.submit',id:tutor.id,expectedRevision:tutor.revision})
  await assert.rejects(cmd(ids.editor,{type:'profile.review',id:tutor.id,status:'approved',expectedRevision:tutor.revision}),/FORBIDDEN/)
  await assert.rejects(cmd(ids.admin,{type:'profile.review',id:tutor.id,status:'approved',expectedRevision:tutor.revision},'aal1'),/FORBIDDEN/)
  await assert.rejects(cmd(ids.admin,{type:'profile.review',id:tutor.id,status:'approved',expectedRevision:1}),/STALE/)
  tutor=await cmd(ids.admin,{type:'profile.review',id:tutor.id,status:'approved',expectedRevision:tutor.revision})
  assert.equal((await load(ids.student)).profiles.length,1)
 })
 await t.test('slots, student holds and snapshots prevent overlapping double bookings',async()=>{
  slot=await cmd(ids.editor,{type:'slot.add',tutorId:tutor.id,startsAt:date(2)})
  await assert.rejects(cmd(ids.stranger,{type:'slot.add',tutorId:tutor.id,startsAt:date(4)}),/FORBIDDEN/)
  await assert.rejects(cmd(ids.editor,{type:'slot.add',tutorId:tutor.id,startsAt:date(2.5)}),/OVERLAP/)
  booking=await cmd(ids.student,{type:'booking.request',slotId:slot.id,topic:'Integration by parts',price:1,commissionBps:0})
  assert.equal(booking.price_minor,40000);assert.equal(booking.commission_bps,1500);assert.equal(booking.snapshot.priceMinor,40000)
  await assert.rejects(cmd(ids.stranger,{type:'booking.request',slotId:slot.id,topic:'Other question'}),/SLOT_UNAVAILABLE/)
  assert.equal((await load(ids.stranger)).bookings.length,0);assert.equal((await load(ids.editor)).bookings.length,1)
  await assert.rejects(cmd(ids.student,{type:'booking.confirm',id:booking.id}),/STATE/)
  booking=await cmd(ids.editor,{type:'booking.confirm',id:booking.id});assert.equal(booking.status,'awaiting_payment')
  assert.equal((await load(ids.stranger)).slots.find(s=>s.id===slot.id).available,false)
  await assert.rejects(cmd(ids.editor,{type:'profile.save',profile:{...profile,minutes:45},expectedRevision:tutor.revision}),/DURATION_HAS_SLOTS/)
 })
 await t.test('no client or admin can fake payment; provider confirmation verifies amount and is idempotent',async()=>{
  await assert.rejects(cmd(ids.student,{type:'booking.demo-pay',id:booking.id,reference:'demo-forged'}),/UNKNOWN_ACTION/)
  await assert.rejects(pay(booking.id,'provider-order-001',40000,ids.student,'authenticated'),e=>e.code==='42501')
  await assert.rejects(pay(booking.id,'provider-order-001',1),/INVALID_PAYMENT/)
  await assert.rejects(pay(booking.id,'demo-forged',40000),/INVALID_PAYMENT/)
  booking=await pay(booking.id,'provider-order-001',40000);assert.equal(booking.status,'paid');assert.equal(booking.hold_until,null)
  assert.equal((await pay(booking.id,'provider-order-001',40000)).id,booking.id)
  await assert.rejects(cmd(ids.editor,{type:'booking.complete',id:booking.id}),/STATE/)
  await assert.rejects(cmd(ids.student,{type:'booking.review',id:booking.id,rating:5,text:'Good lesson'}),/STATE/)
  const s=await cmd(ids.editor,{type:'slot.add',tutorId:tutor.id,startsAt:date(5)})
  const another=await cmd(ids.stranger,{type:'booking.request',slotId:s.id,topic:'Different lesson, same attempted receipt'})
  await cmd(ids.editor,{type:'booking.confirm',id:another.id})
  await assert.rejects(pay(another.id,'provider-order-001',40000),e=>e.code==='23505')
  assert.equal((await load(ids.stranger)).bookings.find(b=>b.id===another.id).status,'awaiting_payment')
 })
 await t.test('paid cancellation creates dispute, resolution needs 2FA; history and price persist',async()=>{
  booking=await cmd(ids.student,{type:'booking.cancel',id:booking.id,note:'Cannot attend this time'});assert.equal(booking.status,'disputed')
  await assert.rejects(cmd(ids.editor,{type:'booking.resolve',id:booking.id,outcome:'cancelled',note:'Tutor is not moderator'}),/STATE/)
  booking=await cmd(ids.admin,{type:'booking.resolve',id:booking.id,outcome:'cancelled',note:'Refund must be processed separately'})
  assert.equal(booking.status,'cancelled');assert.equal(booking.payment_reference,'provider-order-001');assert.equal(booking.price_minor,40000)
 })
 await t.test('expired hold can be rebooked; late provider payment cannot steal replacement slot',async()=>{
  const s=await cmd(ids.editor,{type:'slot.add',tutorId:tutor.id,startsAt:date(4)})
  const first=await cmd(ids.student,{type:'booking.request',slotId:s.id,topic:'Late payment example'})
  await cmd(ids.editor,{type:'booking.confirm',id:first.id})
  await db.query("update business_private.bookings set hold_until=now()-interval '1 minute' where id=$1",[first.id])
  assert.equal((await load(ids.student)).bookings.find(b=>b.id===first.id).status,'expired')
  const second=await cmd(ids.stranger,{type:'booking.request',slotId:s.id,topic:'New available time'})
  assert.equal(second.status,'requested')
  await assert.rejects(pay(first.id,'provider-late-001',40000),/LATE_PAYMENT/)
 })
 await t.test('completion is a two-party decision and review is only after attendance',async()=>{
  const s=await cmd(ids.editor,{type:'slot.add',tutorId:tutor.id,startsAt:date(7)})
  let b=await cmd(ids.student,{type:'booking.request',slotId:s.id,topic:'Completed lesson example'})
  await cmd(ids.editor,{type:'booking.confirm',id:b.id});await pay(b.id,'provider-completion-001',40000)
  await db.query("update business_private.bookings set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1",[b.id])
  b=await cmd(ids.editor,{type:'booking.complete',id:b.id});assert.equal(b.status,'completion_requested')
  await assert.rejects(cmd(ids.editor,{type:'booking.accept',id:b.id}),/STATE/)
  await assert.rejects(cmd(ids.stranger,{type:'booking.accept',id:b.id}),/FORBIDDEN/)
  b=await cmd(ids.student,{type:'booking.accept',id:b.id});assert.equal(b.status,'completed')
  b=await cmd(ids.student,{type:'booking.review',id:b.id,rating:5,text:'Detailed explanation and useful examples'})
  assert.equal(b.review.rating,5)
  await assert.rejects(cmd(ids.student,{type:'booking.review',id:b.id,rating:1,text:'Replace the review'}),/STATE/)
 })
 await t.test('student cannot reserve overlapping times with different tutors',async()=>{
  let p=await cmd(ids.school,{type:'profile.save',profile:{...profile,name:'Second tutor'},expectedRevision:0})
  p=await cmd(ids.school,{type:'profile.submit',id:p.id,expectedRevision:p.revision})
  p=await cmd(ids.admin,{type:'profile.review',id:p.id,expectedRevision:p.revision,status:'approved'})
  const a=await cmd(ids.editor,{type:'slot.add',tutorId:tutor.id,startsAt:date(12)})
  const b=await cmd(ids.school,{type:'slot.add',tutorId:p.id,startsAt:date(12.5)})
  await cmd(ids.student,{type:'booking.request',slotId:a.id,topic:'First confirmed topic'})
  await assert.rejects(cmd(ids.student,{type:'booking.request',slotId:b.id,topic:'Conflicting student time'}),/SLOT_UNAVAILABLE/)
 })
 await t.test('custom quote request is owner-only and drafts remain hidden until sent',async()=>{
  const companyId=await fx.approveOrganization('company')
  const request={type:'package.request',companyId,kind:'company',message:'Need a larger hiring team and ten active opportunities.'}
  await assert.rejects(cmd(ids.stranger,request),/FORBIDDEN/)
  const r=await cmd(ids.company,request)
  const terms={title:'Custom hiring package',amountMinor:750000,days:60,activeOffers:10,seats:8,candidateSearch:true,commissionBps:0,details:'Ten publications and eight seats for sixty days.',expiresAt:date(72)}
  await assert.rejects(cmd(ids.admin,{type:'package.draft',requestId:r.id,terms:{...terms,amountMinor:-1}}),/INVALID_TERMS/)
  await assert.rejects(cmd(ids.company,{type:'package.draft',requestId:r.id,terms}),/FORBIDDEN/)
  let q=await cmd(ids.admin,{type:'package.draft',requestId:r.id,terms})
  assert.equal((await load(ids.company)).packages.length,0)
  assert.equal((await load(ids.stranger)).requests.length,0)
  q=await cmd(ids.admin,{type:'package.send',id:q.id,expectedRevision:q.revision})
  await assert.rejects(cmd(ids.admin,{type:'package.update',id:q.id,expectedRevision:q.revision,terms:{...terms,amountMinor:999}}),/IMMUTABLE/)
  await assert.rejects(cmd(ids.stranger,{type:'package.respond',id:q.id,expectedRevision:q.revision,accepted:true}),/FORBIDDEN/)
  await assert.rejects(cmd(ids.company,{type:'package.respond',id:q.id,expectedRevision:1,accepted:true}),/STALE/)
  q=await cmd(ids.company,{type:'package.respond',id:q.id,expectedRevision:q.revision,accepted:true})
  assert.deepEqual(q.accepted_terms,terms)
  const state=await load(ids.company);assert.equal(state.orders.length,1);assert.equal(state.orders[0].status,'awaiting_payment');assert.equal(state.orders[0].amount_minor,750000)
  await assert.rejects(cmd(ids.company,{type:'package.respond',id:q.id,expectedRevision:q.revision,accepted:true}),/STATE/)
  assert.equal((await load(ids.company)).orders.length,1)
  let expired=await cmd(ids.admin,{type:'package.draft',requestId:r.id,terms})
  expired=await cmd(ids.admin,{type:'package.send',id:expired.id,expectedRevision:expired.revision})
  await db.query("update business_private.packages set terms=jsonb_set(terms,'{expiresAt}',to_jsonb((now()-interval '1 hour')::text)) where id=$1",[expired.id])
  await assert.rejects(cmd(ids.company,{type:'package.respond',id:expired.id,expectedRevision:expired.revision,accepted:true}),/STATE/)
  assert.equal((await load(ids.company)).orders.length,1)
 })
 await t.test('live adapter decodes real persisted SQL DTOs with scoped snapshots',async()=>{
  const clientFor=user=>({rpc:async(name,args)=>{
   try { return {data:name==='xelay_business_workspace'?await load(user):await cmd(user,args.command),error:null} }
   catch(error){return {data:null,error:{message:error.message}}}
  }})
  const studentRepo=createSupabaseBusinessRepository(clientFor(ids.student))
  const studentState=await studentRepo.load()
  assert.equal(studentState.tutoring.bookings.find(b=>b.id===booking.id).price,400)
  assert.equal(studentState.tutoring.bookings.find(b=>b.id===booking.id).commissionBps,1500)
  assert.equal(studentState.packages.packages.length,0)
  const companyState=await createSupabaseBusinessRepository(clientFor(ids.company)).load()
  assert.equal(companyState.packages.orders[0].amountMinor,750000)
  assert.equal(companyState.packages.orders[0].status,'awaiting_payment')
  assert.equal(companyState.packages.packages.find(q=>q.status==='accepted').ownerId,ids.company)
 })
})
