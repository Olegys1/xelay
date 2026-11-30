// Loopback-only UI + real SQL accounting and real handler; synthetic payment, optional real model.
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createPreviewServer } from './build/local-preview.mjs'
import { opportunitiesPlusFixture } from '../tests/helpers/opportunitiesPlusFixture.mjs'
import { teacherModuleLoader } from '../tests/helpers/loadTeacherModule.mjs'

const root=fileURLToPath(new URL('../',import.meta.url)), directory=path.join(root,'.opportunities-preview.local'),port=Number(process.env.PORT||3207)
const real=process.argv.includes('--real-model')
if(real&&!process.env.OPENAI_API_KEY)throw Error('Set OPENAI_API_KEY in the local process before using --real-model.')
const fx=await opportunitiesPlusFixture()
let workspace={actor:{id:fx.ids.student,role:'student'},opportunities:[],resume:{skills:['Excel']}}
let calls=0
const serviceClient={auth:{getUser:async()=>({data:{user:{id:fx.ids.student,email:'synthetic@example.test'}},error:null})},rpc:async(name,args)=>{
 try {if(name!=='xelay_opportunities_plus_service')throw Error('Unexpected local RPC');return{data:await fx.service(args.p_action,args.p_user_id,args.p_data),error:null}}catch(e){return{data:null,error:{message:e.message}}}
}}
const userClient={rpc:async(name,args)=>{
 try {
  if(name==='xelay_opportunities_plus_state')return{data:{...await fx.state('student',args.p_mode),model:real?'real':'synthetic'},error:null}
  if(name==='xelay_opportunities_workspace')return{data:workspace,error:null}
  throw Error('Unexpected local user RPC')
 }catch(e){return{data:null,error:{message:e.message}}}
}}
const fetcher=async(url,init)=>{
 if(url!=='https://api.openai.com/v1/responses')throw Error('Only the optional model endpoint is allowed')
 calls++
 if(real)return fetch(url,init)
 const body=JSON.parse(init.body),data=JSON.parse(body.input[0].content[0].text)
 return new Response(JSON.stringify({status:'completed',usage:{input_tokens:1200,output_tokens:400},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
  summary:'Тестова відповідь для перевірки інтерфейсу. Виробничий підбір використовує модель OpenAI.',
  choices:data.offers.slice(0,2).map(o=>({id:o.id,reason:o.format==='remote'?'У пропозиції зазначено дистанційний формат.':'Варто обговорити присутність на місці.',tradeoff:'Уточніть години та фактичне навантаження перед відгуком.',questions:['Який точний робочий графік?','Чи можна поєднувати роботу з навчанням?']}))
 })}]}]}))
}
const load=teacherModuleLoader({process:{env:{OPPORTUNITIES_PLUS_ENABLED:'true',OPENAI_API_KEY:real?process.env.OPENAI_API_KEY:'synthetic-only',BILLING_MODE:'test',BILLING_TEST_ISOLATED:'true',XELAY_PUBLIC_URL:'https://www.xelay.ink',SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SERVICE_ROLE:'synthetic',SUPABASE_ANON_KEY:'synthetic'}},fetch:fetcher,supabaseClientFactory:(_u,_k,options)=>options.global?userClient:serviceClient})
const {handleOpportunitiesPlus}=load('server/opportunitiesPlus.ts')
await mkdir(directory,{recursive:true})
await writeFile(path.join(directory,'index.html'),'<!doctype html><html lang="uk"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Xelay · Можливості</title></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>')
await writeFile(path.join(directory,'main.tsx'),"import React from 'react'\nimport {createRoot} from 'react-dom/client'\nimport '../src/index.css'\nimport {LocalOpportunitiesPreview} from '../src/components/opportunities/LocalOpportunitiesPreview'\ncreateRoot(document.getElementById('root')).render(<LocalOpportunitiesPreview />)")
const server=await createPreviewServer({root,htmlPath:path.join(directory,'index.html'),port,watch:true})
let queue=Promise.resolve()
server.middlewares.use((req,res,next)=>{
 if(req.url!=='/__opportunities_plus_local')return next()
 if(req.method!=='POST'){res.statusCode=405;res.end();return}
 queue=queue.then(async()=>{
  try{
   let raw='',size=0;for await(const chunk of req){size+=chunk.length;if(size>120000)throw Error('Request too large');raw+=chunk}
   const body=JSON.parse(raw)
   if(body.action==='checkout'){
    if(body.termsAccepted!==true)throw Error('Підтвердьте тестову активацію.')
    const order=await fx.service('order',fx.ids.student,{mode:'test',termsVersion:body.termsVersion})
    await fx.service('payment',null,{reference:order.reference,mode:'test',amount:99,currency:'UAH',status:'Approved'})
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({localOnly:true}));return
   }
   if(body.action==='compare'){
    if(!Array.isArray(body.items)||body.items.length>4)throw Error('Choose synthetic offers')
    workspace={...workspace,opportunities:body.items.map(item=>({...item,status:'approved',deadline:''}))}
   }
   const response={setHeader:(...a)=>res.setHeader(...a),status(code){res.statusCode=code;return this},json(value){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value))}}
   await handleOpportunitiesPlus({method:'POST',headers:{origin:'https://www.xelay.ink',authorization:'Bearer synthetic-local-session'},body},response)
  }catch(e){res.statusCode=400;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({error:e.message}))}
 }).catch(()=>{res.statusCode=500;res.end()})
})
await server.listen()
console.log('Local opportunities package: http://127.0.0.1:'+port+'/.opportunities-preview.local/index.html?student=approved')
console.log('Model: '+(real?'real, local selected synthetic offers only':'synthetic, no external calls')+'; payments: isolated synthetic SQL ledger')
for(const sig of ['SIGINT','SIGTERM'])process.once(sig,async()=>{await server.close();await fx.close();process.exit(0)})
