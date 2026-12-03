import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { opportunitiesFixture } from './helpers/opportunitiesFixture.mjs'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
const { createServerBusinessNotificationRepository, decodeBusinessNotificationPage } = teacherModuleLoader()('src/lib/business/notificationRepository.ts')

test('durable inbox delivers between authenticated accounts with transactional isolation', { timeout: 120000 }, async t => {
  const f = await opportunitiesFixture(); t.after(() => f.close())
  const { db, ids, asUser } = f
  for (const migration of ['20261202154729_business_tutoring_foundation.sql','20261202184209_business_notification_inbox.sql']) await db.exec(await readFile(new URL('../supabase/migrations/' + migration, import.meta.url), 'utf8'))
  await db.exec('update business_private.settings set enabled=true')
  const list = async (user, query = {}) => (await asUser(user, 'select xelay_business_notifications($1::jsonb) data', [JSON.stringify(query)])).rows[0].data
  const command = async (user, command) => (await asUser(user, 'select xelay_business_notification_command($1::jsonb) data', [JSON.stringify(command)])).rows[0].data
  const companyId = await f.approveOrganization('company'), offer = f.offer(companyId, 'job')
  await f.publish(ids.company, offer)
  await db.query("insert into opportunities_resumes(owner_id,id,version,visibility,data) values($1,$2,1,'private',$3::jsonb)",[ids.student,randomUUID(),JSON.stringify({fullName:'Synthetic Student',contact:'student@example.test'})])
  let appId, firstMessage, membershipId

  await t.test('all tables have RLS; anon, direct writes and private enqueue are denied', async () => {
    for (const table of ['notification_events','notification_receipts','notification_preferences','notification_outbox','notification_rate']) {
      assert.equal((await db.query('select relrowsecurity from pg_class where oid=$1::regclass', ['business_private.' + table])).rows[0].relrowsecurity, true)
      await assert.rejects(asUser(ids.student, 'select * from business_private.' + table), e => e.code === '42501')
    }
    await assert.rejects(asUser(null,'select xelay_business_notifications()',[],'anon'), e => e.code === '42501')
    await assert.rejects(asUser(ids.student,"select business_private.enqueue_business_notification('{}','forged','messages','application',gen_random_uuid(),'Forged','','{}','1')"), e => e.code === '42501')
  })

  await t.test('application and message delivery are real server writes, without browser storage', async () => {
    await f.rpc(ids.student, { type: 'application.submit', opportunityId: offer.id, contact: 'student@example.test', message: 'Хочу пройти курс', consent: true })
    appId = (await db.query('select id from opportunities_applications where opportunity_id=$1', [offer.id])).rows[0].id
    const ownerPage = await list(ids.company)
    assert.ok(ownerPage.items.some(n => n.target.entityId === appId && n.category === 'applications'))
    assert.equal((await list(ids.stranger)).items.length, 0)
    await f.rpc(ids.company, { type: 'application.message', id: appId, body: 'Вітаємо! Можемо узгодити час.' })
    const a = await list(ids.student, { filter: 'messages' })
    firstMessage = a.items[0]
    assert.equal(firstMessage.body, 'Вітаємо! Можемо узгодити час.'); assert.equal(firstMessage.read, false)
    assert.equal(firstMessage.target.entityId, appId)
    assert.equal((await db.query('select count(*)::int n from business_private.notification_outbox')).rows[0].n, 0, 'no external emails or pushes claimed')
  })

  await t.test('read state persists across independent clients and cannot mark another recipient', async () => {
    const client = user => ({ rpc: async (name,args) => {
      try { return { data: (await asUser(user, `select ${name}($1::jsonb) data`, [JSON.stringify(args.query ?? args.command)])).rows[0].data, error: null } }
      catch (e) { return { data: null, error: { message: e.message } } }
    } })
    const first = createServerBusinessNotificationRepository(client(ids.student)), second = createServerBusinessNotificationRepository(client(ids.student))
    await first.markRead([firstMessage], true)
    assert.equal((await second.list({ filter: 'messages' })).items[0].read, true)
    await assert.rejects(command(ids.stranger, { type: 'read', items: [firstMessage], read: true }), /FORBIDDEN/)
    await assert.rejects(command(ids.student, { type: 'read', items: [{ id: firstMessage.id, revision: 'wrong' }], read: true }), /STALE/)
    await f.rpc(ids.company, { type: 'application.message', id: appId, body: 'Нове повідомлення після прочитання.' })
    const next = await second.list({ filter: 'messages' })
    assert.equal(next.items.length, 1); assert.equal(next.items[0].read, false); assert.notEqual(next.items[0].id, firstMessage.id)
    await first.markRead([firstMessage], true)
    assert.equal((await second.list({ filter: 'messages' })).items[0].read, false, 'stale UI cannot read a newer incoming message')
  })

  await t.test('recruiter revocation immediately hides old text and prevents reading its receipt', async () => {
    membershipId = randomUUID()
    await db.query("insert into opportunities_members(id,company_id,user_id,email,role,status)values($1,$2,$3,'editor@example.test','recruiter','accepted')", [membershipId,companyId,ids.editor])
    await f.rpc(ids.student, { type: 'application.message', id: appId, body: 'Приватне повідомлення рекрутеру.' })
    const message = (await list(ids.editor, { filter: 'messages' })).items[0]
    assert.equal(message.body, 'Приватне повідомлення рекрутеру.')
    await db.query("update opportunities_members set status='revoked' where id=$1", [membershipId])
    const revoked = await list(ids.editor)
    assert.equal(revoked.items.some(n => n.category === 'messages'), false)
    assert.ok(revoked.items.some(n => n.category === 'access' && n.critical))
    await assert.rejects(command(ids.editor, { type: 'read', items: [message], read: true }), /FORBIDDEN/)
    await db.query("update opportunities_members set status='accepted',role='editor' where id=$1", [membershipId])
    assert.equal((await list(ids.editor,{filter:'messages'})).items.length, 0)
  })

  await t.test('preferences persist server-side and critical access cannot be disabled', async () => {
    await command(ids.student,{type:'preferences',disabledCategories:['messages']})
    assert.equal((await list(ids.student,{filter:'messages'})).items.length,0)
    assert.deepEqual((await list(ids.student)).preferences.disabledCategories,['messages'])
    await assert.rejects(command(ids.editor,{type:'preferences',disabledCategories:['access']}),/INVALID/)
    await command(ids.student,{type:'preferences',disabledCategories:[]})
    assert.ok((await list(ids.student,{filter:'messages'})).items.length)
  })

  await t.test('notification insertion rolls back with its source transaction', async () => {
    const before=(await db.query('select count(*)::int n from business_private.notification_events')).rows[0].n
    await db.exec('begin')
    await db.query("update opportunities_applications set status='invited',updated_at=now() where id=$1",[appId])
    await db.exec('rollback')
    assert.equal((await db.query('select count(*)::int n from business_private.notification_events')).rows[0].n,before)
  })

  await t.test('stable event key prevents duplicates; cursor pages do not repeat events', async () => {
    const put=key=>db.query("select business_private.enqueue_business_notification(array[$1::uuid],$2,'applications','application',$3,'Перевірка','Текст',$4::jsonb,$2)",[ids.student,key,appId,JSON.stringify({module:'opportunities',view:'applications',entityId:appId})])
    const a=await put('same-event'), b=await put('same-event');assert.equal(a.rows[0].enqueue_business_notification,b.rows[0].enqueue_business_notification)
    for(let i=0;i<7;i++)await put('page-event-'+i)
    const first=await list(ids.student,{limit:3}),second=await list(ids.student,{limit:3,cursor:first.nextCursor})
    assert.equal(first.items.length,3);assert.equal(second.items.length,3);assert.ok(first.nextCursor)
    assert.equal(second.items.some(n=>first.items.some(x=>x.id===n.id)),false)
    assert.ok(first.unreadCount>=8)
    await assert.rejects(list(ids.student,{limit:101}),/INVALID/)
    await assert.rejects(command(ids.student,{type:'read',items:Array(101).fill(firstMessage),read:true}),/INVALID/)
  })

  await t.test('source deletion redacts old notifications; caller owner overrides have no effect', async () => {
    assert.equal((await list(ids.stranger,{ownerId:ids.student})).items.length,0)
    await db.query('delete from opportunities_applications where id=$1',[appId])
    assert.equal((await list(ids.student)).items.some(n=>n.target.entityId===appId),false)
  })

  await t.test('bounded request counters reject noisy clients', async () => {
    await db.query("insert into business_private.notification_rate(user_id,operation,bucket,calls) values($1,'list',date_trunc('minute',clock_timestamp()),180) on conflict(user_id,operation) do update set bucket=excluded.bucket,calls=180",[ids.stranger])
    await assert.rejects(list(ids.stranger),/RATE_LIMIT/)
  })
})

