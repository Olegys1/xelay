import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { publicationRevisionsFixture } from './teaching-test-publication-revisions-fixture.mjs'

export async function managedSebFixture() {
  const fx = await publicationRevisionsFixture()
  try {
    await fx.db.exec(`create table if not exists auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
      create table if not exists auth.mfa_factors(id uuid primary key default gen_random_uuid(),user_id uuid,status text);`)
    for (const name of ['202611140120_teaching_first_exit_submission.sql', '20261128214811_teaching_attempt_device_and_exam.sql', '20261129132224_teaching_managed_seb_launch.sql']) {
      await fx.db.exec(await readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8'))
    }
    const session = randomUUID()
    await fx.db.query('insert into auth.sessions(id,user_id) values($1,$2)', [session, fx.ids.studentA])
    const claims = { sub: fx.ids.studentA, session_id: session, role: 'authenticated', aal: 'aal1' }
    let queue = Promise.resolve()
    const control = (action, data) => {
      const result = queue.then(async () => {
        await fx.db.exec(`set role service_role; select set_config('request.jwt.claims','{"role":"service_role"}',false)`)
        try { return (await fx.db.query('select public.xelay_teaching_seb_control($1,$2::jsonb) result', [action, JSON.stringify(data)])).rows[0].result }
        finally { await fx.db.exec('reset role; reset "request.jwt.claims"') }
      })
      queue = result.catch(() => {})
      return result
    }
    return { ...fx, session, claims, control }
  } catch (error) { await fx.close(); throw error }
}
