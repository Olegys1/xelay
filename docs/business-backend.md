# Local business and tutoring backend

Migration `20261202154729_business_tutoring_foundation.sql` was created with Supabase CLI 2.81.3. It is **not applied to production** and starts disabled (`business_private.settings.enabled=false`). Existing authentication, subscriptions, grades and schedules are not changed.

## Implemented boundaries

- Every user RPC requires a confirmed, non-banned, non-deleted authenticated account and the feature flag.
- Private tables have RLS enabled and no direct grants for anonymous, authenticated or service users. Public RPCs are security-invoker wrappers; internal functions have an empty search path and explicit checks.
- Tutor ownership is taken from `auth.uid()`. Profile verification requires the existing platform-admin check with enrolled MFA and AAL2. Profile save, submit and moderation use revisions.
- Slot creation locks the tutor row to prevent overlapping availability. Booking locks the slot, uses a transaction advisory lock for the student and a partial unique index for active reservations. Student overlap with other tutors is rejected.
- A booking stores its agreed amount, 15% commission and tutor/subject snapshot. Later profile changes cannot rewrite it. Duration changes are rejected while future slots exist.
- Holds last at most ten minutes and never past the lesson start. Reads expose expired status and actual slot availability. A new request expires stale reservations transactionally. Provider confirmation after expiry is rejected for separate refund handling; it never takes a slot from a new student.
- `xelay_business_confirm_payment` is granted only to `service_role`, checks amount, order binding, reference uniqueness and repeat notification idempotency. It rejects `demo-` references. There is no client command for a real payment.
- Paid cancellation enters a dispute. Admin resolution does **not** claim a refund or payout occurred. Completion requires tutor confirmation after the lesson end, then the student; reviews are only possible once after completion.
- Custom quotes are scoped to an organization owner or a tutor. Only admins prepare/send terms. Sent terms cannot be edited. Owner acceptance checks revision/expiry and freezes terms into an awaiting-payment order; it never activates access.

## RPC contract and adapter

- `xelay_business_workspace()` returns SQL DTO arrays `profiles`, `slots`, `bookings`, `requests`, `packages`, `orders`.
- `xelay_business_command(command jsonb)` handles profile/slot/booking actions and `package.request`, `package.draft`, `package.update`, `package.send`, `package.respond`. Tutor submit/review requires `expectedRevision`. Package respond requires `accepted` boolean. Organization package requests require `companyId` and current ownership of an approved organization.
- `src/lib/business/supabaseRepository.ts` accepts the existing user-authenticated Supabase client, maps SQL DTOs to camelCase and fails closed on unavailable/disabled/malformed responses. It deliberately exposes no payment-confirmation method and no local fallback. Available-slot mapping excludes slots booked by other students without exposing their identities.
- The current local business/tutor screens still use explicitly labelled browser-local demonstration repositories, not this adapter. Simulation cannot establish server access or a real payment.

## Still required before production

1. Wire authenticated pages to the adapter and use server identity/permissions, not preview role selectors. Preserve all slots separately for a tutor's schedule (the current adapter's student-facing slot list includes only available slots).
2. Provider signature verification, durable payment-order creation, reconciliation, refund and payout ledger. The trusted payment RPC must only be called after signature/order verification by the server. No payment webhook is connected by this migration.
3. Production tariff entitlements, renewal and enforcement on existing publication/member/candidate endpoints. Standard-plan checkout is intentionally absent from this foundation. Individual terms currently record agreements; they do not grant features or change booking commission.
4. Organizer registration and same-account workspace switching, verification documents, notification delivery, retention policies, throttling and settlement rules.
5. Pending payments after expiry need reconciliation and refund handling; no automatic refunds/payouts are performed. Cancellations keep history and the provider reference.
6. Run Supabase advisors and the concurrent transaction suite against a full isolated Postgres instance before release.

## Local verification

`node --test tests/business-database.test.mjs tests/business-database-adapter.test.mjs` exercises authorization, AAL2, forged owners/payments, slot/student overlap, immutable quotes, stale revisions, reservation expiry, late payment handling, payment amount/idempotency, completion and review restrictions, and adapter fail-closed behavior.

Local `supabase db advisors --local --type security --level warn` was attempted, but the PostgreSQL endpoint at `127.0.0.1:54322` was unavailable. SQL behavior and privilege checks were instead exercised with the existing PGlite fixture. This does not substitute for full Supabase advisors or a real concurrent transaction test.
