import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createPreviewServer } from './build/local-preview.mjs'
import { publicationRevisionsFixture } from './security/teaching-test-publication-revisions-fixture.mjs'

// All identities, questions, attempts and RPCs in this preview are local and synthetic.
const root = fileURLToPath(new URL('../', import.meta.url))
const directory = path.join(root, '.teaching-device-preview.local')
const port = 3192
await mkdir(directory, { recursive: true })
const fx = await publicationRevisionsFixture()
await fx.db.exec(await readFile(path.join(root, 'supabase/migrations/202611140120_teaching_first_exit_submission.sql'), 'utf8'))
const { ids, groups, db } = fx
for (const [id, name] of [[ids.owner, 'Олена Прикладенко'], [ids.studentA, 'Марія Прикладенко'], [ids.studentB, 'Данило Зразковий'], [ids.headA, 'Андрій Навчальний']]) {
  await db.query('update profiles set full_name=$1 where id=$2', [name, id])
  await db.query('update teaching_entries set full_name=$1 where user_id=$2', [name, id])
}
await db.query("update teaching_courses set title='Основи менеджменту' where id=$1", [ids.course])
await db.query("update study_groups set group_name='Група А · навчальний приклад' where id=$1", [groups[0]])
await db.query("update study_groups set group_name='Група Б · навчальний приклад' where id=$1", [groups[1]])
const now = Date.now()
const common = { title: 'Контрольна · оновлення часу', variants: [], targets: groups.map(group_id => ({ group_id, audience_mode: 'all', subgroup_ids: [] })), closes_at: new Date(now + 3600000).toISOString() }
const published = await fx.createTest(common)
const publicationId = published.definition.id
const early = await fx.complete(ids.studentA, publicationId)
const later = await fx.complete(ids.studentB, publicationId, { group: groups[1] })
const active = await fx.testMutate(ids.headA, 'start', { id: publicationId, group_id: groups[0] })
await db.query("update teaching_test_attempts set started_at=(clock_timestamp() at time zone 'Europe/Kyiv')::date+time '13:10' at time zone 'Europe/Kyiv' where id=$1", [early.attempt.id])
await db.query("update teaching_test_attempts set started_at=(clock_timestamp() at time zone 'Europe/Kyiv')::date+time '13:26' at time zone 'Europe/Kyiv' where id=$1", [later.attempt.id])
await fx.stage(publicationId, { duration_seconds: 1800, closes_at: new Date(now + 7200000).toISOString() })
const strict = await fx.createTest({ title: 'Самостійна · здача після виходу', variants: [], restrict_tab_switch: true, discourage_capture: true, duration_seconds: 1200 })
const strictId = strict.definition.id
const previewSession = randomUUID()
await db.exec('create table if not exists auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz)')
await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [previewSession, ids.studentA])
await db.exec(await readFile(path.join(root, 'supabase/migrations/20261128214811_teaching_attempt_device_and_exam.sql'),'utf8'))
const signatures = {
  xelay_teaching_test: ['p_test_id'], xelay_teaching_test_mutate: ['p_action', 'p_payload'],
  xelay_teaching_tests: ['p_course_id', 'p_group_id'], xelay_teaching_course: ['p_course_id'],
  xelay_teaching_audience: ['p_course_id'], xelay_teaching_question_bank: ['p_course_id'],
}
const reply = (res, status, data) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(data)) }
let queue = Promise.resolve()
function serialized(fn) { const next = queue.then(fn); queue = next.catch(() => {}); return next }
const virtual = '\0xelay-exam-preview-transport'
const transport = `const deny=()=>{throw Error('LOCAL_PREVIEW_ONLY')}; export const supabase={rpc:async(name,args={})=>{try{const response=await fetch('/__exam-preview/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({device:(localStorage.getItem('xelay-preview-device')||(()=>{const value=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');localStorage.setItem('xelay-preview-device',value);return value})()),role:sessionStorage.getItem('xelay-exam-preview-role')||'teacher',name,args})});return await response.json()}catch(error){return {data:null,error:{message:error.message}}}},from:deny,channel:deny,storage:new Proxy({},{get:()=>deny}),auth:new Proxy({},{get:()=>deny})};`
await writeFile(path.join(directory, 'index.html'), '<!doctype html><html lang="uk"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Xelay · Перевірка тестування</title></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>')
await writeFile(path.join(directory, 'main.tsx'), "\nimport React,{useEffect,useMemo,useState}from'react';import{createRoot}from'react-dom/client';\nimport'../src/index.css';import'../src/components/teaching/teaching.css';import'../src/components/teaching/teaching-workflow.css';import'../src/components/teaching/teaching-tests.css';\nimport{ToastProvider}from'../src/context/ToastContext';import{SeasonalThemePreviewProvider}from'../src/context/ThemeContext';\nimport{TeachingTestIntegritySettings}from'../src/components/teaching/TeachingTestIntegritySettings';\nimport{TeachingTestRunner}from'../src/components/teaching/TeachingTestRunner';\nimport{TeachingButton}from'../src/components/teaching/TeachingUI';\nimport{createSupabaseTeachingTestRepository,teachingTestError}from'../src/lib/teachingTests';\nimport{teachingTestPublicationDefinition}from'../src/lib/teachingTestPublication';\nfunction Preview(){\nconst[config,setConfig]=useState<any>(null),[settings,setSettings]=useState<any>(null),[student,setStudent]=useState(false),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);\nconst repository=useMemo(()=>createSupabaseTeachingTestRepository(),[]);\nuseEffect(()=>{sessionStorage.setItem('xelay-exam-preview-role','teacher');fetch('/__exam-preview/config').then(r=>r.json()).then(data=>{setConfig(data);setSettings(data.detail.test)}).catch(e=>setNotice(e.message))},[]);\nasync function save(){setBusy(true);sessionStorage.setItem('xelay-exam-preview-role','teacher');try{const result=await repository.mutate('save_test',{...teachingTestPublicationDefinition(settings),id:settings.id,version:settings.version,expected_user_id:config.teacherId});setSettings(result.test);setNotice('Налаштування збережені в локальній базі.')}catch(e){setNotice(teachingTestError(e))}finally{setBusy(false)}}\nreturn <main className=\"min-h-screen bg-background text-foreground\"><div className=\"mx-auto max-w-5xl px-5 py-10\"><p className=\"text-xs font-semibold uppercase tracking-widest text-primary\">Xelay · локальний перегляд</p><h1 className=\"mt-3 text-3xl font-semibold\">Два режими тестування</h1><p className=\"mt-3 text-muted-foreground\">Налаштування викладача та пробна спроба студента. Усі дані вигадані, робочий Xelay не змінюється.</p><div className=\"mt-8 grid items-start gap-6 md:grid-cols-2\"><section className=\"teaching-card\"><h2 className=\"text-xl font-semibold\">Налаштування тесту</h2>{settings?<><TeachingTestIntegritySettings test={settings} disabled={busy} onChange={patch=>setSettings(current=>({...current,...patch}))}/><div className=\"mt-5\"><TeachingButton primary disabled={busy} onClick={save}>{busy?'Зберігаємо…':'Зберегти налаштування'}</TeachingButton></div></>:<p role=\"status\">Завантажуємо…</p>}{notice&&<p className=\"teaching-note mt-4\" role=\"status\">{notice}</p>}</section><section className=\"teaching-card\"><h2 className=\"text-xl font-semibold\">Спробувати як студент</h2><p className=\"my-4 text-sm text-muted-foreground\">Відкрийте звичайний тест, оберіть відповідь та оновіть сторінку. Спроба і відлік часу збережуться. Якщо ввімкнено контроль виходу, перехід до іншої вкладки здасть роботу.</p><TeachingButton primary disabled={!config||busy} onClick={()=>{sessionStorage.setItem('xelay-exam-preview-role','student');setStudent(true)}}>Відкрити пробний тест</TeachingButton><div className=\"mt-6 border-t pt-5\"><h3 className=\"font-semibold\">Safe Exam Browser</h3><p className=\"mt-2 text-sm text-muted-foreground\">Режим можна обрати в налаштуваннях ліворуч. Для проходження потрібні встановлений SEB і конфігурація викладача. Цей перегляд не імітує підтвердження захищеного браузера.</p></div><p className=\"mt-6 text-xs text-muted-foreground\">Зміни зберігаються до вимкнення цього локального перегляду. Реальні оцінки не використовуються.</p></section></div></div>{student&&config&&<TeachingTestRunner repository={repository} testId={config.strictId} groupId={config.groupId} userId={config.studentId} onClose={()=>{setStudent(false);sessionStorage.setItem('xelay-exam-preview-role','teacher')}}/>}</main>}\ncreateRoot(document.getElementById('root')!).render(<SeasonalThemePreviewProvider initialTheme=\"light\"><ToastProvider><Preview/></ToastProvider></SeasonalThemePreviewProvider>);\n")

