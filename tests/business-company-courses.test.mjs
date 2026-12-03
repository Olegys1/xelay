import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'
import { opportunitiesPlusFixture } from './helpers/opportunitiesPlusFixture.mjs'

test('local company course persists, requires complete teaching terms and retains school/owner restrictions', async () => {
 const entries = new Map(), localStorage = { getItem: key => entries.get(key) || null, setItem: (key, value) => entries.set(key, value) }
 const load = teacherModuleLoader({ localStorage, crypto: globalThis.crypto })
 const { createLocalOpportunitiesRepository: repo } = load('src/lib/opportunities/localRepository.ts')
 const { newOrganizationOffer } = load('src/lib/opportunities/organizations.ts')
 const company = repo('company'), school = repo('school'), admin = repo('admin'), student = repo('student', false, false, true)
 const state = await company.load(), organization = state.companies.find(item => item.ownerId === state.actor.id)
 let item = { ...newOrganizationOffer(organization), kind: 'course', title: 'Курс від компанії', summary: 'Навчання на реальних задачах', description: 'Навчання аналітики з практикою та підтримкою викладача.', compensation: 'Безкоштовно', employment: '4 тижні', syllabus: '', instructors: 'Викладач', schedule: 'Пн 18:15–19:45' }
 item = (await company.execute({ type: 'opportunity.save', opportunity: item })).opportunities.find(offer => offer.id === item.id)
 assert.equal((await repo('company').load()).opportunities.find(offer => offer.id === item.id).kind, 'course')
 await assert.rejects(company.execute({ type: 'opportunity.submit', id: item.id }), /програму/)
 await assert.rejects(school.execute({ type: 'opportunity.save', opportunity: item }), /права/)
 item = (await company.execute({ type: 'opportunity.save', opportunity: { ...item, syllabus: 'Excel, діаграми, звіт' } })).opportunities.find(offer => offer.id === item.id)
 item = (await company.execute({ type: 'opportunity.submit', id: item.id })).opportunities.find(offer => offer.id === item.id)
 await admin.execute({ type: 'opportunity.review', id: item.id, expectedRevision: item.revision, status: 'approved', note: '' })
 assert.equal((await student.load()).opportunities.find(offer => offer.id === item.id).kind, 'course')
 const ownSchool = (await school.load()).companies.find(item => item.kind === 'school')
 await assert.rejects(school.execute({ type: 'opportunity.save', opportunity: { ...newOrganizationOffer(ownSchool), kind: 'job', title: 'Неправильний тип', summary: 'Synthetic summary' } }), /типу/)
})

test('PostgreSQL company courses extend only allowed listing kinds, preserving ACL and private course applications', { timeout: 120000 }, async t => {
 const fx = await opportunitiesPlusFixture(); t.after(() => fx.close())
 const { db, command, ids, run } = fx
 const aclBefore = (await db.query("select proacl::text acl from pg_proc where oid='opportunities_private.legacy_command(jsonb)'::regprocedure")).rows[0].acl
 await db.exec(await readFile(new URL('../supabase/migrations/20261202153000_business_company_courses.sql', import.meta.url), 'utf8'))
 assert.equal((await db.query("select proacl::text acl from pg_proc where oid='opportunities_private.legacy_command(jsonb)'::regprocedure")).rows[0].acl, aclBefore)
 async function approve(name) {
   let company = fx.organization(name)
   company = (await command(name, { type: 'company.save', company })).companies.find(item => item.id === company.id)
   company = (await command(name, { type: 'company.submit', id: company.id })).companies.find(item => item.id === company.id)
   await command('admin', { type: 'company.review', id: company.id, expectedRevision: company.revision, status: 'approved', note: '' })
   return company
 }
 const company = await approve('company'), school = await approve('school')
 let course = fx.offer(company.id, 'course')
 course = (await command('company', { type: 'opportunity.save', opportunity: { ...course, syllabus: '' } })).opportunities.find(item => item.id === course.id)
 await assert.rejects(command('company', { type: 'opportunity.submit', id: course.id }), /INVALID_INPUT/)
 await assert.rejects(command('school', { type: 'opportunity.save', opportunity: course }), /FORBIDDEN/)
 await assert.rejects(command('stranger', { type: 'opportunity.save', opportunity: course }), /FORBIDDEN/)
 await assert.rejects(command('school', { type: 'opportunity.save', opportunity: fx.offer(school.id, 'job') }), /INVALID_INPUT/)
 course = (await command('company', { type: 'opportunity.save', opportunity: { ...course, syllabus: 'Практика з Excel' } })).opportunities.find(item => item.id === course.id)
 course = (await command('company', { type: 'opportunity.submit', id: course.id })).opportunities.find(item => item.id === course.id)
 await command('admin', { type: 'opportunity.review', id: course.id, expectedRevision: course.revision, status: 'approved', note: '' })
 const state = await command('student', { type: 'application.submit', opportunityId: course.id, message: 'Хочу навчатися', contact: 'chosen@example.test', consent: true })
 const application = state.applications.find(item => item.opportunityId === course.id)
 assert.equal(application.resumeShared, false)
 assert.equal(application.contact, 'chosen@example.test')
 assert.equal(application.resumeSnapshot.fullName, 'Synthetic Student')
 assert.equal((await run('stranger', 'select public.xelay_opportunities_workspace() data'))[0].data.applications.some(item => item.id === application.id), false)
 assert.equal((await db.query("select count(*)::int n from opportunities_applications where company_id=$1", [ids.stranger])).rows[0].n, 0)
})
