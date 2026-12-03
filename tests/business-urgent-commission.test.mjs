import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {opportunitiesPlusFixture} from './helpers/opportunitiesPlusFixture.mjs'
import {businessReleaseMigrations} from '../scripts/business-release-migrations.mjs'

test('urgent lesson: agreement, commission, deadline, dispute and payment races', {timeout:120000}, async t => {
 const f=await opportunitiesPlusFixture();t.after(()=>f.close());const {db,run,ids}=f
 await db.exec(`alter table universities add column is_active boolean default true;create table academic_units(id uuid primary key,name text,university_id uuid,is_active boolean);create table academic_specialties(id uuid primary key,name text,academic_unit_id uuid,university_id uuid,is_active boolean);alter table profiles add specialty_id uuid;alter table profiles add experience text;`)
 for(const file of businessReleaseMigrations)await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'))
 await db.exec('update business_private.settings set enabled=true')
 const rpc=async(who,name,data,options)=>(await run(who,`select ${name}($1::jsonb) data`,[JSON.stringify(data)],options))[0].data
 const cmd=(who,type,data={},opts)=>rpc(who,'xelay_tutoring_command',{type,...data},opts)
 const fees=(who,action='list')=>rpc(who,'xelay_business_commissions',{action})
 const workspace=async who=>(await run(who,'select xelay_tutoring_workspace() data'))[0].data
 const service=async(action,user,data)=>(await run(null,'select xelay_business_checkout_service($1,$2,$3::jsonb) data',[action,user,JSON.stringify(data)],{service:true}))[0].data
 const tutor=(await db.query("insert into business_private.tutors(owner_id,status,data,price_minor,minutes)values($1,'approved',$2,40000,60)returning id",[ids.editor,JSON.stringify({name:'Tutor',subject:'Math'})])).rows[0].id
 const offer=(await db.query("insert into business_private.tutor_offers(tutor_id,title,subject,description,price_minor,minutes,status)values($1,'Math lesson','Math','A complete explanation of mathematics and exercises',40000,60,'published')returning id",[tutor])).rows[0].id
 let n=0
 async function arrange(policy=true){
  const startsAt=new Date(Date.now()+(++n)*3600000).toISOString()
  const r=await cmd('student','urgent.create',{subject:'Math',topic:'Please explain integrals',budget:500,startsAt,minutes:60})
  const q=await cmd('editor','urgent.reply',{requestId:r.id,offerId:offer,price:400,message:'We can cover integrals',...(policy?{commissionPolicy:'urgent-confirmation-v1'}:{})})
  if(!policy) await db.query('update business_private.urgent_replies set commission_policy=null where id=$1',[q.id]) // Existing pre-policy reply.
  return {r,q}
 }
 await t.test('omitting commission policy cannot bypass fees; unconfirmed request expires without charge',async()=>{
  const startsAt=new Date(Date.now()+20*3600000).toISOString()
  const r=await cmd('student','urgent.create',{subject:'Math',topic:'Explain probability',budget:500,startsAt,minutes:60})
  const q=await cmd('editor','urgent.reply',{requestId:r.id,offerId:offer,price:400,message:'Can explain probability'})
  assert.equal((await db.query('select commission_policy from business_private.urgent_replies where id=$1',[q.id])).rows[0].commission_policy,'urgent-confirmation-v1')
  const b=await cmd('student','urgent.accept',{id:q.id});assert.equal((await fees('editor')).dueMinor,0)
  await db.query("update business_private.bookings set hold_until=now()-interval '1 minute' where id=$1",[b.id])
  await assert.rejects(cmd('editor','booking.confirm',{id:b.id}),/HOLD_EXPIRED/)
  assert.equal((await fees('editor')).dueMinor,0)
 })
 let first
 await t.test('only the chosen tutor final confirmation accrues one fixed 15% fee',async()=>{
  const {q}=await arrange();assert.equal((await fees('editor')).dueMinor,0)
  await assert.rejects(cmd('editor','urgent.accept',{id:q.id}),/FORBIDDEN/)
  await assert.rejects(cmd('stranger','urgent.accept',{id:q.id}),/FORBIDDEN/)
  first=await cmd('student','urgent.accept',{id:q.id})
  assert.equal(first.status,'requested');assert.equal((await fees('editor')).dueMinor,0)
  await assert.rejects(cmd('student','booking.confirm',{id:first.id}))
  await assert.rejects(cmd('stranger','booking.confirm',{id:first.id}))
  await cmd('editor','booking.confirm',{id:first.id})
  await assert.rejects(cmd('editor','booking.confirm',{id:first.id}))
  assert.equal((await fees('editor')).dueMinor,6000)
  await assert.rejects(cmd('student','urgent.accept',{id:q.id}))
  assert.equal((await fees('editor')).charges.length,1)
  const b=(await workspace('student')).bookings.find(b=>b.id===first.id)
  assert.equal(b.commissionPolicy,'urgent-confirmation-v1');assert.equal(b.commissionState,'due')
  assert.equal((await workspace('stranger')).bookings.length,0)
 })
 await t.test('pre-start cancellation releases calendar and invoice; late approval requires review',async()=>{
  const i=await fees('editor','invoice')
  const checkout=await service('prepare',ids.editor,{kind:'commission',orderId:i.id,mode:'test',reference:'xelay_biz_'+randomUUID(),termsVersion:'business-2026-12-02'})
  await assert.rejects(cmd('stranger','booking.cancel',{id:first.id,note:'Cannot attend'}),/FORBIDDEN/)
  await cmd('student','booking.cancel',{id:first.id,note:'Cannot attend today'})
  const state=await fees('editor');assert.equal(state.dueMinor,0);assert.equal(state.charges[0].status,'void');assert.equal(state.invoices[0].status,'voided')
  assert.equal((await db.query('select business_private.booking_reserves(b) ok from business_private.bookings b where id=$1',[first.id])).rows[0].ok,false)
  await service('event',null,{reference:checkout.reference,mode:'test',amountMinor:6000,currency:'UAH',status:'Approved',fingerprint:'late-payment'})
  assert.equal((await fees('editor')).paidMinor,0)
  assert.equal((await fees('editor')).invoices[0].status,'review')
 })
 let second
 await t.test('server deadline rejects cancellation, dispute freezes fee, only admin with 2FA can resolve',async()=>{
  const {q}=await arrange();second=await cmd('student','urgent.accept',{id:q.id});await cmd('editor','booking.confirm',{id:second.id})
  await db.query("update business_private.bookings set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1",[second.id])
  await assert.rejects(cmd('editor','booking.cancel',{id:second.id,note:'Cannot attend'}),/CANCELLATION_CLOSED/)
  await cmd('student','booking.dispute',{id:second.id,note:'The tutor did not arrive'})
  assert.equal((await fees('editor')).dueMinor,0);assert.equal((await fees('editor')).reviewMinor,6000)
  await assert.rejects(cmd('editor','booking.resolve',{id:second.id,outcome:'completed',note:'The lesson took place'}),/FORBIDDEN/)
  await assert.rejects(cmd('admin','booking.resolve',{id:second.id,outcome:'cancelled',note:'Confirmed absence'},{aal:'aal1'}),/FORBIDDEN/)
  await cmd('admin','booking.resolve',{id:second.id,outcome:'cancelled',note:'Confirmed absence; cancel commission'})
  assert.equal((await fees('editor')).dueMinor,0);assert.equal((await fees('editor')).reviewMinor,0)
  const events=(await db.query("select count(*) n from business_private.notification_events where source_id=$1 and source_kind='booking_review'",[second.id])).rows[0]
  assert.ok(Number(events.n)>0)
 })
 await t.test('paid fee is marked for refund, never pretends a bank refund happened',async()=>{
  const {q}=await arrange();const b=await cmd('student','urgent.accept',{id:q.id});await cmd('editor','booking.confirm',{id:b.id});const i=await fees('editor','invoice')
  const checkout=await service('prepare',ids.editor,{kind:'commission',orderId:i.id,mode:'test',reference:'xelay_biz_'+randomUUID(),termsVersion:'business-2026-12-02'})
  await service('event',null,{reference:checkout.reference,mode:'test',amountMinor:6000,currency:'UAH',status:'Approved',fingerprint:'paid'})
  await cmd('editor','booking.cancel',{id:b.id,note:'Emergency prevents lesson'})
  assert.equal((await fees('editor')).charges.find(x=>x.source_id===b.id).status,'credit_due')
  assert.equal((await fees('editor')).reviewMinor,6000)
 })
 await t.test('old replies retain old terms, completed lesson does not duplicate urgent fee',async()=>{
  const old=await arrange(false);const oldB=await cmd('student','urgent.accept',{id:old.q.id})
  assert.equal((await fees('editor')).charges.some(x=>x.source_id===oldB.id),false)
  const {q}=await arrange();const b=await cmd('student','urgent.accept',{id:q.id});await cmd('editor','booking.confirm',{id:b.id})
  await db.query("update business_private.bookings set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1",[b.id])
  await cmd('editor','booking.complete',{id:b.id});await cmd('student','booking.accept',{id:b.id})
  assert.equal((await fees('editor')).charges.filter(x=>x.source_id===b.id).length,1)
  await cmd('student','booking.dispute',{id:b.id,note:'Need review of this lesson'})
  await cmd('admin','booking.resolve',{id:b.id,outcome:'completed',note:'Reviewed chat and confirmed lesson'})
  assert.equal((await fees('editor')).charges.find(x=>x.source_id===b.id).needs_review,false)
  assert.ok((await workspace('admin')).bookings.some(x=>x.recentPairCancellations>=3))
  assert.equal((await workspace('student')).bookings.some(x=>'recentPairCancellations' in x),false)
 })
})
