import test from 'node:test'
import assert from 'node:assert/strict'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'

test('local completion applies explicit discovery, preserves private accounts and never publishes draft', async () => {
  const values = new Map(), localStorage = { getItem: key => values.get(key) ?? null, setItem: (key,value) => values.set(key,value), removeItem: key => values.delete(key) }
  const load = teacherModuleLoader({ localStorage, crypto:globalThis.crypto })
  const { createLocalOpportunitiesRepository } = load('src/lib/opportunities/localRepository.ts')
  const { emptyResume } = load('src/lib/opportunities/types.ts')
  const student = createLocalOpportunitiesRepository('student')
  const initial = await student.load()
  let resume = {...emptyResume(initial.actor), fullName:'Synthetic Student',headline:'Аналітика',about:'Навчаюся працювати з даними й хочу розвиватися в аналітиці.',education:'Економіка, другий курс',skills:['Excel'],languages:'Українська',city:'Київ',contact:'student@example.test',avatarUrl:'https://example.test/avatar.png',credentials:[]}
  let state = await student.execute({type:'resume.save',resume})
  resume=state.resume
  assert.equal(state.resumeReview.discoverable,false)
  assert.equal(state.resumeReview.approvedResume,null)
  await assert.rejects(student.execute({type:'resume.submit',expectedVersion:resume.version,discoverable:'true'}),/видимості/)
  state=await student.execute({type:'resume.submit',expectedVersion:resume.version,discoverable:false})
  assert.equal(state.resumeReview.discoverable,false)
  state=await student.execute({type:'resume.submit',expectedVersion:resume.version,discoverable:true})
  assert.equal(state.resumeReview.discoverable,true)
  assert.equal((await createLocalOpportunitiesRepository('student').load()).resumeReview.discoverable,true)
  await student.execute({type:'resume.visibility',visible:false})
  state=await student.execute({type:'resume.submit',expectedVersion:resume.version})
  assert.equal(state.resumeReview.discoverable,false)
  assert.equal(state.resumeReview.status,'approved')
  await assert.rejects(student.execute({type:'resume.submit',expectedVersion:resume.version+1,discoverable:true}),/змінилося/)
  assert.equal((await student.load()).resumeReview.discoverable,false)
})
