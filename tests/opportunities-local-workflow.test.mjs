import test from 'node:test'
import assert from 'node:assert/strict'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'

test('local organization preview follows the same moderation and consent lifecycle', async t => {
  const entries=new Map(), localStorage={getItem:k=>entries.get(k)||null,setItem:(k,v)=>entries.set(k,String(v)),removeItem:k=>entries.delete(k)}
  const load=teacherModuleLoader({localStorage,crypto:globalThis.crypto})
  const {createLocalOpportunitiesRepository:repo}=load('src/lib/opportunities/localRepository.ts')
  const {newOrganization,newOrganizationOffer}=load('src/lib/opportunities/organizations.ts')
  const school=repo('school',false,true), admin=repo('admin'),student=repo('student'),company=repo('company')
  const identity=(await school.load()).actor
  let org=newOrganization(identity.id,'school',{name:'Школа тестування',contactName:'Тестовий представник',contactEmail:'school@example.test',description:'Навчаємо працювати з даними та будувати звіти.',website:'https://example.test',legalName:'Тестова організація',registrationCode:'12345678',verificationNote:'Тестове підтвердження представника школи.'})
  await t.test('draft persists across reload but is hidden from students',async()=>{
    const saved=await school.execute({type:'company.save',company:org});org=saved.companies.find(c=>c.id===org.id)
    assert.equal((await repo('school',false,true).load()).companies.find(c=>c.id===org.id).name,org.name)
    assert.equal((await student.load()).companies.some(c=>c.id===org.id),false)
    await assert.rejects(school.execute({type:'company.review',id:org.id,expectedRevision:org.revision,status:'approved',note:''}),/адміністратору/)
  })
  await t.test('student completes résumé without admin moderation and explicitly chooses discovery',async()=>{
    const {emptyResume}=load('src/lib/opportunities/types.ts'),state=await student.load()
    assert.equal(state.opportunities.length,0)
    let resume={...emptyResume(state.actor),avatarUrl:'https://example.test/avatar.png',headline:'Аналітика',about:'Навчаюся працювати з даними й хочу розвиватися в аналітиці.',education:'Економіка, другий курс',skills:['Excel'],languages:'Українська',city:'Київ',contact:'student@example.test'}
    resume=(await student.execute({type:'resume.save',resume})).resume
    const completed=await student.execute({type:'resume.submit',expectedVersion:resume.version,discoverable:true})
    assert.equal(completed.resumeReview.status,'approved')
    assert.equal(completed.resumeReview.reviewedAt,null)
    assert.equal(completed.resumeReview.discoverable,true)
    assert.equal((await admin.load()).resumeQueue.length,0)
    const reloaded=await repo('student').load()
    assert.ok(reloaded.opportunities.length>0)
    assert.equal(reloaded.resumeReview.approvedResume.id,resume.id)
    assert.equal(reloaded.resumeReview.approvedResume.version,resume.version)
  })
  await t.test('moderator accepts current application; private evidence is not public',async()=>{
    const pending=await school.execute({type:'company.submit',id:org.id});org=pending.companies.find(c=>c.id===org.id)
    await assert.rejects(school.execute({type:'company.save',company:org}),/перевірки/)
    await admin.execute({type:'company.review',id:org.id,expectedRevision:org.revision,status:'approved',note:''})
    org=(await school.load()).companies.find(c=>c.id===org.id)
    assert.equal(org.status,'approved')
    const publicOrg=(await student.load()).companies.find(c=>c.id===org.id)
    assert.equal(publicOrg.verificationNote,'');assert.equal(publicOrg.registrationCode,'')
    assert.equal((await school.load()).candidateResumes.length,0)
  })
  let course=newOrganizationOffer(org),applicationId
  course={...course,title:'Аналітика для початківців',summary:'Навчання на практичних прикладах.',description:'Практика з таблицями, аналіз даних та фінальний звіт.',compensation:'Безкоштовно',employment:'4 тижні',syllabus:'Таблиці, діаграми, звіти',instructors:'Тестовий викладач',schedule:'Вівторок, 18:00'}
  await t.test('course approval is required, stale and pending edits are denied',async()=>{
    let saved=await school.execute({type:'opportunity.save',opportunity:course});course=saved.opportunities.find(o=>o.id===course.id)
    assert.equal((await student.load()).opportunities.some(o=>o.id===course.id),false)
    const pending=await school.execute({type:'opportunity.submit',id:course.id});const latest=pending.opportunities.find(o=>o.id===course.id)
    await assert.rejects(school.execute({type:'opportunity.save',opportunity:course}),/змінився/)
    await assert.rejects(school.execute({type:'opportunity.save',opportunity:latest}),/перевірку/)
    await admin.execute({type:'opportunity.review',id:course.id,expectedRevision:latest.revision,status:'approved',note:''})
    course=(await student.load()).opportunities.find(o=>o.id===course.id);assert.equal(course.syllabus,'Таблиці, діаграми, звіти')
  })
  await t.test('course inquiry omits CV and requires explicit consent; duplicate is denied',async()=>{
    const command={type:'application.submit',opportunityId:course.id,contact:'student@example.test',message:'Підкажіть про програму',consent:true}
    await assert.rejects(student.execute({...command,consent:false}),/Підтвердь/)
    const saved=await student.execute(command);const app=saved.applications.find(a=>a.opportunityId===course.id);applicationId=app.id
    assert.equal(app.resumeShared,false);assert.equal(app.resumeSnapshot.education,'');assert.equal(app.resumeSnapshot.file,null)
    await assert.rejects(student.execute(command),/уже існує/)
    assert.equal((await admin.load()).applications.length,0)
  })
  await t.test('messages survive reload and are private to both participants',async()=>{
    await school.execute({type:'application.message',id:applicationId,body:'Вітаємо! Починаємо у вівторок.'})
    await student.execute({type:'application.message',id:applicationId,body:'Дякую, буду!'})
    const loaded=(await repo('school',false,true).load()).applications.find(a=>a.id===applicationId)
    assert.equal(loaded.messages.length,2)
    await assert.rejects(company.execute({type:'application.message',id:applicationId,body:'Чужий текст'}),/доступу/)
    await assert.rejects(admin.execute({type:'application.message',id:applicationId,body:'Чужий текст'}),/доступу/)
  })
  await t.test('withdrawal and closing preserve history while stopping new activity',async()=>{
    await student.execute({type:'application.status',id:applicationId,status:'withdrawn'})
    const app=(await school.load()).applications.find(a=>a.id===applicationId);assert.equal(app.messages.length,2);assert.equal(app.contact,'')
    await assert.rejects(school.execute({type:'application.message',id:applicationId,body:'Після завершення'}),/завершено/)
    const current=(await school.load()).opportunities.find(o=>o.id===course.id)
    await school.execute({type:'opportunity.review',id:course.id,expectedRevision:current.revision,status:'closed',note:''})
    assert.equal((await student.load()).opportunities.find(o=>o.id===course.id).title,course.title)
  })
})