test('notification adapter rejects malformed data instead of rendering uncertain ownership', () => {
  assert.throws(()=>decodeBusinessNotificationPage({items:[],unreadCount:-1,nextCursor:null,preferences:{disabledCategories:[]}}))
  assert.throws(()=>decodeBusinessNotificationPage({items:[{}],unreadCount:1,nextCursor:null,preferences:{disabledCategories:[]}}))
})

test('runtime tutor and organizer messages deliver once across real authenticated sessions', {timeout:120000}, async t => {
  const f=await opportunitiesFixture(); t.after(()=>f.close()); const {db,ids,asUser}=f
  for(const name of ['20261202154729_business_tutoring_foundation.sql','20261202184009_business_tutor_organizer_launch_core.sql','20261202184209_business_notification_inbox.sql'])await db.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'))
  await db.exec('update business_private.settings set enabled=true')
  const list=async user=>(await asUser(user,"select xelay_business_notifications('{\"filter\":\"messages\"}') data")).rows[0].data
  const cmd=async(user,name,command)=>(await asUser(user,`select ${name}($1::jsonb) data`,[JSON.stringify(command)])).rows[0].data
  const tutor=randomUUID(),slot=randomUUID(),booking=randomUUID(),org=randomUUID(),event=randomUUID(),registration=randomUUID()
  await db.query("insert into business_private.tutors(id,owner_id,status,data,price_minor,minutes)values($1,$2,'approved',$3,40000,60)",[tutor,ids.editor,JSON.stringify({name:'Tutor',subject:'Math'})])
  await db.query("insert into business_private.slots(id,tutor_id,starts_at,ends_at)values($1,$2,now()+interval '1 day',now()+interval '25 hours')",[slot,tutor])
  await db.query("insert into business_private.bookings(id,tutor_id,slot_id,student_id,status,topic,starts_at,ends_at,price_minor,snapshot)values($1,$2,$3,$4,'paid','Integration',now()+interval '1 day',now()+interval '25 hours',40000,$5)",[booking,tutor,slot,ids.student,JSON.stringify({subject:'Math',tutorName:'Tutor'})])
  const send={type:'booking.message',id:booking,body:'Допоможіть із інтегралом.',clientRequestId:'tutor-msg-0001'}
  await cmd(ids.student,'xelay_tutoring_command',send);await cmd(ids.student,'xelay_tutoring_command',send)
  assert.equal((await list(ids.editor)).items.length,1)
  assert.equal((await list(ids.editor)).items[0].body,send.body)
  assert.equal((await list(ids.stranger)).items.length,0)
  await cmd(ids.editor,'xelay_tutoring_command',{...send,body:'Розберемо на занятті.',clientRequestId:'tutor-msg-0002'})
  assert.equal((await list(ids.student)).items[0].target.entityId,booking)
  assert.equal((await list(ids.editor)).items[0].needsAction,false,'own reply removes stale action badge')
  await assert.rejects(cmd(ids.stranger,'xelay_tutoring_command',{...send,clientRequestId:'tutor-msg-0003'}),/FORBIDDEN/)

  const offer=randomUUID()
  await db.query("insert into business_private.tutor_offers(id,tutor_id,title,subject,description,price_minor,minutes,status)values($1,$2,'Інтеграли','Math','Розбір теми інтегралів для студентів.',40000,60,'published')",[offer,tutor])
  const urgent=await cmd(ids.student,'xelay_tutoring_command',{type:'urgent.create',subject:'Math',topic:'Потрібно розібрати інтегрування',budget:500,minutes:60,startsAt:new Date(Date.now()+12*3600000).toISOString()})
  const urgentList=async user=>(await asUser(user,"select xelay_business_notifications('{\"category\":\"urgent\"}') data")).rows[0].data
  assert.equal((await urgentList(ids.editor)).items.length,1)
  assert.equal((await urgentList(ids.stranger)).items.length,0)
  await cmd(ids.editor,'xelay_tutoring_command',{type:'urgent.reply',requestId:urgent.id,offerId:offer,price:400,message:'Можу провести урок у вибраний час.'})
  assert.equal((await urgentList(ids.student)).items[0].target.entityId,urgent.id)
  assert.equal((await urgentList(ids.editor)).items[0].needsAction,false)

  await db.query("insert into business_private.organizer_profiles(id,owner_id,status,data)values($1,$2,'approved',$3)",[org,ids.company,JSON.stringify({name:'Events'})])
  await db.query("insert into business_private.organizer_events(id,organizer_id,status,data,publication_ends_at)values($1,$2,'published',$3,now()+interval '2 days')",[event,org,JSON.stringify({title:'Зустріч',capacity:10,endsAt:new Date(Date.now()+86400000).toISOString()})])
  await db.query("insert into business_private.event_registrations(id,event_id,organizer_id,student_id,student_name,contact,status,snapshot)values($1,$2,$3,$4,'Student','student@example.test','accepted','{}')",[registration,event,org,ids.student])
  const message={type:'message.send',registrationId:registration,body:'Чи потрібне резюме?',clientRequestId:'event-msg-0001'}
  await cmd(ids.student,'xelay_organizer_command',message);await cmd(ids.student,'xelay_organizer_command',message)
  assert.equal((await list(ids.company)).items.length,1)
  assert.equal((await list(ids.company)).items[0].target.entityId,registration)
  await cmd(ids.company,'xelay_organizer_command',{...message,body:'Можна прийти без резюме.',clientRequestId:'event-msg-0002'})
  assert.equal((await list(ids.student)).items.filter(n=>n.target.module==='organizers').length,1)
  assert.equal((await list(ids.company)).items[0].needsAction,false)
  assert.equal((await list(ids.stranger)).items.length,0)
  assert.equal((await db.query("select count(*)::int n from business_private.notification_events where event_key like 'event_messages:%'")).rows[0].n,2)
})

