-- Forward fix for the legacy role-only helper still deployed in production.
-- Own user_roles SELECT remains available at AAL1 for AdminSecurityGate enrollment.
begin;

create or replace function public.xelay_is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null
    and coalesce(auth.jwt()->>'aal', '') = 'aal2'
    and exists (
      select 1 from public.user_roles r
      where r.user_id = auth.uid() and r.role = 'ADMIN'
        and r.university_id is null and r.academic_unit_id is null
    )
    and exists (
      select 1 from auth.users u
      where u.id = auth.uid() and u.deleted_at is null
        and (u.banned_until is null or u.banned_until <= now())
    )
    and exists (
      select 1 from auth.mfa_factors f
      where f.user_id = auth.uid() and f.status = 'verified'
    );
$$;

-- Preserve the existing production callers; never expose this definer to anon.
revoke all on function public.xelay_is_platform_admin() from public, anon;
grant execute on function public.xelay_is_platform_admin() to authenticated, service_role;

commit;
