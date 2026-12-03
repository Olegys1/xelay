import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {randomUUID,createHmac} from 'node:crypto'
import {opportunitiesPlusFixture} from './helpers/opportunitiesPlusFixture.mjs'
import {teacherModuleLoader} from './helpers/loadTeacherModule.mjs'
import {businessReleaseMigrations} from '../scripts/business-release-migrations.mjs'

test('business hosted checkout uses server orders, verified settlement and isolated accounts',{timeout:120000},async t=>{
 const {signedBusinessCheckout,applyBusinessPayment,reconcileBusinessPayment}=teacherModuleLoader()('server/businessBilling.ts')
 const f=await opportunitiesPlusFixture();t.after(()=>f.close());const {db,run,ids,command}=f
 await db.exec(`alter table universities add column is_active boolean default true;create table academic_units(id uuid primary key,name text,university_id uuid,is_active boolean);create table academic_specialties(id uuid primary key,name text,academic_unit_id uuid,university_id uuid,is_active boolean);alter table profiles add specialty_id uuid;alter table profiles add experience text;`)
 assert.deepEqual(businessReleaseMigrations,[...businessReleaseMigrations].sort())
 for(const name of businessReleaseMigrations)await db.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'))
 await db.exec('update business_private.settings set enabled=true')
 const rpc=async(who,name,args,service=false)=>(await run(who,`select ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) data`,args,{service}))[0].data
 const svc={rpc:async(name,p)=>{try{return{data:await rpc(null,name,[p.p_action,p.p_user_id,JSON.stringify(p.p_data)],true),error:null}}catch(e){return{data:null,error:{message:e.message}}}}}
 const service=(action,user,data)=>rpc(null,'xelay_business_checkout_service',[action,user,JSON.stringify(data)],true)
 const c=f.organization();await command('company',{type:'company.save',company:c});let s=await command('company',{type:'company.submit',id:c.id});await command('admin',{type:'company.review',id:c.id,expectedRevision:s.companies.find(x=>x.id===c.id).revision,status:'approved',note:''})
 const order=await rpc('company','xelay_business_plan_order',[JSON.stringify({companyId:c.id,planId:'company-start',requestKey:randomUUID(),acceptedTerms:true})])
 const cfg={mode:'live',merchant:'fixture_merchant',secret:'fixture_only',domain:'www.xelay.ink',origin:'https://www.xelay.ink',checkoutAvailable:true,callbacksAvailable:true}
 const prepare=(id,kind='plan',user=ids.company)=>service('prepare',user,{kind,orderId:id,mode:'live',reference:'xelay_biz_'+randomUUID(),termsVersion:'business-2026-12-02'})
 const sign=(checkout,extra={})=>{const p={merchantAccount:cfg.merchant,orderReference:checkout.reference,amount:checkout.amount_minor/100,currency:'UAH',authCode:'fixture',cardPan:'411111****1111',transactionStatus:'Approved',reasonCode:1100,...extra};p.merchantSignature=createHmac('md5',cfg.secret).update(['merchantAccount','orderReference','amount','currency','authCode','cardPan','transactionStatus','reasonCode'].map(k=>p[k]).join(';')).digest('hex');return p}
 let checkout
 await t.test('owner only, immutable server price and a signed single-payment form',async()=>{
  await assert.rejects(prepare(order.id,'plan',ids.student))
  await assert.rejects(rpc('company','xelay_business_checkout_service',['prepare',ids.company,JSON.stringify({})]))
  checkout=await prepare(order.id);assert.equal(checkout.amount_minor,80000)
  assert.equal((await prepare(order.id)).reference,checkout.reference)
  const form=signedBusinessCheckout(checkout,ids.company,cfg);assert.equal(form.fields.amount,800);assert.equal(form.fields.regularMode,'none');assert.equal(form.action,'https://secure.wayforpay.com/pay');assert.match(form.fields.serviceUrl,/business\?action=webhook$/)
  assert.throws(()=>signedBusinessCheckout(checkout,ids.student,cfg))
  assert.equal((await db.query('select count(*) n from business_private.entitlements')).rows[0].n,0)
 })
 await t.test('tampering, wrong mode and another account cannot grant or inspect access',async()=>{
  await assert.rejects(applyBusinessPayment(svc,{...sign(checkout),amount:1},cfg))
  await assert.rejects(applyBusinessPayment(svc,sign(checkout,{amount:1}),cfg))
  await assert.rejects(applyBusinessPayment(svc,sign(checkout),{...cfg,mode:'test'}))
  let calls=0;await assert.rejects(reconcileBusinessPayment(svc,ids.student,checkout.reference,cfg,async()=>{calls++;throw Error('must not contact gateway')}));assert.equal(calls,0)
 })
 await t.test('approved plan persists; replays and stale declines do not extend or revoke it',async()=>{
  await applyBusinessPayment(svc,sign(checkout),cfg)
  const before=(await db.query('select * from business_private.entitlements')).rows[0];assert.ok(before)
  await applyBusinessPayment(svc,sign(checkout),cfg)
  await applyBusinessPayment(svc,sign(checkout,{transactionStatus:'Declined',reasonCode:1122}),cfg)
  const after=(await db.query('select * from business_private.entitlements')).rows[0];assert.equal(String(after.paid_until),String(before.paid_until))
  assert.equal((await service('owned',ids.company,{reference:checkout.reference,mode:'live'})).status,'paid')
 })
 const item=f.offer(c.id);await command('company',{type:'opportunity.save',opportunity:item});s=await command('company',{type:'opportunity.submit',id:item.id});await command('admin',{type:'opportunity.review',id:item.id,expectedRevision:s.opportunities.find(x=>x.id===item.id).revision,status:'approved',note:''})
 const promo=(who,d)=>rpc(who,'xelay_business_promotions',[JSON.stringify(d)])
 let promotion,pc
 await t.test('paid highlight reaches student, survives reload, hides on pause and ends on close',async()=>{
  promotion=await promo('company',{action:'create',kind:'company',targetId:item.id,product:'highlight',requestId:randomUUID()});pc=await prepare(promotion.id,'promotion')
  const feed=()=>promo('student',{action:'feed',targetIds:[item.id],placement:'highlight'})
  assert.equal((await feed()).length,0);await applyBusinessPayment(svc,sign(pc),cfg);assert.equal((await feed()).length,1)
  await applyBusinessPayment(svc,sign(pc),cfg);assert.equal((await feed()).length,1)
  const revision=(await db.query('select revision from opportunities_items where id=$1',[item.id])).rows[0].revision
  await command('company',{type:'opportunity.availability',id:item.id,expectedRevision:revision,action:'pause'})
  assert.equal((await feed()).length,0);await db.query("update opportunities_items set status='approved' where id=$1",[item.id]);assert.equal((await feed()).length,1)
  await db.query("update opportunities_items set status='closed' where id=$1",[item.id]);assert.equal((await feed()).length,0)
 })
 await t.test('closed-before-payment promotion becomes review, never delivers',async()=>{
  await db.query("update opportunities_items set status='approved' where id=$1",[item.id]);const p=await promo('company',{action:'create',kind:'company',targetId:item.id,product:'top',requestId:randomUUID()});const b=await prepare(p.id,'promotion')
  await db.query("update opportunities_items set status='closed' where id=$1",[item.id]);await applyBusinessPayment(svc,sign(b),cfg)
  assert.equal((await service('owned',ids.company,{reference:b.reference,mode:'live'})).status,'review')
  assert.equal((await promo('student',{action:'feed',targetIds:[item.id],placement:'top'})).length,0)
 })
 await t.test('refund revokes only purchased access and later approved replay cannot restore it',async()=>{
  await applyBusinessPayment(svc,sign(checkout,{transactionStatus:'Refunded'}),cfg)
  await applyBusinessPayment(svc,sign(checkout),cfg)
  assert.equal((await service('owned',ids.company,{reference:checkout.reference,mode:'live'})).status,'refunded')
  assert.equal((await db.query('select count(*) n from business_private.entitlements')).rows[0].n,0)
 })
 await t.test('expired unpaid invoice permits a fresh order; a late charge requires review',async()=>{
  const expiredOrder=await rpc('company','xelay_business_plan_order',[JSON.stringify({companyId:c.id,planId:'company-start',requestKey:randomUUID(),acceptedTerms:true})])
  const old=await prepare(expiredOrder.id)
  await db.query("update business_private.checkouts set created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where reference=$1",[old.reference])
  const result=await reconcileBusinessPayment(svc,ids.company,old.reference,cfg,async()=>new Response(JSON.stringify({reasonCode:1127}),{status:200}))
  assert.equal(result.order.status,'expired')
  assert.equal((await db.query('select status from business_private.plan_orders where id=$1',[expiredOrder.id])).rows[0].status,'cancelled')
  const replacement=await rpc('company','xelay_business_plan_order',[JSON.stringify({companyId:c.id,planId:'company-start',requestKey:randomUUID(),acceptedTerms:true})])
  assert.notEqual(replacement.id,expiredOrder.id)
  await applyBusinessPayment(svc,sign(old),cfg)
  assert.equal((await service('owned',ids.company,{reference:old.reference,mode:'live'})).status,'review')
  assert.equal((await db.query('select count(*) n from business_private.entitlements')).rows[0].n,0)
  await applyBusinessPayment(svc,sign(old,{transactionStatus:'Refunded'}),cfg)
  assert.equal((await service('owned',ids.company,{reference:old.reference,mode:'live'})).status,'refunded')
 })
})
