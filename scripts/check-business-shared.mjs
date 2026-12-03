import assert from 'node:assert/strict'
const base='http://127.0.0.1:3234/__business/'
async function req(path,body,token){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(JSON.stringify(d));return d}
const accounts=await req('accounts'),sessions={}
for(const a of accounts){const s=await req('login',{email:a.email,password:a.password});sessions[a.role]=s;const r=await req('rpc',{name:'xelay_opportunities_workspace',args:{}},s.token);assert.equal(r.data.actor.id,s.actor.id);console.log(a.role+': workspace identity OK')}
const s=sessions.company,rpc=(name,args)=>req('rpc',{name,args},s.token).then(r=>r.data),w=await rpc('xelay_opportunities_workspace',{}),id=w.companies.find(c=>c.ownerId===s.actor.id).id
const p=await rpc('xelay_business_plans',{p_company_id:id});if(!p.entitlement.active){const o=await rpc('xelay_business_plan_order',{command:{companyId:id,planId:'company-scale',requestKey:crypto.randomUUID(),acceptedTerms:true}});await req('test-payment',{id:o.id},s.token)}
assert.equal((await rpc('xelay_business_plans',{p_company_id:id})).entitlement.active,true)
await rpc('xelay_business_candidates',{p_company_id:id,p_filters:{}});await rpc('xelay_business_notifications',{query:{}})
await assert.rejects(req('rpc',{name:'xelay_business_plans',args:{p_company_id:id}},sessions.student.token),/FORBIDDEN/)
await assert.rejects(rpc('xelay_business_plan_payment',{}),/RPC_NOT_ALLOWED/)
console.log('Plans, test payment, search, notifications and isolation OK')
