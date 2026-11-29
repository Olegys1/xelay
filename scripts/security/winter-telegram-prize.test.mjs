import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const migration = await readFile(new URL('../../supabase/migrations/20261126200041_winter_advent_private_progress.sql', import.meta.url), 'utf8')
const denied = work => assert.rejects(work, error => error.code === '42501')
async function fixture() {
  const db = new PGlite()
  const owner = randomUUID(), other = randomUUID(), ownerSession = randomUUID(), otherSession = randomUUID()
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email_confirmed_at timestamptz, deleted_at timestamptz,
      banned_until timestamptz, is_anonymous boolean default false);
    create table auth.sessions(id uuid primary key, user_id uuid references auth.users on delete cascade, not_after timestamptz);
    create table public.profiles(id uuid primary key references auth.users on delete cascade);
    create table public.synthetic_preserved_entitlements(user_id uuid primary key, value text);
    grant usage on schema public, auth to anon, authenticated, service_role;
  `)
  for (const [user, session] of [[owner, ownerSession], [other, otherSession]]) {
    await db.query("insert into auth.users(id,email_confirmed_at) values($1,'2026-10-01')", [user])
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [session, user])
    await db.query('insert into public.profiles values($1)', [user])
    await db.query("insert into synthetic_preserved_entitlements values($1,'paid-and-gifted-remain-unchanged')", [user])
  }
  await db.exec(migration); await db.exec(await readFile(new URL('../../supabase/migrations/20261129231542_winter_telegram_prize.sql', import.meta.url), 'utf8'))
  // The production clock has no caller parameters. Only this isolated test
  // replaces the privileged helper; there is no live clock override.
  await db.exec(`create or replace function public.xelay_private_winter_clock()
    returns timestamptz language sql volatile set search_path='' as $$
      select current_setting('test.winter.clock')::timestamptz
    $$`)
  const clock = async value => db.query("select set_config('test.winter.clock',$1,false)", [value])
  await clock('2026-12-10T12:00:00Z')
  const as = async (role, sql, args = []) => {
    await db.exec('set role ' + role)
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ role })])
    try { return await db.query(sql, args) }
    finally { await db.exec('reset role; reset "request.jwt.claims"') }
  }
  const call = (day = null, user = owner, session = ownerSession) => as('service_role',
    'select public.xelay_winter_advent($1,$2,$3) data', [user, session, day]).then(result => result.rows[0].data)
  return { db, owner, other, ownerSession, otherSession, as, call, clock, close: () => db.close() }
}


test('one durable prize, cutoff, replay safety and private winner', async t => {
 const f=await fixture(); t.after(()=>f.close());
 await f.db.exec("update winter_telegram_prize set draw_at='2026-12-15T12:00:00Z'");
 assert.equal((await f.call()).telegramPrize,'waiting');
 assert.equal((await f.call(1)).telegramPrize,'entered');
 await f.call(2);
 await f.call(1,f.other,f.otherSession);
 assert.equal((await f.db.query('select winner_id from winter_telegram_prize')).rows[0].winner_id,null);
 await f.clock('2026-12-16T12:00:00Z');
 const a=await f.call(), b=await f.call(null,f.other,f.otherSession);
 assert.deepEqual([a.telegramPrize,b.telegramPrize].sort(),['finished','won']);
 for(let i=0;i<8;i++) assert.equal((await f.call()).telegramPrize,a.telegramPrize);
 const prize=(await f.db.query('select * from winter_telegram_prize')).rows[0];
 assert.equal(prize.participant_count,2);
 assert.equal(JSON.stringify(a).includes(prize.winner_id),false);
 for(const role of ['anon','authenticated','service_role']) {
  await denied(f.as(role,'select * from winter_telegram_prize'));
  await denied(f.as(role,'select xelay_private_winter_advent_base($1,$2,null)',[f.owner,f.ownerSession]));
 }
 assert.equal((await f.db.query('select count(*)::int n from synthetic_preserved_entitlements')).rows[0].n,2);
});
test('late entrant cannot win an empty cutoff, draw waits another day',async t=>{
 const f=await fixture(); t.after(()=>f.close());
 await f.db.exec("update winter_telegram_prize set draw_at='2026-12-09T12:00:00Z'");
 assert.equal((await f.call(1)).telegramPrize,'entered');
 assert.equal((await f.db.query('select winner_id from winter_telegram_prize')).rows[0].winner_id,null);
 await f.clock('2026-12-12T12:00:00Z');
 assert.equal((await f.call()).telegramPrize,'won');
});
