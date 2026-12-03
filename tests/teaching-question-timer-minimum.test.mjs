import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { publicationRevisionsFixture } from '../scripts/security/teaching-test-publication-revisions-fixture.mjs'
import { validateEasyImportedQuestion } from '../src/lib/teachingQuestionImportText.ts'

test('30 second minimum applies to authored questions without rewriting old attempts', async t => {
  const fx = await publicationRevisionsFixture(); t.after(() => fx.close())
  const { db, ids, groups } = fx
  const questions = seconds => fx.definition().questions.map(question => ({ ...question, time_limit_seconds: seconds }))
  const legacy = await fx.createTest({ variants: [], questions: questions(10) })
  const before = await fx.testMutate(ids.studentA, 'start', { id: legacy.definition.id, group_id: groups[0] })
  const snapshot = (await db.query('select * from public.teaching_test_attempts order by id')).rows
  await db.exec(await readFile(new URL('../supabase/migrations/20261203160308_question_timer_minimum_30_seconds.sql', import.meta.url), 'utf8'))
  assert.deepEqual((await db.query('select * from public.teaching_test_attempts order by id')).rows, snapshot)
  const after = await fx.testDetail(ids.studentA, legacy.definition.id)
  assert.equal(after.attempt.expires_at, before.attempt.expires_at)
  assert.equal(after.attempt.current_question.time_limit_seconds, 10)
  for (const seconds of [0, 1, 29, 29.9, 30.5, 86401]) {
    await assert.rejects(fx.createTest({ variants: [], questions: questions(seconds) }), /TEST_INVALID_INPUT/)
    assert.ok(validateEasyImportedQuestion(questions(seconds)[0]))
  }
  for (const seconds of [30, 31, 60, 86400, null]) {
    const saved = await fx.createTest({ variants: [], questions: questions(seconds) })
    const detail = await fx.testDetail(ids.owner, saved.definition.id)
    assert.equal(detail.test.questions[0].time_limit_seconds, seconds)
    assert.equal(validateEasyImportedQuestion(questions(seconds)[0]), null)
  }
})
