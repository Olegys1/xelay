import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {randomUUID,createHmac} from 'node:crypto'
import {opportunitiesPlusFixture} from './helpers/opportunitiesPlusFixture.mjs'
import {teacherModuleLoader} from './helpers/loadTeacherModule.mjs'
import {businessReleaseMigrations} from '../scripts/business-release-migrations.mjs'

test('direct service payments accrue only Xelay commission and settle it separately',{timeout:120000},async t=>{
 const f=await opportunitiesPlusFixture();t.after(()=>f.close());const {db,run,ids}=f
 await db.exec(`alter table universities add column is_active boolean default true;create table academic_units(id uuid primary key,name text,university_id uuid,is_active boolean);create table academic_specialties(id uuid primary key,name text,academic_unit_id uuid,university_id uuid,is_active boolean);alter table profiles add specialty_id uuid;alter table profiles add experience text;`)
 for(const file of businessReleaseMigrations)await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'))
 await db.exec('update business_private.settings set enabled=true')
 const rpc=async(who,name,data)=>(await run(who,`select ${name}($1::jsonb) data`,[JSON.stringify(data)]))[0].data
 const commission=(who,action,id)=>rpc(who,'xelay_business_commissions',{action,id})
 const service=async(action,user,data)=>(await run(null,'select xelay_business_checkout_service($1,$2,$3::jsonb) data',[action,user,JSON.stringify(data)],{service:true}))[0].data
 const svc={rpc:async(n,p)=>{try{return{data:await service(p.p_action,p.p_user_id,p.p_data),error:null}}catch(e){return{data:null,error:{message:e.message}}}}}
 const {applyBusinessPayment,signedBusinessCheckout}=teacherModuleLoader()('server/businessBilling.ts')
 const cfg={mode:'test',merchant:'fixture',secret:'fixture-secret',domain:'example.test',origin:'https://example.test',checkoutAvailable:true,callbacksAvailable:true}
 const pay=(c,status='Approved',extra={})=>{const p={merchantAccount:cfg.merchant,orderReference:c.reference,amount:c.amount_minor/100,currency:'UAH',authCode:'fixture',cardPan:'411111****1111',transactionStatus:status,reasonCode:1100,...extra};p.merchantSignature=createHmac('md5',cfg.secret).update(['merchantAccount','orderReference','amount','currency','authCode','cardPan','transactionStatus','reasonCode'].map(k=>p[k]).join(';')).digest('hex');return applyBusinessPayment(svc,p,cfg)}
 const prepare=(invoice,user)=>service('prepare',user,{kind:'commission',orderId:invoice.id,mode:'test',reference:'xelay_biz_'+randomUUID(),termsVersion:'business-2026-12-02'})
 const tutor=(await db.query("insert into business_private.tutors(owner_id,status,data,price_minor,minutes)values($1,'approved',$2,100000,60)returning id",[ids.editor,JSON.stringify({name:'Tutor',subject:'Mathematics'})])).rows[0].id
 const slot=(await db.query("insert into business_private.slots(tutor_id,starts_at,ends_at)values($1,now()+interval '1 day',now()+interval '25 hours')returning id",[tutor])).rows[0].id
 const booking=(await db.query("insert into business_private.bookings(tutor_id,slot_id,student_id,status,topic,starts_at,ends_at,price_minor,snapshot,hold_until)values($1,$2,$3,'requested','Integration',now()+interval '1 day',now()+interval '25 hours',100000,$4,now()+interval '15 minutes')returning id",[tutor,slot,ids.student,JSON.stringify({subject:'Mathematics',tutorName:'Tutor'})])).rows[0].id
 const tc=(who,type)=>rpc(who,'xelay_tutoring_command',{type,id:booking})
 await t.test('confirming time does not claim payment or accrue a fee; confirmed time remains reserved',async()=>{
  const b=await tc('editor','booking.confirm');assert.equal(b.status,'confirmed');assert.equal(b.hold_until,null)
  assert.equal((await commission('editor','list')).dueMinor,0)
  await assert.rejects(tc('editor','booking.complete'),/STATE/)
  assert.equal((await db.query('select business_private.booking_reserves(b) ok from business_private.bookings b where id=$1',[booking])).rows[0].ok,true)
 })
 let invoice,checkout
 await t.test('student confirmation accrues exactly 15%, cannot be forged by tutor or stranger',async()=>{
  await db.query("update business_private.bookings set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1",[booking])
  await tc('editor','booking.complete');assert.equal((await commission('editor','list')).dueMinor,0)
  await assert.rejects(tc('editor','booking.accept'),/STATE|FORBIDDEN/);await assert.rejects(tc('stranger','booking.accept'),/STATE|FORBIDDEN/)
  await tc('student','booking.accept');assert.equal((await commission('editor','list')).dueMinor,15000)
  await assert.rejects(tc('student','booking.accept'));assert.equal((await commission('editor','list')).charges.length,1)
  assert.equal((await commission('student','list')).charges.length,0)
  for(const table of ['service_charges','ticket_receipts','commission_invoices','commission_audit'])await assert.rejects(run('editor','select * from business_private.'+table),e=>e.code==='42501')
 })
 await t.test('one invoice, immutable fee price, owner-only payment; replay never settles twice',async()=>{
  invoice=await commission('editor','invoice');assert.equal(invoice.amount_minor,15000);assert.equal((await commission('editor','invoice')).id,invoice.id)
  await assert.rejects(prepare(invoice,ids.student));checkout=await prepare(invoice,ids.editor)
  assert.equal(signedBusinessCheckout(checkout,ids.editor,cfg).fields.amount,150)
  await assert.rejects(pay(checkout,'Approved',{amount:1000}));await pay(checkout);await pay(checkout)
  assert.equal((await commission('editor','list')).paidMinor,15000);assert.equal((await commission('editor','list')).dueMinor,0)
  await pay(checkout,'Declined');assert.equal((await commission('editor','list')).paidMinor,15000)
 })
 await t.test('refund of platform fee reopens that fee, never fabricates a refund of lesson money',async()=>{
  await pay(checkout,'Refunded');await pay(checkout,'Refunded');await pay(checkout)
  assert.equal((await commission('editor','list')).dueMinor,15000);assert.equal((await commission('editor','list')).paidMinor,0)
  assert.equal((await db.query('select status from business_private.bookings where id=$1',[booking])).rows[0].status,'completed')
 })
 const organizer=(await db.query("insert into business_private.organizer_profiles(owner_id,status,data)values($1,'approved','{}')returning id",[ids.company])).rows[0].id
 const event=(await db.query("insert into business_private.organizer_events(organizer_id,data)values($1,'{}')returning id",[organizer])).rows[0].id
 const registration=async(price=1000)=>(await db.query("insert into business_private.event_registrations(event_id,organizer_id,student_id,student_name,contact,note,status,snapshot)values($1,$2,$3,'Student','student@example.test','','accepted',$4)returning id",[event,organizer,ids.student,JSON.stringify({price,title:'Test workshop'})])).rows[0].id
 let ticket,ticketInvoice,ticketCheckout
 await t.test('accepted attendance is not payment; both sides confirm direct ticket payment and exactly 5%',async()=>{
  ticket=await registration();assert.equal((await commission('company','list')).dueMinor,0)
  await assert.rejects(commission('student','ticket.report',ticket));await assert.rejects(commission('stranger','ticket.report',ticket))
  await commission('company','ticket.report',ticket);assert.equal((await commission('company','list')).dueMinor,0)
  assert.equal((await commission('student','list')).tickets.find(x=>x.id===ticket).status,'reported')
  assert.equal((await commission('company','list')).tickets.find(x=>x.id===ticket).base_minor,100000)
  await assert.rejects(commission('company','ticket.confirm',ticket));await commission('student','ticket.confirm',ticket);await commission('student','ticket.confirm',ticket)
  assert.equal((await commission('company','list')).dueMinor,5000);assert.equal((await commission('stranger','list')).tickets.length,0)
  ticketInvoice=await commission('company','invoice');ticketCheckout=await prepare(ticketInvoice,ids.company)
 })
 await t.test('dispute freezes prepared checkout; late approved payment goes to review, not fee settlement',async()=>{
  await commission('student','ticket.dispute',ticket);assert.equal((await commission('company','list')).reviewMinor,5000)
  await assert.rejects(prepare(ticketInvoice,ids.company));await pay(ticketCheckout)
  assert.equal((await commission('company','list')).invoices[0].status,'review');assert.equal((await commission('company','list')).paidMinor,0)
  await pay(ticketCheckout,'Refunded')
  await commission('company','ticket.refund_report',ticket);await assert.rejects(commission('company','ticket.refund_confirm',ticket));await commission('student','ticket.refund_confirm',ticket)
  assert.equal((await commission('company','list')).charges[0].status,'void')
 })
 await t.test('expired fee invoice releases allocation; a late approval cannot pay its replacement',async()=>{
  const i=await commission('editor','invoice'),c=await prepare(i,ids.editor)
  await service('event',null,{reference:c.reference,mode:'test',amountMinor:15000,currency:'UAH',status:'Expired',fingerprint:'fixture-expiration'})
  const replacement=await commission('editor','invoice');assert.notEqual(replacement.id,i.id)
  await pay(c);assert.equal((await commission('editor','list')).paidMinor,0);assert.equal((await commission('editor','list')).dueMinor,15000)
  assert.equal((await db.query('select invoice_id from business_private.service_charges where source_id=$1',[booking])).rows[0].invoice_id,replacement.id)
 })
})
