import test from 'node:test'
import assert from 'node:assert/strict'
import { UncertainPhoneFilter, HeadTurnFilter, headPose, nextPhoneView } from '../../src/lib/teachingIntegrityVision.ts'
import { evidenceOutbox } from '../../src/lib/teachingIntegrityEvidence.ts'

test('a weak sighting is immediate and labelled separately, with bounded repetition and relaxed accommodations', () => {
  const filter = new UncertainPhoneFilter()
  assert.equal(filter.observe(0.25, 0), true)
  assert.equal(filter.observe(0.3, 200), false)
  assert.equal(filter.observe(0.3, 30000), true)
  for (const score of [0, 0.24, 0.8, NaN, Infinity]) assert.equal(new UncertainPhoneFilter().observe(score, 0), false)
  assert.equal(new UncertainPhoneFilter().observe(0.3, 0, true), false)
  assert.equal(new UncertainPhoneFilter().observe(0.45, 0, true), true)
})

test('fresh crop scheduling cannot starve full scene scans and needs no spare inference-time budget', () => {
  for (const recent of [false, true]) {
    let previous = false, count = 0
    for (let i = 0; i < 30; i++) {
      const detail = nextPhoneView(i, recent, previous)
      assert.ok(!(detail && previous)); count += Number(detail); previous = detail
    }
    assert.ok(count >= 10 && count <= 15)
  }
})

test('head orientation uses valid geometry and never substitutes lost frames for a sustained turn', () => {
  const pose = headPose({ rows: 4, columns: 4, data: [0.7,0,-0.7,0,0,1,0,0,0.7,0,0.7,0,0,0,0,1] })
  assert.deepEqual(pose, { yaw: 45, pitch: -0, turned: true })
  assert.equal(headPose(undefined), null)
  assert.equal(headPose({ rows: 4, columns: 4, data: Array(16).fill(0) }), null)
  const f = new HeadTurnFilter()
  for (const time of [0,500,1000,1500,2000]) assert.equal(f.observe(pose,time), false)
  assert.equal(f.observe(pose,2500), true)
  assert.equal(f.observe(pose,3000), false)
  const gaps = new HeadTurnFilter()
  assert.equal(gaps.observe(pose,0), false)
  assert.equal(gaps.observe(pose,4000), false)
  assert.equal(gaps.observe(null,4500), false)
  assert.equal(gaps.observe(pose,5000), false)
  assert.equal(gaps.observe(pose,5500,true), false)
})

test('uncertain captures cannot consume the slots reserved for stronger phone observations, including concurrent arrivals', async () => {
  const records = new Map(), store = { async all() { return [...records.values()] }, async put(v) { records.set(v.key,v) }, async remove(k) { records.delete(k) } }
  const q = evidenceOutbox(store,'owner','attempt','test',new Date(Date.now()+100000).toISOString())
  const accepted = await Promise.all(Array.from({length:16},(_,i)=>q.add('weak'+i,'anBlZw==',i%2 ? 'phone_uncertain' : 'head_turned')))
  assert.equal(accepted.filter(Boolean).length,12)
  for (let i=0;i<12;i++) assert.equal(await q.add('strong'+i,'anBlZw=='),true)
  assert.equal(await q.add('extra','anBlZw=='),false)
  assert.equal(records.size,24)
})

test('a server cooldown refusal after reload cannot block a later eligible photo', async () => {
  const records = new Map(), store = { async all() { return [...records.values()] }, async put(v) { records.set(v.key,v) }, async remove(k) { records.delete(k) } }
  const q = evidenceOutbox(store,'owner','attempt','test',new Date(Date.now()+100000).toISOString())
  await q.add('too-soon','anBlZw==','phone_uncertain'); await q.add('later','anBlZw==')
  let discarded=0; const received=[]
  await q.flush(async item => { if(item.event==='too-soon') throw Error('TEST_INTEGRITY_LIMIT'); received.push(item.event) },()=>discarded++)
  assert.deepEqual(received,['later']); assert.equal(discarded,1)
  assert.ok([...records.values()].every(item=>!item.jpeg))
  await q.flush(async()=>assert.fail('must not retry permanent refusals'))
})
