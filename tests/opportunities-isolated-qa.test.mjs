import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { opportunitiesPlusFixture } from './helpers/opportunitiesPlusFixture.mjs'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
import { randomUUID } from 'node:crypto'
const migration = new URL('../supabase/migrations/20261130193619_opportunities_isolated_verification.sql',import.meta.url)

test('service catalogue stays private through approval, workspace, direct applications and expiry', {timeout:120000}, async t=>{
 const f=await opportunitiesPlusFixture();t.after(()=>f.close())
 await f.db.exec(await readFile(migration,'utf8'))
 const company=f.organization('company')
 await f.command('company',{type:'company.save',company})
 await f.db.query("insert into opportunities_private.qa_companies values($1)",[company.id])
 await f.db.query("insert into opportunities_private.qa_accounts(user_id,expires_at) values($1,now()+interval '2 hours')",[f.ids.student])
 let snap=await f.command('company',{type:'company.submit',id:company.id})
 await f.command('admin',{type:'company.review',id:company.id,expectedRevision:snap.companies[0].revision,status:'approved',note:'QA'})
 const item=f.offer(company.id)
 const coverId=randomUUID()
 item.cover=(await f.run(null,'select xelay_opportunities_cover_register($1,$2,$3,$4) data',[coverId,f.ids.company,company.id,'QA poster.png'],{service:true}))[0].data
 await f.command('company',{type:'opportunity.save',opportunity:item})
 snap=await f.command('company',{type:'opportunity.submit',id:item.id})
 await f.command('admin',{type:'opportunity.review',id:item.id,expectedRevision:snap.opportunities[0].revision,status:'approved',note:'QA'})
 await f.db.query("insert into opportunities_private.resume_reviews(owner_id,status,approved_data)values($1,'approved',$2)",[f.ids.stranger,JSON.stringify({version:1,skills:['Excel']})])
 const workspace=async who=>(await f.run(who,'select xelay_opportunities_workspace() data'))[0].data
 assert.equal((await workspace('student')).opportunities.length,1)
 assert.equal((await workspace('stranger')).opportunities.length,0)
 assert.equal((await workspace('stranger')).companies.length,0)
 assert.equal((await workspace('admin')).opportunities.length,1)
 await f.run('student','select xelay_opportunities_cover_access(null,$1)',[coverId])
 await assert.rejects(f.run('stranger','select xelay_opportunities_cover_access(null,$1)',[coverId]),/NOT_FOUND/)
 await f.command('stranger',{type:'preferences.save',preferences:{digest:true,directions:[],hiddenCompanyIds:[],lastEntryAt:null}})
 const digestId=randomUUID(),digestToken=randomUUID()
 await f.db.query("insert into opportunities_digest_outbox(id,recipient_id,week_start,opportunity_ids,status,claim_token,locked_at,delivery_started_at) values($1,$2,current_date,$3,'processing',$4,now(),now())",[digestId,f.ids.stranger,[item.id],digestToken])
 const digest=(await f.run(null,'select xelay_opportunities_digest_context($1,$2) data',[digestId,digestToken],{service:true}))[0].data
 assert.equal(digest.eligible,false)
 await assert.rejects(f.command('stranger',{type:'application.submit',opportunityId:item.id,consent:true,contact:'qa@example.test',message:'QA'}),/NOT_FOUND/)
 await assert.rejects(f.command('stranger',{type:'saved.toggle',id:item.id}),/NOT_FOUND/)
 await assert.rejects(f.command('company',{type:'campaign.save',campaign:{companyId:company.id}}),/FORBIDDEN/)
 assert.equal((await f.state()).qaTest,true)
 const order=await f.service('order',f.ids.student,{mode:'test',termsVersion:'qa'})
 assert.equal((await f.run(null,'select xelay_opportunities_qa_order($1) allowed',[order.reference],{service:true}))[0].allowed,true)
 await assert.rejects(f.run('student','select xelay_opportunities_qa_order($1)',[order.reference]),/permission denied/)
 await assert.rejects(f.service('order',f.ids.student,{mode:'live',termsVersion:'qa'}),/FORBIDDEN/)
 await f.service('payment',null,{reference:order.reference,mode:'test',amount:99,currency:'UAH',status:'Approved'})
 await f.service('payment',null,{reference:order.reference,mode:'test',amount:99,currency:'UAH',status:'Approved'})
 assert.equal((await f.state()).active,true)
 assert.equal((await f.state('student','live')).active,false)
 await assert.rejects(f.service('order',f.ids.student,{mode:'test',termsVersion:'qa'}),/LIMIT/)
 await f.db.query("update opportunities_private.qa_accounts set created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour'")
 assert.equal((await workspace('student')).opportunities.length,0)
 assert.equal((await f.state()).qaTest,false)
 await assert.rejects(f.service('reserve',f.ids.student,{mode:'test',id:randomUUID(),fingerprint:'a'.repeat(64),reserve:10}),/FORBIDDEN/)
 assert.equal((await f.run(null,'select xelay_opportunities_qa_order($1) allowed',[order.reference],{service:true}))[0].allowed,false)
})

test('public test merchant cannot settle ordinary/live orders; enrolled QA accepts verified callbacks only',async()=>{
 let permitted=false,applied=0
 const env={BILLING_MODE:'live',VERCEL_ENV:'production',BILLING_CHECKOUT_ENABLED:'true',WAYFORPAY_LIVE_APPROVED:'true',XELAY_PUBLIC_URL:'https://www.xelay.ink',WAYFORPAY_MERCHANT_ACCOUNT:'live_store',WAYFORPAY_SECRET_KEY:'synthetic-live',WAYFORPAY_MERCHANT_DOMAIN:'www.xelay.ink',SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SERVICE_ROLE:'synthetic'}
 const load=teacherModuleLoader({process:{env},supabaseClientFactory:()=>({rpc:async(name,args)=>{
  if(name==='xelay_opportunities_qa_order')return{data:permitted,error:null}
  assert.equal(name,'xelay_opportunities_plus_service');assert.equal(args.p_data.mode,'test');applied++;return{data:true,error:null}
 }})})
 const billing=load('server/billing.ts'),qa=billing
 const config=qa.opportunitiesQaConfiguration(billing.billingConfiguration())
 const payload={merchantAccount:qa.OPPORTUNITIES_QA_MERCHANT,orderReference:'xelay_opp_'+randomUUID(),amount:99,currency:'UAH',authCode:'QA',cardPan:'test',transactionStatus:'Approved',reasonCode:1100}
 payload.merchantSignature=billing.signature(Object.values(payload),config.secret)
 await assert.rejects(billing.processVerifiedPayment(payload),/недоступне/)
 permitted=true
 await assert.rejects(billing.processVerifiedPayment({...payload,merchantSignature:'0'.repeat(32)}),/підпис/)
 await assert.rejects(billing.processVerifiedPayment({...payload,orderReference:'xelay_'+randomUUID()}),/недоступне/)
 assert.equal(applied,0)
 await billing.processVerifiedPayment(payload)
 assert.equal(applied,1)
 assert.equal(billing.billingConfiguration().mode,'live')
})