const server = await createPreviewServer({
  root, port, htmlPath: path.join(directory, 'index.html'),
  fixture: {
    resolveId(source, importer) { if (!importer || !source.startsWith('.')) return null; const file = path.resolve(path.dirname(importer.split('?')[0]),source).replaceAll('\\','/'); return ['src/lib/supabase','src/lib/supabase.ts'].some(item=>file===path.join(root,item).replaceAll('\\','/')) ? virtual : null },
    load(id) { return id===virtual ? transport : null },
    configureServer(server) { server.middlewares.use(async(req,res,next)=>{
    res.setHeader('Content-Security-Policy', "connect-src 'self'; object-src 'none'; frame-src 'none'")
    const route=req.url?.split('?')[0];if(route?.startsWith('/api/'))return reply(res,403,{error:'LOCAL_PREVIEW_ONLY'});if(!route?.startsWith('/__exam-preview/'))return next()
    if(req.headers.origin&&req.headers.origin!==`http://127.0.0.1:${port}`)return reply(res,403,{error:{message:'PREVIEW_ORIGIN_DENIED'}})
    try{
      if(route==='/__exam-preview/config'&&req.method==='GET')return reply(res,200,await serialized(async()=>({detail:await fx.testDetail(ids.owner,strictId),snapshot:await fx.rpc(ids.owner,'xelay_teaching_course',[ids.course]),teacherId:ids.owner,studentId:ids.studentA,groupId:groups[0],strictId})))
      if(route!=='/__exam-preview/rpc'||req.method!=='POST')return reply(res,404,{error:{message:'PREVIEW_ROUTE_UNKNOWN'}})
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>2*1024*1024)throw Error('PREVIEW_TOO_LARGE')}
      const request=JSON.parse(raw),actor=request.role==='teacher'?ids.owner:request.role==='student'?ids.studentA:null,keys=signatures[request.name]
      if(!actor||!keys||Object.keys(request.args||{}).some(key=>!keys.includes(key)))throw Error('PREVIEW_RPC_DENIED')
      const values=keys.map(key=>{let value=request.args[key]??null;if(key==='p_payload')value={...value,expected_user_id:actor};return value&&typeof value==='object'?JSON.stringify(value):value})
      return reply(res,200,{data:await serialized(async()=>{
        if(actor===ids.owner)return fx.rpc(actor,request.name,values)
        const args=keys.map((key,i)=>'$'+(i+3)+'::'+(key==='p_action'?'text':key==='p_payload'?'jsonb':'uuid')).join(',')
        const result=await fx.asUser(actor,`with identity as materialized(select set_config('request.jwt.claims',(auth.jwt()||jsonb_build_object('session_id',$1::text))::text,true)), headers as materialized(select set_config('request.headers',jsonb_build_object('x-xelay-test-device',$2::text)::text,true)) select public.${request.name}(${args}) result from identity,headers`,[previewSession,request.device||'',...values])
        return result.rows[0].result
      }),error:null})
    }catch(error){return reply(res,200,{data:null,error:{code:error.code||'',message:error.message}})}
  })},
  },
})
await server.listen()
console.log(`http://127.0.0.1:${port}/.teaching-device-preview.local/index.html`)
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{void server.close().then(()=>fx.close()).finally(()=>process.exit(0))})
