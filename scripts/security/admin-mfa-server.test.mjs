// Real PostgreSQL authorization tests, synthetic local accounts; no remote connection.
import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createFixture } from './fixture.mjs'

const migration = new URL('../../supabase/migrations/20261208141752_admin_mfa_server_enforcement.sql', import.meta.url)
const legacy = new URL('../../supabase/migrations/202609280001_universities_news_admin.sql', import.meta.url)
const first = result => result.rows[0]
const denied = promise => assert.rejects(promise, error => error.code === '42501' || (error.code === 'P0001' && error.message === 'Platform administrator permission required'))

test('forward MFA fix closes direct admin RPC and RLS access without locking out enrollment', async t => {
  const fixture = await createFixture({ through: '202610030016' })
  const { db, asUser } = fixture
  const ids = Object.fromEntries(['admin', 'unenrolled', 'student', 'target', 'scoped'].map(key => [key, randomUUID()]))
  const admin = (sql, params = [], aal = 'aal2') => asUser(ids.admin, sql, params, { aal })
  try {
    for (const id of Object.values(ids)) await fixture.seedUser(id)
    await db.query("insert into user_roles(user_id,role) values($1,'ADMIN'),($2,'ADMIN')", [ids.admin, ids.unenrolled])
    const factor = first(await db.query("insert into auth.mfa_factors(user_id,status) values($1,'verified') returning id", [ids.admin])).id
    await db.query("insert into auth.mfa_factors(user_id,status) values($1,'unverified'),($2,'verified')", [ids.unenrolled, ids.student])
    // Reproduce the observed live helper, not the already-hardened historical fixture.
    const legacySql = await readFile(legacy, 'utf8')
    const definition = legacySql.match(/create or replace function public\.xelay_is_platform_admin\(\)[\s\S]*?\$\$;/i)?.[0]
    assert.ok(definition)
    await db.exec(definition)
    assert.equal(first(await admin('select xelay_is_platform_admin() as allowed', [], 'aal1')).allowed, true)
    await db.exec(await readFile(migration, 'utf8'))

    await t.test('AAL1 cannot invoke admin reads or writes, even bypassing the UI', async () => {
      assert.equal(first(await admin('select xelay_is_platform_admin() as allowed', [], 'aal1')).allowed, false)
      await denied(admin('select xelay_admin_stats()', [], 'aal1'))
      await denied(admin('select xelay_admin_grant_participant($1,1,$2)', [ids.target, 'Synthetic test grant'], 'aal1'))
      assert.equal(first(await db.query('select count(*)::int as n from participant_entitlements where user_id=$1', [ids.target])).n, 0)
      assert.equal(first(await admin('select count(*)::int as n from user_roles where user_id=$1', [ids.unenrolled], 'aal1')).n, 0)
    })

    await t.test('own role and profile remain readable before MFA; verified AAL2 restores admin access', async () => {
      assert.equal(first(await admin('select count(*)::int as n from user_roles where user_id=$1', [ids.admin], 'aal1')).n, 1)
      assert.equal(first(await admin('select count(*)::int as n from profiles where id=$1', [ids.admin], 'aal1')).n, 1)
      assert.equal(first(await asUser(ids.unenrolled, 'select count(*)::int as n from user_roles where user_id=$1', [ids.unenrolled])).n, 1)
      assert.equal(first(await admin('select xelay_is_platform_admin() as allowed')).allowed, true)
      await admin('select xelay_admin_stats()')
      await admin('select xelay_admin_grant_participant($1,1,$2)', [ids.target, 'Synthetic test grant'])
      assert.equal(first(await db.query('select count(*)::int as n from participant_entitlements where user_id=$1', [ids.target])).n, 1)
      assert.equal(first(await admin('select count(*)::int as n from user_roles where user_id=$1', [ids.unenrolled])).n, 1)
    })

    await t.test('unverified/foreign factors, ordinary users and anonymous calls do not confer privilege', async () => {
      for (const id of [ids.unenrolled, ids.student]) {
        assert.equal(first(await asUser(id, 'select xelay_is_platform_admin() as allowed', [], { aal: 'aal2' })).allowed, false)
        await denied(asUser(id, 'select xelay_admin_stats()', [], { aal: 'aal2' }))
      }
      await denied(asUser(null, 'select xelay_is_platform_admin()', [], { role: 'anon' }))
      await db.query('update auth.users set raw_user_meta_data=$2::jsonb where id=$1', [ids.student, JSON.stringify({ role: 'ADMIN', aal: 'aal2' })])
      assert.equal(first(await asUser(ids.student, 'select xelay_is_platform_admin() as allowed', [], { aal: 'aal2' })).allowed, false)
    })

    await t.test('a still-AAL2 token loses privilege when its last verified factor is removed', async () => {
      await db.query("update auth.mfa_factors set status='unverified' where id=$1", [factor])
      await denied(admin('select xelay_admin_stats()'))
      await db.query('delete from auth.mfa_factors where id=$1', [factor])
      await denied(admin('select xelay_admin_stats()'))
      await db.query("insert into auth.mfa_factors(id,user_id,status) values($1,$2,'verified')", [factor, ids.admin])
      await admin('select xelay_admin_stats()')
    })

    await t.test('disabled accounts and scoped administrators do not become platform administrators', async () => {
      await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1", [ids.admin])
      await denied(admin('select xelay_admin_stats()'))
      await db.query('update auth.users set banned_until=null,deleted_at=now() where id=$1', [ids.admin])
      await denied(admin('select xelay_admin_stats()'))
      await db.query('update auth.users set deleted_at=null where id=$1', [ids.admin])
      await admin('select xelay_admin_stats()')
      const university = randomUUID()
      await db.query("insert into universities(id,name,slug) values($1,'MFA fixture university',$2)", [university, university])
      await assert.rejects(db.query("insert into user_roles(user_id,role,university_id) values($1,'ADMIN',$2)", [ids.scoped, university]), error => error.code === '23514')
      const unit = randomUUID()
      await db.query("insert into academic_units(id,university_id,name,slug,unit_type) values($1,$2,'MFA fixture faculty',$3,'faculty')", [unit, university, unit])
      await db.query("insert into user_roles(user_id,role,university_id,academic_unit_id) values($1,'FACULTY_EDITOR',$2,$3)", [ids.scoped, university, unit])
      await db.query("insert into auth.mfa_factors(user_id,status) values($1,'verified')", [ids.scoped])
      await denied(asUser(ids.scoped, 'select xelay_admin_stats()', [], { aal: 'aal2' }))
    })

    await t.test('ordinary billing and trusted service paths retain their separate permissions', async () => {
      await asUser(ids.student, 'select xelay_billing_status()')
      assert.equal(first(await asUser(null, 'select xelay_is_platform_admin() as allowed', [], { role: 'service_role' })).allowed, false)
      await asUser(null, "select xelay_create_billing_order($1,'participant','test',$2)", [ids.student, `mfa-${randomUUID()}`], { role: 'service_role' })
    })
  } finally {
    await fixture.close()
  }
})
