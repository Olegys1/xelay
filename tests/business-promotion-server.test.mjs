import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {opportunitiesPlusFixture} from './helpers/opportunitiesPlusFixture.mjs'

test('server promotion checkout, visibility, expiry and permissions', {timeout:120000}, async t=>{
 const f=await opportunitiesPlusFixture();t.after(()=>f.close());const {db,ids,run,command}=f
 await db.exec(`alter table universities add column is_active boolean default true;create table academic_units(id uuid primary key,name text,university_id uuid,is_active boolean);create table academic_specialties(id uuid primary key,name text,academic_unit_id uuid,university_id uuid,is_active boolean);alter table profiles add specialty_id uuid;alter table profiles add experience text;`)
 for(const name of ['20261202154729_business_tutoring_foundation.sql','20261202184009_business_tutor_organizer_launch_core.sql','20261202184011_business_paid_entitlements.sql','20261202184012_business_recruiting_and_audience.sql','20261202184209_business_notification_inbox.sql','20261202191449_business_promotions_and_live_catalog.sql','20261202192832_business_promotion_delivery.sql','20261202193146_business_launch_finalization.sql']) await db.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'))
 await db.exec('update business_private.settings set enabled=true')
 const c=f.organization();await command('company',{type:'company.save',company:c});let s=await command('company',{type:'company.submit',id:c.id});await command('admin',{type:'company.review',id:c.id,expectedRevision:s.companies.find(x=>x.id===c.id).revision,status:'approved',note:''})
 const order=randomUUID();await db.query(`insert into business_private.plan_orders(id,owner_id,company_id,plan_id,request_key,amount_minor,terms,status) values($1,$2,$3,'company-scale',$4,235000,'{}','paid')`,[order,ids.company,c.id,randomUUID()]);await db.query(`insert into business_private.entitlements values($1,$2,$1,$3,'company-scale',$4,now(),now()+interval '60 days')`,[c.id,ids.company,order,JSON.stringify({activeOffers:7,seats:5,candidateSearch:true,targetingLevel:'advanced'})])
 const item=f.offer(c.id);await command('company',{type:'opportunity.save',opportunity:item});s=await command('company',{type:'opportunity.submit',id:item.id});await command('admin',{type:'opportunity.review',id:item.id,expectedRevision:s.opportunities.find(x=>x.id===item.id).revision,status:'approved',note:''})
 const promo=async(who,cmd)=>(await run(who,'select xelay_business_promotions($1) data',[JSON.stringify(cmd)]))[0].data
 const pay=async(id,{reference='provider-reference-'+id,amount=10000,mode='test',service=true,who=null}={})=>(await run(who,'select xelay_business_promotion_payment($1,$2,$3,$4) data',[id,reference,amount,mode],{service}))[0].data
 const feed=(placement='top')=>promo('student',{action:'feed',targetIds:[item.id],placement})
 let campaign
 await t.test('only owner can request; only moderator quotes; settlement is service-only',async()=>{
  await assert.rejects(promo(null,{action:'list'}),e=>e.code==='42501')
  await assert.rejects(run('company','select * from business_private.promotions'),e=>e.code==='42501')
  await assert.rejects(promo('student',{action:'create',kind:'company',targetId:item.id,product:'month',requestId:randomUUID()}),/UNAVAILABLE/)
  assert.equal((await promo('company',{action:'targets'}))[0].title,item.title)
  const request={action:'create',kind:'company',targetId:item.id,product:'month',requestId:randomUUID()}
  campaign=await promo('company',request);assert.equal((await promo('company',request)).id,campaign.id)
  await assert.rejects(promo('company',{...request,product:'week'}),/REQUEST_CONFLICT/)
  await assert.rejects(promo('company',{action:'quote',id:campaign.id,revision:1,amountMinor:10000,mode:'test'}),/FORBIDDEN/)
  await assert.rejects(promo('admin',{action:'quote',id:campaign.id,revision:0,amountMinor:10000,mode:'test'}),/STALE_REVISION/)
  campaign=await promo('admin',{action:'quote',id:campaign.id,revision:1,amountMinor:10000,mode:'test'})
  await assert.rejects(pay(campaign.id,{who:'admin',service:false}),e=>e.code==='42501')
  await assert.rejects(pay(campaign.id,{amount:1}),/INVALID_PAYMENT/)
  await assert.rejects(pay(campaign.id,{mode:'live'}),/INVALID_PAYMENT/)
 })
 await t.test('payment replay does not extend duration; test campaigns are hidden by default',async()=>{
  campaign=await pay(campaign.id);assert.equal(campaign.status,'active');const end=campaign.ends_at
  assert.equal((await pay(campaign.id)).ends_at,end)
  assert.equal((await feed()).length,0)
  await db.exec('update business_private.settings set promotion_test_mode=true')
  assert.equal((await feed()).length,1);assert.equal((await feed('showcase')).length,1)
  assert.equal((await promo('student',{action:'feed',targetIds:[],placement:'top'})).length,0)
  const other=await promo('company',{action:'create',kind:'company',targetId:item.id,product:'week',requestId:randomUUID()})
  await promo('admin',{action:'quote',id:other.id,revision:1,amountMinor:10000,mode:'test'})
  await assert.rejects(pay(other.id),/OVERLAP/)
 })
 await t.test('pause, unique events and closed listing hide the paid campaign',async()=>{
  await promo('student',{action:'event',id:campaign.id,type:'impression'});await promo('student',{action:'event',id:campaign.id,type:'impression'})
  assert.equal((await promo('company',{action:'list'})).find(x=>x.id===campaign.id).impressions,1)
  await assert.rejects(promo('school',{action:'pause',id:campaign.id,revision:campaign.revision}),/FORBIDDEN/)
  campaign=await promo('company',{action:'pause',id:campaign.id,revision:campaign.revision});assert.equal((await feed()).length,0)
  campaign=await promo('company',{action:'resume',id:campaign.id,revision:campaign.revision});assert.equal((await feed()).length,1)
  await db.query("update opportunities_items set status='closed' where id=$1",[item.id]);assert.equal((await feed()).length,0)
  await db.query("update opportunities_items set status='approved' where id=$1",[item.id])
 })
 await t.test('monthly showcase ends on day seven while top continues; expiry never delivers',async()=>{
  await db.query("update business_private.promotions set starts_at=now()-interval '8 days',ends_at=now()+interval '22 days' where id=$1",[campaign.id])
  assert.equal((await feed('showcase')).length,0);assert.equal((await feed('top')).length,1)
  await db.query("update business_private.promotions set ends_at=now()-interval '1 second' where id=$1",[campaign.id])
  assert.equal((await feed()).length,0)
  await assert.rejects(promo('company',{action:'pause',id:campaign.id,revision:campaign.revision}),/INVALID_TRANSITION/)
 })
 await t.test('agreed prices, indefinite highlight, payment isolation and terminal close',async()=>{
  await db.exec(await readFile(new URL('../supabase/migrations/20261202202128_business_highlighting_prices.sql',import.meta.url),'utf8'))
  const prices={bump:1900,highlight:4900,top:6900,showcase:11900,start:3900,week:9900,month:29900}
  let highlight,top
  for(const [product,amount] of Object.entries(prices)){
   const req={action:'create',kind:'company',targetId:item.id,product,amountMinor:1,mode:'live',requestId:randomUUID()}
   const c=await promo('company',req)
   assert.equal(c.amount_minor,amount);assert.equal(c.status,'awaiting_payment');assert.equal(c.mode,'test')
   assert.equal((await promo('company',req)).id,c.id)
   if(product==='highlight')highlight=c
   if(product==='top')top=c
  }
  assert.equal((await feed('highlight')).length,0)
  await assert.rejects(pay(highlight.id,{amount:1}),/INVALID_PAYMENT/)
  highlight=await pay(highlight.id,{amount:4900})
  assert.equal(highlight.ends_at,null)
  await pay(top.id,{amount:6900})
  assert.equal((await feed('highlight')).length,1)
  assert.equal((await feed('top')).length,1)
  assert.equal((await feed('showcase')).length,0)
  const repeat=await pay(highlight.id,{amount:4900});assert.equal(repeat.revision,highlight.revision)
  assert.equal((await promo('company',{action:'feed',targetIds:[item.id],placement:'highlight'})).length,0)
  const other=await promo('company',{action:'create',kind:'company',targetId:item.id,product:'highlight',requestId:randomUUID()})
  await assert.rejects(pay(other.id,{amount:4900}),/OVERLAP/)
  await db.query("update opportunities_items set status='paused' where id=$1",[item.id])
  assert.equal((await feed('highlight')).length,0)
  await db.query("update opportunities_items set status='approved' where id=$1",[item.id])
  assert.equal((await feed('highlight')).length,1)
  highlight=await promo('company',{action:'pause',id:highlight.id,revision:highlight.revision})
  assert.equal((await feed('highlight')).length,0)
  highlight=await promo('company',{action:'resume',id:highlight.id,revision:highlight.revision})
  await db.query("update opportunities_items set data=data||jsonb_build_object('deadline','2020-01-01') where id=$1",[item.id])
  assert.equal((await feed('highlight')).length,0)
  await db.query("update opportunities_items set data=data-'deadline' where id=$1",[item.id])
  await db.query("update opportunities_items set status='closed' where id=$1",[item.id])
  await db.query("update opportunities_items set status='approved' where id=$1",[item.id])
  assert.equal((await feed('highlight')).length,0)
  assert.equal((await promo('company',{action:'list'})).find(c=>c.id===highlight.id).status,'cancelled')
  await assert.rejects(promo('company',{action:'resume',id:highlight.id,revision:highlight.revision+1}),/INVALID_TRANSITION/)
  const custom=await promo('company',{action:'create',kind:'company',targetId:item.id,product:'month',customQuote:true,requestId:randomUUID()})
  assert.equal(custom.status,'awaiting_quote');assert.equal(custom.amount_minor,null)
 })
})
