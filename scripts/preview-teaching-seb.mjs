// Native SEB integration fixture. Loopback only; no real identities or credentials.
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createPreviewServer } from './build/local-preview.mjs'
import { publicationRevisionsFixture } from './security/teaching-test-publication-revisions-fixture.mjs'
import { validateExamEnvelope } from '../server/teachingExam.ts'

const root=fileURLToPath(new URL('../',import.meta.url))
const directory=path.join(root,'.teaching-seb-preview.local'), port=3193
await mkdir(directory,{recursive:true})
const key=(await readFile(path.join(directory,'allowed-browser-key.txt'),'utf8')).trim()
if(!/^[a-f0-9]{64}$/i.test(key))throw Error('Save the real ConfigTool Browser Exam Key first')
const fx=await publicationRevisionsFixture(),{db,ids,groups}=fx
await db.exec('create table if not exists auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz)')
for(const migration of ['202611140120_teaching_first_exit_submission.sql','20261128214811_teaching_attempt_device_and_exam.sql'])
  await db.exec(await readFile(path.join(root,'supabase/migrations',migration),'utf8'))
const session=randomUUID(), bearer='synthetic-local-'+randomBytes(24).toString('hex')
await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[session,ids.studentA])
await db.query("update profiles set full_name='Марія Прикладенко' where id=$1",[ids.studentA])
const test=await fx.createTest({title:'Локальна перевірка Safe Exam Browser',variants:[],testing_mode:'exam',exam_browser_keys:[key],duration_seconds:1200})
const testId=test.definition.id
const code=(await db.query('select current_code from teaching_test_access_codes where test_id=$1',[testId])).rows[0].current_code
const config={testId,groupId:groups[0],studentId:ids.studentA,code}
const recoveryPassword=(await readFile(path.join(directory,'recovery-password.txt'),'utf8')).trim()
const claims={sub:ids.studentA,session_id:session,role:'authenticated',aal:'aal1'}
let queue=Promise.resolve(),offlineUntil=0
function serialized(fn){const next=queue.then(fn);queue=next.catch(()=>{});return next}
const reply=(res,status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(data))}
const log=async(event)=>appendFile(path.join(directory,'native-events.jsonl'),JSON.stringify({at:new Date().toISOString(),...event})+'\n')
const virtual='\0xelay-seb-local-transport'
const transport=`import{teachingTestDevice}from'./src/lib/teachingTestDevice';const deny=()=>{throw Error('LOCAL_PREVIEW_ONLY')};export const supabase={auth:{getSession:async()=>({data:{session:{access_token:${JSON.stringify(bearer)},user:{id:${JSON.stringify(ids.studentA)}}}},error:null})},rpc:async(name,args={})=>{try{return await(await fetch('/__seb/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,args,device:teachingTestDevice(${JSON.stringify(ids.studentA)})})})).json()}catch(e){return{data:null,error:{message:e.message}}}},from:deny,channel:deny,storage:new Proxy({},{get:()=>deny})};`
await writeFile(path.join(directory,'index.html'),'<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Xelay · SEB local check</title></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>')
await writeFile(path.join(directory,'main.tsx'),`
import React,{useState,useMemo,useEffect}from'react';import{createRoot}from'react-dom/client';
import'../src/index.css';import'../src/components/teaching/teaching.css';import'../src/components/teaching/teaching-workflow.css';
import{ToastProvider}from'../src/context/ToastContext';import{SeasonalThemePreviewProvider}from'../src/context/ThemeContext';
import{TeachingTestRunner}from'../src/components/teaching/TeachingTestRunner';
import{createSupabaseTeachingTestRepository}from'../src/lib/teachingTests';import{teachingExamRequest}from'../src/lib/teachingExam';
const config=${JSON.stringify(config)};
function App(){const[open,setOpen]=useState(false),[result,setResult]=useState('Перевірка ще не запускалася.');const repo=useMemo(()=>createSupabaseTeachingTestRepository(),[]);
useEffect(()=>{if(navigator.userAgent.includes('SEB'))void check()},[]);
async function check(){try{setResult('Перевіряємо справжній ключ SEB…');const saved=JSON.parse(sessionStorage.getItem('seb-check')||'null');
if(saved){const state=await teachingExamRequest('detail',{id:config.testId});if(state.attempt.id!==saved.id||state.attempt.expires_at!==saved.deadline||state.attempt.answers[saved.question]!==saved.answer)throw Error('RELOAD_MISMATCH');const finished=await teachingExamRequest('finish',{id:config.testId,attempt_id:state.attempt.id,version:state.attempt.version});if(finished.attempt.status!=='submitted')throw Error('FINISH_FAILED');setResult('SEB підтверджено. Відповідь та таймер збереглися після оновлення. Роботу здано.');return}
const state=await teachingExamRequest('start',{id:config.testId,group_id:config.groupId,access_code:config.code});const q=state.attempt.current_question;const answer=q.options?.[0]?.id||'b';const next=await teachingExamRequest('save_answer',{id:config.testId,attempt_id:state.attempt.id,question_id:q.id,answer,version:state.attempt.version});sessionStorage.setItem('seb-check',JSON.stringify({id:next.attempt.id,deadline:next.attempt.expires_at,question:q.id,answer}));setResult('Відповідь збережена. Перевіряємо оновлення сторінки…');setTimeout(()=>location.reload(),1500);}catch(e){setResult(String(e.message));void fetch('/__seb/client-error',{method:'POST',body:JSON.stringify({message:String(e.message)})})}}
return <main style={{padding:40,maxWidth:900,margin:'auto'}}><h1 className="text-3xl font-semibold">Safe Exam Browser · локальна перевірка</h1><p className="my-6">Усі учасники та оцінки вигадані. Код доступу: <strong>{config.code}</strong>.</p><div className="flex flex-wrap gap-4"><button className="teaching-button" onClick={check}>Перевірити ключ, відповідь і таймер</button><button className="teaching-button" onClick={()=>location.reload()}>Оновити сторінку</button><button className="teaching-button" onClick={()=>setOpen(true)}>Відкрити звичайний інтерфейс тесту</button></div><p role="status" className="my-8">{result}</p><p>Вихід із SEB: кнопка завершення внизу праворуч. Пароль лише для цієї локальної перевірки: <code>${recoveryPassword}</code></p>{open&&<TeachingTestRunner repository={repo} testId={config.testId} groupId={config.groupId} userId={config.studentId} onClose={()=>setOpen(false)}/>}</main>}
createRoot(document.getElementById('root')!).render(<SeasonalThemePreviewProvider initialTheme="light"><ToastProvider><App/></ToastProvider></SeasonalThemePreviewProvider>);
`)
const signatures={xelay_teaching_tests:['p_course_id','p_group_id'],xelay_teaching_test:['p_test_id'],xelay_teaching_test_mutate:['p_action','p_payload']}
const server=await createPreviewServer({root,port,htmlPath:path.join(directory,'index.html'),fixture:{
  resolveId(source,importer){if(!importer||!source.startsWith('.'))return null;const file=path.resolve(path.dirname(importer.split('?')[0]),source).replaceAll('\\','/');return ['src/lib/supabase','src/lib/supabase.ts'].some(item=>file===path.join(root,item).replaceAll('\\','/'))?virtual:null},
  load(id){return id===virtual?transport:null},
  configureServer(server){server.middlewares.use(async(req,res,next)=>{
    res.setHeader('Content-Security-Policy',"connect-src 'self'; object-src 'none'; frame-src 'none'")
    const route=req.url?.split('?')[0]
    if(route!=='/api/teaching-exam'&&!route?.startsWith('/__seb/')){if(route?.startsWith('/api/'))return reply(res,403,{error:'LOCAL_PREVIEW_ONLY'});return next()}
    if(req.headers.origin&&req.headers.origin!==`http://127.0.0.1:${port}`)return reply(res,403,{error:'LOCAL_ORIGIN_DENIED'})
    try{
      if(route==='/__seb/state'&&req.method==='GET')return reply(res,200,await serialized(async()=>({attempts:(await db.query('select status,answers,expires_at,completion_reason from teaching_test_attempts where test_id=$1',[testId])).rows})))
      if(req.method!=='POST')return reply(res,405,{error:'METHOD_NOT_ALLOWED'})
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>250000)throw Error('TEST_INVALID_INPUT')}
      if(route==='/__seb/client-error'){await log({clientError:JSON.parse(raw).message});return reply(res,200,{ok:true})}
      if(route==='/__seb/offline'){offlineUntil=Date.now()+20000;return reply(res,200,{seconds:20})}
      if(Date.now()<offlineUntil)return reply(res,503,{error:'LOCAL_SIMULATED_OFFLINE'})
      if(route==='/api/teaching-exam'){
        if(req.headers.authorization!==`Bearer ${bearer}`)throw Error('TEST_FORBIDDEN')
        const envelope=validateExamEnvelope({url:req.url,body:raw,headers:req.headers},`http://127.0.0.1:${port}`)
        const{body,url,proof}=envelope
        const data=await serialized(async()=>{
          await db.exec("set role service_role; select set_config('request.jwt.claims','{\"role\":\"service_role\"}',false)")
          try{return(await db.query('select public.xelay_teaching_exam_request($1::jsonb,$2,$3::jsonb,$4,$5,$6) result',[JSON.stringify(claims),body.action,JSON.stringify({...body.payload,expected_user_id:ids.studentA}),body.device,url,proof])).rows[0].result}
          finally{await db.exec('reset role; reset "request.jwt.claims"')}
        })
        await log({action:body.action,nativeProof:true,status:data.attempt?.status,expiresAt:data.attempt?.expires_at,answers:data.attempt?.answers})
        return reply(res,200,data)
      }
      if(route!=='/__seb/rpc')return reply(res,404,{error:'NOT_FOUND'})
      const request=JSON.parse(raw),keys=signatures[request.name]
      if(!keys||Object.keys(request.args||{}).some(k=>!keys.includes(k)))throw Error('TEST_FORBIDDEN')
      const values=keys.map(k=>{const value=request.args[k]??null;return value&&typeof value==='object'?JSON.stringify(value):value})
      const data=await serialized(async()=>{
        const args=keys.map((k,i)=>'$'+(i+3)+'::'+(k==='p_action'?'text':k==='p_payload'?'jsonb':'uuid')).join(',')
        return(await fx.asUser(ids.studentA,`with identity as materialized(select set_config('request.jwt.claims',(auth.jwt()||jsonb_build_object('session_id',$1::text))::text,true)),headers as materialized(select set_config('request.headers',jsonb_build_object('x-xelay-test-device',$2::text)::text,true)) select public.${request.name}(${args}) result from identity,headers`,[session,request.device,...values])).rows[0].result
      })
      return reply(res,200,{data,error:null})
    }catch(error){await log({error:error.message,route});return reply(res,route==='/api/teaching-exam'?403:200,route==='/api/teaching-exam'?{error:error.message}:{data:null,error:{message:error.message}})}
  })},
}})
await server.listen()
console.log(`Native SEB fixture ready: http://127.0.0.1:${port}/.teaching-seb-preview.local/index.html`)
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{void server.close().then(()=>fx.close()).finally(()=>process.exit(0))})
