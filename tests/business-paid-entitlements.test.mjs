import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { opportunitiesPlusFixture } from './helpers/opportunitiesPlusFixture.mjs'

const migrations=['20261202154729_business_tutoring_foundation.sql','20261202184009_business_tutor_organizer_launch_core.sql','20261202184011_business_paid_entitlements.sql','20261202184209_business_notification_inbox.sql']
test('paid business entitlements are server-priced, exactly-once and enforce publication/team/application quotas', {timeout:120000}, async t=>{
 const f=await opportunitiesPlusFixture();t.after(()=>f.close());const {db,ids,run,command}=f
 for(const name of migrations)await db.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'))
 await db.exec('update business_private.settings set enabled=true')
 const rpc=async(who,name,args=[])=>(await run(who,`select ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) data`,args))[0].data
 const order=(who,c)=>rpc(who,'xelay_business_plan_order',[JSON.stringify(c)])
 const plans=(who,company=null)=>rpc(who,'xelay_business_plans',[company])
 const pay=async(o,{event='evt-'+randomUUID(),reference='provider-'+o.id,amount=o.amount_minor,currency='UAH',state='approved',mode='live',service=true,who=null}={})=>(await run(who,'select xelay_business_plan_payment($1,$2,$3,$4,$5,$6,$7) data',[o.id,event,reference,amount,currency,state,mode],{service}))[0].data
 const paidUntil=async(scope)=>(await db.query('select paid_until::text until from business_private.entitlements where scope_id=$1',[scope])).rows[0]?.until
 async function approve(name){const data=f.organization(name);await command(name,{type:'company.save',company:data});await command(name,{type:'company.submit',id:data.id});const revision=(await db.query('select revision from opportunities_companies where id=$1',[data.id])).rows[0].revision;await command('admin',{type:'company.review',id:data.id,expectedRevision:revision,status:'approved',note:'Verified local fixture'});return data.id}
 const company=await approve('company'),school=await approve('school')
 const buy=(planId='company-team',companyId=company)=>({planId,companyId,requestKey:randomUUID(),acceptedTerms:true})
 let first,collision,firstEvent,firstRef,firstUntil,published=[],pendingFourth,memberOne,applicationId

 await t.test('closed tables and service-only settlement',async()=>{
  for(const table of ['plan_catalog','plan_orders','entitlements','payment_events']){
   assert.equal((await db.query('select relrowsecurity from pg_class where oid=$1::regclass',['business_private.'+table])).rows[0].relrowsecurity,true)
   await assert.rejects(run('student','select * from business_private.'+table),e=>e.code==='42501')
  }
  await assert.rejects(run(null,"select xelay_business_plan_order('{}')"),e=>e.code==='42501')
  await assert.rejects(pay({id:randomUUID(),amount_minor:1},{who:'admin',service:false}),e=>e.code==='42501')
  await assert.rejects(run('company',"select business_private.settle_plan(gen_random_uuid(),'event','reference',1,'UAH','approved','live')"),e=>e.code==='42501')
 })

 await t.test('ownership, audience, unagreed prices and explicit terms are enforced',async()=>{
  await assert.rejects(order('stranger',buy()),/FORBIDDEN/)
  await assert.rejects(plans('stranger',company),/FORBIDDEN/)
  await assert.rejects(order('company',buy('school-course')),/PLAN_AUDIENCE/)
  await assert.rejects(order('school',buy('school-team',school)),/PLAN_UNAVAILABLE/)
  await assert.rejects(order('school',buy('school-scale',school)),/PLAN_UNAVAILABLE/)
  await assert.rejects(order('student',buy('organizer-event',null)),/ORGANIZER_UNVERIFIED/)
  await assert.rejects(order('company',{...buy(),acceptedTerms:'true'}),/TERMS_REQUIRED/)
  await assert.rejects(order('company',{...buy(),packageId:randomUUID()}),/PLAN_UNAVAILABLE/)
  await assert.rejects(order('company',buy('tutor-free',null)),/PLAN_UNAVAILABLE/)
 })

 await t.test('order ignores browser price, owner and mode; replay preserves order identity',async()=>{
  const request={...buy(),amountMinor:1,price:1,ownerId:ids.stranger,mode:'test',terms:{days:10000,activeOffers:10000}}
  first=await order('company',request)
  assert.equal(first.amount_minor,145000);assert.equal(first.owner_id,ids.company);assert.equal(first.mode,'live');assert.equal(first.terms.activeOffers,3);assert.equal(first.terms.days,30)
  assert.equal((await order('company',request)).id,first.id)
  await assert.rejects(order('company',{...request,planId:'company-scale'}),/IDEMPOTENCY_CONFLICT/)
  collision=await order('company',buy('company-scale'))
  assert.notEqual(collision.id,first.id)
 })

 await t.test('invalid amount, currency, mode and local reference never activate the order',async()=>{
  for(const override of [{amount:1},{amount:null},{currency:'USD'},{currency:null},{mode:'test'},{mode:null},{state:null},{reference:'local-forged-live'}]) await assert.rejects(pay(first,override),/INVALID_PAYMENT|PAYMENT_STATE/)
  assert.equal((await plans('company',company)).entitlement.active,false)
  assert.equal((await db.query('select status from business_private.plan_orders where id=$1',[first.id])).rows[0].status,'pending')
 })

 await t.test('one verified payment activates only server terms; event/reference replay cannot extend access',async()=>{
  firstEvent='provider-event-'+randomUUID();firstRef='provider-ref-'+randomUUID()
  const paid=await pay(first,{event:firstEvent,reference:firstRef})
  assert.equal(paid.status,'paid');firstUntil=await paidUntil(company)
  assert.equal((await plans('company',company)).entitlement.active,true)
  assert.equal((await pay(first,{event:firstEvent,reference:firstRef})).status,'paid')
  await assert.rejects(pay(first,{event:firstEvent,reference:'different-provider-ref'}),/PAYMENT_CONFLICT/)
  assert.equal((await pay(first,{event:'another-approved-event',reference:firstRef})).status,'paid')
  assert.equal(await paidUntil(company),firstUntil)
  assert.equal((await db.query("select count(*)::int n from business_private.payment_events where order_id=$1 and state='approved'",[first.id])).rows[0].n,2)
  await assert.rejects(order('company',buy('company-start')),/ACTIVE_PLAN/)
 })

 async function draftOffer(){const item=f.offer(company);await command('company',{type:'opportunity.save',opportunity:item});await command('company',{type:'opportunity.submit',id:item.id});const revision=(await db.query('select revision from opportunities_items where id=$1',[item.id])).rows[0].revision;return {...item,revision}}
 const approveOffer=item=>command('admin',{type:'opportunity.review',id:item.id,expectedRevision:item.revision,status:'approved',note:''})
 await t.test('publication count uses active offers and cannot revive an expired offer over quota',async()=>{
  for(let i=0;i<3;i++){const item=await draftOffer();await approveOffer(item);published.push(item)}
  pendingFourth=await draftOffer();await assert.rejects(approveOffer(pendingFourth),/PUBLICATION_LIMIT/)
  assert.equal((await db.query('select status from opportunities_items where id=$1',[pendingFourth.id])).rows[0].status,'pending')
  await db.query("update opportunities_items set deadline=current_date-1 where id=$1",[published[0].id])
  await approveOffer(pendingFourth)
  await assert.rejects(db.query('update opportunities_items set deadline=null where id=$1',[published[0].id]),/PUBLICATION_LIMIT/)
 })

 await t.test('team seats include owner, reserve pending invitations and release revoked seats',async()=>{
  await command('company',{type:'company.invite',companyId:company,email:'editor@example.test',role:'editor'})
  memberOne=(await db.query('select id from opportunities_members where company_id=$1 and user_id=$2',[company,ids.editor])).rows[0].id
  await command('company',{type:'company.invite',companyId:company,email:'stranger@example.test',role:'recruiter'})
  await assert.rejects(command('company',{type:'company.invite',companyId:company,email:'student@example.test',role:'recruiter'}),/SEAT_LIMIT/)
  await command('editor',{type:'company.member',id:memberOne,status:'accepted'})
  await command('company',{type:'company.member',id:memberOne,status:'revoked'})
  await command('company',{type:'company.invite',companyId:company,email:'student@example.test',role:'recruiter'})
  assert.equal((await db.query("select count(*)::int n from opportunities_members where company_id=$1 and status in('pending','accepted')",[company])).rows[0].n,2)
 })

 await t.test('active subscription accepts student applications',async()=>{
  await command('student',{type:'application.submit',opportunityId:published[1].id,contact:'student@example.test',message:'Подаю заявку',consent:true})
  applicationId=(await db.query('select id from opportunities_applications where opportunity_id=$1',[published[1].id])).rows[0].id
  assert.ok(applicationId)
 })

 await t.test('second pending order cannot replace active entitlement; refund preserves first plan',async()=>{
  await assert.rejects(pay(collision,{reference:firstRef}),e=>e.code==='23505')
  const secondRef='collision-ref-'+randomUUID()
  const paid=await pay(collision,{reference:secondRef,event:'collision-approved'})
  assert.equal(paid.status,'refund_pending');assert.equal(await paidUntil(company),firstUntil)
  assert.equal((await db.query('select order_id from business_private.entitlements where scope_id=$1',[company])).rows[0].order_id,first.id)
  assert.equal((await pay(collision,{reference:secondRef,event:'collision-approved-retry'})).status,'refund_pending')
  assert.equal((await pay(collision,{reference:secondRef,event:'collision-refunded',state:'refunded'})).status,'refunded')
  assert.equal(await paidUntil(company),firstUntil)
  assert.equal((await pay(collision,{reference:secondRef,event:'collision-refunded-again',state:'refunded'})).status,'refunded')
 })

 await t.test('refund removes its own access, blocks new apps/publication and preserves existing conversation',async()=>{
  await pay(first,{event:'first-refunded',reference:firstRef,state:'refunded'})
  assert.equal(await paidUntil(company),undefined)
  await assert.rejects(command('student',{type:'application.submit',opportunityId:published[2].id,contact:'student@example.test',message:'Ще одна заявка',consent:true}),/PLAN_EXPIRED/)
  await command('company',{type:'application.message',id:applicationId,body:'Ваш попередній відгук збережено.'})
  const item=await draftOffer();await assert.rejects(approveOffer(item),/PUBLICATION_LIMIT/)
  await assert.rejects(command('stranger',{type:'company.member',id:(await db.query('select id from opportunities_members where company_id=$1 and user_id=$2',[company,ids.stranger])).rows[0].id,status:'accepted'}),/SEAT_LIMIT/)
  assert.equal((await pay(first,{event:firstEvent,reference:firstRef})).status,'refunded','old approved event cannot resurrect refunded access')
  await assert.rejects(pay(first,{event:'forged-new-approval',reference:firstRef}),/PAYMENT_STATE/)
 })

 await t.test('test-mode fixture orders reject live mode and still cannot be selected by browser',async()=>{
  const o=await order('school',buy('school-course',school))
  await db.query("update business_private.plan_orders set mode='test' where id=$1",[o.id])
  await assert.rejects(pay(o),/INVALID_PAYMENT/)
  assert.equal((await pay(o,{mode:'test',reference:'local-test-provider'})).status,'paid')
 })

 await t.test('only verified organizers can buy; publication quota uses profile lock and existing paid scope',async()=>{
  const org=randomUUID()
  await db.query("insert into business_private.organizer_profiles(id,owner_id,status,data)values($1,$2,'pending',$3)",[org,ids.editor,JSON.stringify({name:'Events'})])
  await assert.rejects(order('editor',buy('organizer-event',null)),/ORGANIZER_UNVERIFIED/)
  await db.query("update business_private.organizer_profiles set status='approved' where id=$1",[org])
  const o=await order('editor',buy('organizer-event',null));await pay(o)
  async function eventRow(){const id=randomUUID(),now=Date.now(),data={title:'Подія для студентів',description:'Зустріч про перші кроки в професії з відкритими запитаннями.',startsAt:new Date(now+86400000).toISOString(),endsAt:new Date(now+90000000).toISOString(),registrationEndsAt:new Date(now+80000000).toISOString(),place:'Київ, кампус',cover:'https://example.test/poster.png',capacity:20};await db.query("insert into business_private.organizer_events(id,organizer_id,status,data)values($1,$2,'approved',$3)",[id,org,JSON.stringify(data)]);return id}
  const first=await eventRow(),second=await eventRow()
  const publish=id=>rpc('editor','xelay_organizer_command',[JSON.stringify({type:'event.publish',id,revision:1})])
  await publish(first);await assert.rejects(publish(second),/PUBLICATION_LIMIT/)
  await db.query("update business_private.organizer_events set publication_ends_at=now()-interval '1 minute' where id=$1",[first])
  await publish(second)
  await assert.rejects(db.query("update business_private.organizer_events set publication_ends_at=now()+interval '1 day' where id=$1",[first]),/PUBLICATION_LIMIT/)
  await db.query("update business_private.entitlements set paid_until=now()-interval '1 minute',starts_at=now()-interval '31 days' where scope_id=$1",[ids.editor])
  const third=await eventRow();await assert.rejects(publish(third),/PUBLICATION_LIMIT/)
 })
})