test('company lifecycle preserves application snapshot and isolates another company across reloads',async t=>{
  const entries=new Map(),localStorage={getItem:k=>entries.get(k)||null,setItem:(k,v)=>entries.set(k,String(v)),removeItem:k=>entries.delete(k)}
  const load=teacherModuleLoader({localStorage,crypto:globalThis.crypto})
  const {createLocalOpportunitiesRepository:repo}=load('src/lib/opportunities/localRepository.ts')
  const {newOrganization,newOrganizationOffer}=load('src/lib/opportunities/organizations.ts')
  const {emptyResume}=load('src/lib/opportunities/types.ts')
  const company=repo('company',false,true),foreign=repo('company'),admin=repo('admin'),student=repo('student')
  const actor=(await company.load()).actor,studentActor=(await student.load()).actor
  let org=newOrganization(actor.id,'company',{name:'Команда фінансових досліджень',contactName:'Тестова представниця',contactEmail:'company@example.test',description:'Команда досліджує фінансові ринки та навчає молодших аналітиків.',website:'https://example.test',legalName:'Тестова компанія',registrationCode:'12345678',verificationNote:'Представництво підтверджене службовим прикладом.'})
  let resume={...emptyResume(studentActor),avatarUrl:'https://example.test/avatar.png',headline:'Молодша аналітикиня',about:'Навчаюся аналізувати економічні дані та хочу працювати з реальними фінансовими задачами.',education:'КНУ, економіка, другий курс',skills:['Excel','SQL'],languages:'Українська',city:'Київ',contact:'student@example.test'}
  resume=(await student.execute({type:'resume.save',resume})).resume
  await student.execute({type:'resume.submit',expectedVersion:resume.version,discoverable:true})
  let job,applicationId
  await t.test('private organization draft persists and only admin approves its current revision',async()=>{
    org=(await company.execute({type:'company.save',company:org})).companies.find(c=>c.id===org.id)
    assert.equal((await repo('company',false,true).load()).companies.find(c=>c.id===org.id).verificationNote,org.verificationNote)
    assert.equal((await student.load()).companies.some(c=>c.id===org.id),false)
    assert.equal((await foreign.load()).companies.some(c=>c.id===org.id),false)
    await assert.rejects(foreign.execute({type:'company.save',company:{...org,name:'Чужа правка'}}),/доступу|права|власник/)
    const oldRevision=org.revision
    org=(await company.execute({type:'company.submit',id:org.id})).companies.find(c=>c.id===org.id)
    await assert.rejects(admin.execute({type:'company.review',id:org.id,expectedRevision:oldRevision,status:'approved',note:''}),/змінил|актуальн/)
    await admin.execute({type:'company.review',id:org.id,expectedRevision:org.revision,status:'approved',note:''})
    org=(await company.load()).companies.find(c=>c.id===org.id)
    const publicOrg=(await student.load()).companies.find(c=>c.id===org.id)
    assert.equal(publicOrg.status,'approved')
    assert.equal(publicOrg.registrationCode,'')
    assert.equal(publicOrg.contactEmail,'')
    assert.equal(publicOrg.verificationNote,'')
  })
  await t.test('job draft and pending publication stay hidden, approved publication can receive applications',async()=>{
    job={...newOrganizationOffer(org),title:'Молодший фінансовий аналітик',summary:'Робота з фінансовими даними за підтримки наставника.',description:'Побудова таблиць, перевірка показників і підготовка фінансових звітів.',requirements:'Базовий Excel і готовність навчатися',benefits:'Наставник і гнучкі робочі години',compensation:'18 000–22 000 грн',paid:'yes',employment:'Часткова зайнятість',experience:'Без досвіду',schedule:'Пн–Пт, 16:00–20:00'}
    job=(await company.execute({type:'opportunity.save',opportunity:job})).opportunities.find(o=>o.id===job.id)
    assert.equal((await repo('company',false,true).load()).opportunities.find(o=>o.id===job.id).schedule,job.schedule)
    assert.equal((await student.load()).opportunities.some(o=>o.id===job.id),false)
    assert.equal((await foreign.load()).opportunities.some(o=>o.id===job.id),false)
    await assert.rejects(foreign.execute({type:'opportunity.save',opportunity:{...job,title:'Чуже оголошення'}}),/права|доступу/)
    job=(await company.execute({type:'opportunity.submit',id:job.id})).opportunities.find(o=>o.id===job.id)
    await assert.rejects(student.execute({type:'application.submit',opportunityId:job.id,message:'Хочу долучитися',contact:resume.contact,consent:true,resumeVersion:resume.version}),/завершився/)
    await admin.execute({type:'opportunity.review',id:job.id,expectedRevision:job.revision,status:'approved',note:''})
    assert.equal((await student.load()).opportunities.find(o=>o.id===job.id).compensation,'18 000–22 000 грн')
  })
  await t.test('application snapshots the submitted CV and does not grant public candidate search',async()=>{
    await assert.rejects(student.execute({type:'application.submit',opportunityId:job.id,message:'Хочу долучитися',contact:resume.contact,consent:true,resumeVersion:resume.version+1}),/змінилося/)
    const state=await student.execute({type:'application.submit',opportunityId:job.id,message:'Хочу долучитися до фінансових досліджень.',contact:resume.contact,consent:true,resumeVersion:resume.version})
    const application=state.applications.find(a=>a.opportunityId===job.id);applicationId=application.id
    assert.equal(application.resumeShared,true)
    assert.equal(application.resumeSnapshot.education,resume.education)
    assert.equal(application.resumeSnapshot.version,resume.version)
    assert.equal((await company.load()).candidateAccess,false)
    assert.equal((await company.load()).candidateResumes.length,0)
    const changed=(await student.execute({type:'resume.save',resume:{...resume,headline:'Новий заголовок',education:'Змінена освіта'}})).resume
    await student.execute({type:'resume.submit',expectedVersion:changed.version,discoverable:false})
    const received=(await repo('company',false,true).load()).applications.find(a=>a.id===applicationId)
    assert.equal(received.resumeSnapshot.education,resume.education)
    assert.equal(received.resumeSnapshot.headline,resume.headline)
    assert.equal((await student.load()).resumeReview.discoverable,false)
  })
  await t.test('conversation and stage survive reload, foreign organizations cannot read or mutate them',async()=>{
    await company.execute({type:'application.status',id:applicationId,status:'invited'})
    await company.execute({type:'application.message',id:applicationId,body:'Запрошуємо на коротке знайомство у четвер.'})
    await student.execute({type:'application.message',id:applicationId,body:'Дякую, четвер після 16:00 мені підходить.'})
    const fromCompany=(await repo('company',false,true).load()).applications.find(a=>a.id===applicationId)
    const fromStudent=(await repo('student').load()).applications.find(a=>a.id===applicationId)
    assert.equal(fromCompany.status,'invited')
    assert.equal(fromCompany.messages.length,2)
    assert.equal(fromStudent.messages[1].body,fromCompany.messages[1].body)
    assert.equal((await repo('company').load()).applications.some(a=>a.id===applicationId),false)
    assert.equal((await repo('school').load()).applications.some(a=>a.id===applicationId),false)
    assert.equal((await admin.load()).applications.some(a=>a.id===applicationId),false)
    await assert.rejects(foreign.execute({type:'application.status',id:applicationId,status:'completed'}),/доступу/)
    await assert.rejects(foreign.execute({type:'application.message',id:applicationId,body:'Чуже повідомлення'}),/доступу/)
    await assert.rejects(foreign.execute({type:'company.invite',companyId:org.id,email:'foreign@example.test',role:'recruiter'}),/власник|доступу/)
    assert.equal((await company.load()).applications.find(a=>a.id===applicationId).messages.length,2)
  })
})
