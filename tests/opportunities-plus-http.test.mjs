import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { opportunitiesPlusFixture } from './helpers/opportunitiesPlusFixture.mjs'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'

for (const productionQa of [false, true]) test('real plus handler, signed checkout, SQL callback and budget; production QA=' + productionQa, { timeout: 120000 }, async t => {
 const f=await opportunitiesPlusFixture();t.after(()=>f.close())
 if(productionQa){
  await f.db.exec(await readFile(new URL('../supabase/migrations/20261130193619_opportunities_isolated_verification.sql',import.meta.url),'utf8'))
  await f.db.query("insert into opportunities_private.qa_accounts(user_id,expires_at) values($1,now()+interval '2 hours')",[f.ids.student])
 }
 const company=f.organization('company')
 await f.command('company',{type:'company.save',company})
 if(productionQa)await f.db.query('insert into opportunities_private.qa_companies values($1)',[company.id])
 let snapshot=await f.command('company',{type:'company.submit',id:company.id})
 await f.command('admin',{type:'company.review',id:company.id,expectedRevision:snapshot.companies.find(x=>x.id===company.id).revision,status:'approved',note:''})
 const items=[f.offer(company.id),f.offer(company.id)]
 for(const item of items){
  await f.command('company',{type:'opportunity.save',opportunity:item})
  snapshot=await f.command('company',{type:'opportunity.submit',id:item.id})
  await f.command('admin',{type:'opportunity.review',id:item.id,expectedRevision:snapshot.opportunities.find(x=>x.id===item.id).revision,status:'approved',note:''})
 }
 const rpc=async(work)=>{try{return{data:await work(),error:null}}catch(e){return{data:null,error:{message:e.message}}}}
 const env={OPPORTUNITIES_PLUS_ENABLED:'true',OPENAI_API_KEY:'synthetic',BILLING_MODE:'test',BILLING_TEST_ISOLATED:'true',BILLING_CHECKOUT_ENABLED:'true',XELAY_PUBLIC_URL:'https://www.xelay.ink',WAYFORPAY_MERCHANT_ACCOUNT:'test_merchant',WAYFORPAY_SECRET_KEY:'synthetic-signing-key',WAYFORPAY_MERCHANT_DOMAIN:'www.xelay.ink',SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SERVICE_ROLE:'synthetic-service',SUPABASE_ANON_KEY:'synthetic-anon'}
 if(productionQa)Object.assign(env,{BILLING_MODE:'live',VERCEL_ENV:'production',WAYFORPAY_LIVE_APPROVED:'true',WAYFORPAY_MERCHANT_ACCOUNT:'live_store'})
 let modelCalls=0
 const load=teacherModuleLoader({process:{env},supabaseClientFactory:(_url,_key,options)=>{
  if(!options.global)return{auth:{getUser:async token=>({data:{user:f.ids[token]?{id:f.ids[token]}:null},error:null})},rpc:(name,args)=>{
   if(name==='xelay_opportunities_qa_order')return rpc(async()=>(await f.run(null,'select xelay_opportunities_qa_order($1) allowed',[args.p_reference],{service:true}))[0].allowed)
   assert.equal(name,'xelay_opportunities_plus_service');return rpc(()=>f.service(args.p_action,args.p_user_id,args.p_data))
  }}
  const who=options.global.headers.Authorization.slice(7)
  return{rpc:(name,args)=>rpc(async()=>{
   if(name==='xelay_opportunities_plus_state')return f.state(who,args.p_mode)
   assert.equal(name,'xelay_opportunities_workspace')
   return(await f.run(who,'select xelay_opportunities_workspace() data'))[0].data
  })}
 },fetch:async(url,options)=>{
  assert.equal(url,'https://api.openai.com/v1/responses');modelCalls++
  const input=JSON.parse(JSON.parse(options.body).input[0].content[0].text)
  assert.ok(!JSON.stringify(input).includes('CLIENT FORGED OFFER'))
  return new Response(JSON.stringify({status:'completed',usage:{input_tokens:1000,output_tokens:300},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({summary:'Тестове порівняння.',choices:[{id:items[0].id,reason:'Умови пропозиції.',tradeoff:'Години треба уточнити.',questions:[]}]})}]}]}))
 }})
 const {handleOpportunitiesPlus:handler}=load('server/opportunitiesPlus.ts'),billing=load('server/billing.ts'),legal=load('src/lib/legal.ts')
 async function call(body,who='student',origin=env.XELAY_PUBLIC_URL){
  const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v},status(v){this.statusCode=v;return this},json(v){this.body=v;return this}}
  await handler({method:'POST',headers:{authorization:'Bearer '+who,origin},body},res);return res
 }
 const compare={action:'compare',ids:items.map(i=>i.id),preferences:{priority:'classes',unknownTerms:true,wishes:''},consent:true,requestId:randomUUID(),items:[{title:'CLIENT FORGED OFFER'}]}
 assert.equal((await call(compare)).statusCode,409)
 assert.equal((await call({action:'state'},'stranger')).statusCode,403)
 assert.equal((await call({action:'state'},'invalid')).statusCode,401)
 assert.equal((await call({action:'state'},'student','https://foreign.invalid')).statusCode,403)
 const checkout={action:'checkout',termsVersion:legal.LEGAL_TERMS_VERSION,termsAccepted:true}
 assert.equal((await call({...checkout,termsAccepted:false})).statusCode,400)
 const purchased=await call({...checkout,price:1,userId:f.ids.stranger})
 assert.equal(purchased.statusCode,200,JSON.stringify(purchased.body));assert.equal(purchased.body.checkout.fields.amount,99)
 const actualConfig=productionQa?billing.opportunitiesQaConfiguration(billing.billingConfiguration()):billing.billingConfiguration()
 assert.equal(purchased.body.checkout.fields.merchantAccount,actualConfig.merchant)
 assert.equal((await f.state()).active,false)
 const callback={merchantAccount:actualConfig.merchant,orderReference:purchased.body.checkout.fields.orderReference,amount:99,currency:'UAH',authCode:'synthetic',cardPan:'****',transactionStatus:'Approved',reasonCode:1100}
 callback.merchantSignature=billing.signature(Object.values(callback),actualConfig.secret)
 const ack=await billing.processVerifiedPayment(callback);await billing.processVerifiedPayment(callback)
 assert.equal(ack.signature,billing.signature([callback.orderReference,'accept',ack.time],actualConfig.secret))
 if(productionQa)assert.equal((await f.state('student','live')).active,false)
 assert.equal((await call({...compare,consent:false})).statusCode,400)
 assert.equal((await call({...compare,ids:[items[0].id,randomUUID()]})).statusCode,409)
 assert.equal(modelCalls,0)
 const response=await call(compare)
 assert.equal(response.statusCode,200,JSON.stringify(response.body));assert.equal(response.body.result.choices[0].id,items[0].id)
 assert.equal((await call(compare)).statusCode,200);assert.equal(modelCalls,1)
 const reloaded=await call({action:'state'})
 assert.equal(reloaded.body.history.length,1);assert.equal(reloaded.body.remainingMicros,997900)
 await f.db.query("update auth.sessions set not_after=now()-interval '1 minute' where id=$1",[f.sessions.student])
 assert.equal((await call({...compare,requestId:randomUUID()})).statusCode,403);assert.equal(modelCalls,1)
})
