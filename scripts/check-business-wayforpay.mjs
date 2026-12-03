import assert from 'node:assert/strict'
import {writeFile,readFile} from 'node:fs/promises'
const base='http://127.0.0.1:3234/__business/',sessions={}
async function req(role,path,body){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(sessions[role]?{Authorization:'Bearer '+sessions[role].token}:{})},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error?.message||'HTTP '+r.status);return d}
for(const a of await req(null,'accounts'))sessions[a.role]=await req(null,'login',{email:a.email,password:a.password})
async function rpc(role,name,args={}){const r=await req(role,'rpc',{name,args});if(r.error)throw Error(r.error.message);return r.data}
const promo=(role,command)=>rpc(role,'xelay_business_promotions',{command})
const file=new URL('../.business-shared.local/wayforpay-check.json',import.meta.url)
if(process.argv.includes('--prepare')){
 const school=await rpc('school','xelay_opportunities_workspace'),company=await rpc('company','xelay_opportunities_workspace')
 const sc=school.companies.find(c=>c.ownerId===sessions.school.actor.id),co=company.companies.find(c=>c.ownerId===sessions.company.actor.id)
 let saved;try{saved=JSON.parse(await readFile(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
 let plan=saved?.planOrder
 if(!plan)plan=await rpc('school','xelay_business_plan_order',{command:{companyId:sc.id,planId:'school-course',acceptedTerms:true,requestKey:crypto.randomUUID()}})
 let campaign=saved?.campaign
 if(!campaign){
  const list=await promo('company',{action:'list'})
  for(const c of list.filter(c=>['active','paused','scheduled'].includes(c.effectiveStatus)))await promo('company',{action:'cancel',id:c.id,revision:c.revision})
  campaign=list.find(c=>c.status==='awaiting_payment'&&c.mode==='test')
  if(!campaign){const item=company.opportunities.find(o=>o.companyId===co.id&&o.status==='approved');assert.ok(item);campaign=await promo('company',{action:'create',kind:'company',targetId:item.id,product:'week',requestId:crypto.randomUUID()});campaign=await promo('admin',{action:'quote',id:campaign.id,revision:campaign.revision,amountMinor:10000,mode:'test'})}
 }
 await writeFile(file,JSON.stringify({planOrder:plan,campaign,schoolCompanyId:sc.id,companyId:co.id}))
 const planCheckout=await req('school','wayforpay-checkout',{kind:'plan',id:plan.id}),promotionCheckout=await req('company','wayforpay-checkout',{kind:'promotion',id:campaign.id})
 assert.equal(planCheckout.amount_minor,55000);assert.equal(promotionCheckout.amount_minor,10000)
 assert.equal((await req('school','wayforpay-checkout',{kind:'plan',id:plan.id,amount_minor:1})).id,planCheckout.id)
 await assert.rejects(req('student','wayforpay-check',{id:planCheckout.id}),/NOT_FOUND/)
 await assert.rejects(req('company','wayforpay-checkout',{kind:'plan',id:plan.id}),/NOT_PENDING/)
 await assert.rejects(req('school','checkout',{kind:'plan',id:plan.id,requestId:crypto.randomUUID()}),/REQUIRES_WAYFORPAY/)
 await assert.rejects(req('school','test-payment',{id:plan.id}),/REQUIRES_WAYFORPAY/)
 await writeFile(file,JSON.stringify({planOrder:plan,campaign,schoolCompanyId:sc.id,companyId:co.id,planCheckout,promotionCheckout}))
 console.log(JSON.stringify({plan:planCheckout,promotion:promotionCheckout}))
}else{
 const saved=JSON.parse(await readFile(file,'utf8'))
 for(const [role,key] of [['school','planCheckout'],['company','promotionCheckout']]){
  const result=await req(role,'wayforpay-check',{id:saved[key].id});console.log(role+': '+result.status+' / '+result.providerStatus)
  if(process.argv.includes('--require-paid'))assert.equal(result.status,'paid')
  if(process.argv.includes('--require-declined'))assert.equal(result.status,'declined')
 }
 if(process.argv.includes('--require-declined')){
  assert.equal((await rpc('school','xelay_business_plans',{p_company_id:saved.schoolCompanyId})).entitlement.active,false)
  assert.equal((await promo('company',{action:'list'})).find(c=>c.id===saved.campaign.id).status,'awaiting_payment')
  assert.ok(!(await promo('student',{action:'feed',targetIds:[saved.campaign.target_id],placement:'top'})).some(c=>c.id===saved.campaign.id))
  await assert.rejects(req('student','wayforpay-check',{id:saved.planCheckout.id}),/NOT_FOUND/)
  assert.ok(!(await req('student','wayforpay-orders',{})).length)
  console.log('Real provider declines: no plan, no ad delivery, cross-account isolation OK')
 }
 if(process.argv.includes('--require-paid')){
  assert.equal((await rpc('school','xelay_business_plans',{p_company_id:saved.schoolCompanyId})).entitlement.active,true)
  const campaigns=await promo('company',{action:'list'}),active=campaigns.find(c=>c.id===saved.campaign.id);assert.equal(active.effectiveStatus,'active')
  assert.ok((await promo('student',{action:'feed',targetIds:[saved.campaign.target_id],placement:'top'})).some(c=>c.id===active.id))
  const end=active.ends_at;await req('company','wayforpay-check',{id:saved.promotionCheckout.id});assert.equal((await promo('company',{action:'list'})).find(c=>c.id===active.id).ends_at,end)
  console.log('Provider-paid plan and promotion: owner access, student delivery and replay OK')
 }
}
