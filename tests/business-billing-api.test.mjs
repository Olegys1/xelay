import test from 'node:test'
import assert from 'node:assert/strict'
import {teacherModuleLoader} from './helpers/loadTeacherModule.mjs'

test('business HTTP boundary preserves authentication, server pricing and inert returns',async()=>{
 const calls=[]
 const owner='11111111-1111-4111-8111-111111111111',orderId='22222222-2222-4222-8222-222222222222'
 const environment={BILLING_MODE:'live',BILLING_CHECKOUT_ENABLED:'true',WAYFORPAY_LIVE_APPROVED:'true',WAYFORPAY_MERCHANT_ACCOUNT:'fixture_merchant',WAYFORPAY_SECRET_KEY:'synthetic-secret',WAYFORPAY_MERCHANT_DOMAIN:'www.xelay.ink',XELAY_PUBLIC_URL:'https://www.xelay.ink',SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE:'fixture-key'}
 const client={auth:{getUser:async token=>({data:{user:token==='fixture-session'?{id:owner}:null},error:null})},rpc:async(name,p)=>{
  calls.push({name,p})
  if(p.p_action==='prepare')return {data:{reference:p.p_data.reference,owner_id:p.p_user_id,kind:p.p_data.kind,mode:'live',amount_minor:4900,title:'Xelay: просування',status:'pending',created_at:new Date().toISOString(),expires_at:new Date(Date.now()+3600000).toISOString()},error:null}
  if(p.p_action==='list')return {data:[],error:null}
  return {data:null,error:{message:'BUSINESS_FORBIDDEN'}}
 }}
 const handler=teacherModuleLoader({process:{env:environment},supabaseClientFactory:()=>client})('api/billing/business.ts').default
 async function call(body,{token='fixture-session',origin='https://www.xelay.ink',method='POST',query={}}={}){
  const res={headers:{},setHeader(k,v){this.headers[k]=v},status(s){this.code=s;return this},json(b){this.body=b;return this},end(){return this}}
  await handler({method,body,query,headers:{origin,...(token?{authorization:'Bearer '+token}:{}),'content-type':'application/json'}},res)
  return res
 }
 const purchase={action:'checkout',kind:'promotion',orderId,acceptedTerms:true,termsVersion:'business-2026-12-02',recurring:false}
 assert.equal((await call(purchase,{token:null})).code,401)
 assert.equal((await call(purchase,{token:'invalid'})).code,401)
 assert.equal((await call(purchase,{origin:'https://attacker.invalid'})).code,403)
 for(const extra of [{amount:1},{amountMinor:1},{mode:'test'},{acceptedTerms:false},{recurring:true}])assert.equal((await call({...purchase,...extra})).code,400)
 assert.equal(calls.length,0)
 const paidForm=await call({...purchase,userId:'attacker'})
 assert.equal(paidForm.code,200);assert.equal(paidForm.body.checkout.fields.amount,49)
 assert.equal(calls[0].p.p_user_id,owner);assert.equal(paidForm.headers['Cache-Control'],'no-store')
 assert.equal(paidForm.body.checkout.fields.regularMode,'none')
 const before=calls.length
 const returned=await call({transactionStatus:'Approved'},{token:null,query:{action:'return',orderReference:paidForm.body.orderReference}})
 assert.equal(returned.code,303);assert.match(returned.headers.Location,/^\/business\?payment=return&orderReference=xelay_biz_/)
 const malicious=await call(null,{token:null,method:'GET',query:{action:'return',orderReference:'https://attacker.invalid'}})
 assert.equal(malicious.headers.Location,'/business');assert.equal(calls.length,before)
 const forged=await call({merchantAccount:'fixture_merchant',orderReference:paidForm.body.orderReference,amount:49,currency:'UAH',authCode:'',cardPan:'',transactionStatus:'Approved',reasonCode:1100,merchantSignature:'0'.repeat(32)},{token:null,query:{action:'webhook'}})
 assert.equal(forged.code,403);assert.equal(calls.length,before)
})
