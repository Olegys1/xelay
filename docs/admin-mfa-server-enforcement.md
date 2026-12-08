# Server-side administrator MFA

Status: production migration applied on 2026-12-08 after explicit release authorization.
The production read-only verification rejected an AAL1 administrative RPC,
preserved own-role access and accepted the same RPC at AAL2 with a verified factor.
This exercised database authorization using transaction-local claims; it did not
perform a fresh interactive TOTP login. No user records, attempts or grades changed.

The production catalog inspected on 2026-12-08 had a role-only
`public.xelay_is_platform_admin()`. The historical MFA migration is not evidence
that production currently enforces it. Apply the new forward migration
`20261208141752_admin_mfa_server_enforcement.sql` in a separately authorized release;
do not replay or rewrite historical migrations with definition-hash guards.

The helper now requires all of: a global ADMIN role, a signed session's AAL2
claim, an active Auth user and an existing verified factor belonging to that
user. Admin RPCs and RLS policies calling it enforce this even without the UI.
No permission is derived from editable user metadata. The change preserves
the existing authenticated/service-role execute ACL and denies anonymous execute.

## Avoiding lockout

Before release, verify that the deploying administrator can complete TOTP and
that at least one other administrator has a working enrolled factor. The
read-only production check found two active administrators with verified TOTP
on 2026-12-08; that is enrollment evidence, not a real login exercise.

Own role/profile reads remain possible at AAL1. AdminSecurityGate uses these
to offer Auth MFA enrollment/challenge; it does not need an authorized admin
RPC to open enrollment. Do not change its role discovery to call the newly
restricted helper. Loss of the authenticator requires the existing authorized
account recovery process, not a role-only bypass.

After an authorized release, verify a direct admin RPC fails at AAL1 and succeeds
after MFA at AAL2 using a dedicated test admin session. Do not weaken the helper
or disable MFA to recover access. Existing unrelated teaching permissions and
trusted service billing operations retain their own authorization paths.

## Local validation

Run:

```sh
node --test scripts/security/admin-mfa-server.test.mjs scripts/security/admin-mfa.test.mjs scripts/security/auth-session-security.test.mjs scripts/security/security-ci.test.mjs
```

64 tests passed. The new PostgreSQL test recreates the observed legacy helper,
confirms the AAL1 weakness, then applies the exact forward migration. It tests
direct admin reads/writes and role RLS, enrollment reads, AAL2 recovery,
unverified/foreign/deleted factors, inactive accounts, ordinary and scoped roles,
anonymous callers and trusted billing paths. All data is synthetic in PGlite;
the frontend Auth gate tests use mocked Auth responses. This is not a full
hosted Supabase TOTP/browser integration test or a comprehensive security audit.
