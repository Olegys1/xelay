# Xelay Business: release preparation, 2 December 2026

Status: local release candidate. No push, deployment, production migration, live charge or student publication was performed during this preparation. Existing schedules and grades were not changed.

## Production wiring

`BusinessPage` and `OpportunitiesPage` now use `BusinessRuntime`. Company, school, organizer, tutor and student screens use authenticated server repositories. Local role selectors and simulated payments are not part of this runtime. Changing the authenticated actor remounts the workspace and clears the previous actor's UI state.

Tariff and promotion purchases use `/api/billing/business`. The browser sends the saved order ID and acceptance of `business-2026-12-02` terms, never a trusted price or payment mode. The server reads the order, verifies its owner and eligibility, and signs a one-time WayForPay checkout. This is not an automatically renewing subscription.

The endpoint reuses the existing production billing configuration. Read-only inspection found the required environment-variable names, and the public production billing status reported `mode=live` and `checkoutAvailable=true`. No secret values were copied to local previews or the client bundle. This is configuration evidence, not evidence of a completed business charge.

Provider callbacks must match the merchant, reference, signature, currency and stored amount. A browser return URL cannot activate a purchase. Repeated approvals do not extend the entitlement; stale declines do not revoke a successful payment. Refunds revoke the purchased access. A promotion paid after its publication closes goes to review rather than being displayed.

Unpaid invoices expire after one hour. Reconciliation can retire an expired invoice when the provider reports Expired, or when its authenticated status API reports no transaction after the payment window plus five minutes. The old reference remains recorded. A late approval for that reference requires manual review, with no automatic activation. The owner can create another order after the previous underlying order is marked cancelled.

## Database release order

Apply only the sixteen files exported by `scripts/business-release-migrations.mjs`, in their listed chronological order. The complete sequence has been applied to a fresh isolated PostgreSQL-compatible database in `tests/business-live-checkout.test.mjs`.

Three previously uncommitted migration timestamps were reordered so company courses and listing availability precede the tutoring foundation, and recruiting follows paid entitlements. They were not present in the inspected production migration history.

Do not run an indiscriminate database push from this checkout: `20261202161359_academic_email_admin_exception.sql` is unrelated to this release and the corresponding production change already exists under `20261202161925`.

Deploy sequence:

1. Finish the required release checks against the final commit and record the source/CI proof normally. Do not disable the existing release gate.
2. Apply the curated business migration list before publishing the frontend that depends on its RPCs. The business launch setting starts disabled.
3. Verify function grants/RLS and keep checkout settlement service-only. Existing approved subscriptions and schedules must remain intact.
4. Deploy the reviewed source. Keep the existing live billing merchant configuration; no sandbox merchant must replace it.
5. Enable business launch with an explicit administrative rollout and `promotion_test_mode=false`. Read back both settings. Do not silently activate pending plans or promotions.
6. Verify authenticated role separation and the new endpoint on production. If no live charges are authorized, do not claim the production bank-to-callback success path has been exercised.

Rollback: stop new business purchases/launch before reverting the UI; retain order and callback records. Do not delete financial records or replace real payments with test events. Keep callback reconciliation available for already-opened orders.

## Verification completed locally

Final main-based release checkout: production build, TypeScript validation, secret preflight, and 229 focused business/resume/private-document cases passed on 3 December. The required GitHub checks remain mandatory before merge and deployment.

- Business tariffs, permissions, recruiting, messaging, notifications, publication availability, uploads and promotion logic passed the focused suite: **194/194 cases** across `tests/business*.test.mjs`, resume self-completion and the injected repository tests.
- The live-checkout tests exercise actual server signing/verification plus actual SQL settlement: owner-only orders, trusted prices, forged signatures, wrong mode, repeat callbacks, refunds, expiration and late approval review.
- HTTP boundary tests exercise the actual API handler with a synthetic authenticated database client: missing/invalid login, cross-origin requests, client price/mode tampering, terms, forged callbacks and inert safe return redirects.
- Shared local accounts verified application and conversation visibility, private PDF access, normalized company covers, refreshed resume discovery and promotion visibility. Highlighting reaches a student, is hidden during publication pause and ends when the publication closes.
- At a 390px viewport, the actual WayForPay hosted **Test Merchant** checkout opened with the expected 19 UAH promotion amount. No card information was entered; checkout was cancelled. The corrected local return opens the payment history and leaves the order unpaid.
- Production browser build and TypeScript checking passed. A pre-existing build warning remains in `XelayAssistant.tsx` (newline after `return`), outside this release.
- The stale private-document test dependency was updated without weakening its authorization assertions; all eight cases passed. The CSP hash generator now includes the trusted static SEO renderer output while preserving existing provider domains and unrelated security headers; all ten application-security cases passed.

The broad ad hoc security glob initially produced unrelated failures and TypeScript-runner errors. It is not a green release report. The supported isolated core runner subsequently completed: **347/348 files, 4003/4004 cases**. Its only failure was the stale private-document fixture import noted above. That file passed **8/8** after correction, including in a fresh isolated snapshot. The original report at `.security-ci.local/last-core.json` is retained unchanged rather than being rewritten as a green run.

The ten newly required business test files were also exercised in a fresh isolated snapshot. Nine passed initially; the checkout test initially tried to start the esbuild subprocess, which the security guard correctly blocked. Its loader now uses the existing in-process TypeScript test loader while still executing the real payment functions and SQL. The corrected checkout file passed again with the same offline guard, including in a fresh snapshot. No gate or network protection was disabled. A final-commit CI run remains required by the normal publication workflow.

Public routing was checked read-only: `https://xelay.ink/business` redirects with HTTP 308 to `https://www.xelay.ink/business` (HTTP 200), consistent with the canonical billing origin.

## Explicit remaining boundaries

- Full successful production WayForPay settlement has not been exercised; production code and database changes have not yet been published. Synthetic signed approvals test settlement logic but are not actual provider payments.
- The public test-merchant documentation provides merchant credentials, but the reviewed official page did not supply a confirmed no-charge successful test-card scenario. Therefore no card submission was attempted. A "Test Merchant" badge alone is not a promise that entering a real card cannot debit it. Local UI explicitly forbids entering real cards. Reference: https://wiki.wayforpay.com/en/view/852472.
- Real tutor lesson checkout, payouts and commission collection are separate from tariff/promotion checkout. The local lesson payment simulator remains labelled; the production lesson screen must not claim a real payment.
- Organizer poster images currently use the server-validated image payload workflow; company/school covers and private resume documents use their existing upload/access controls. Do not describe all files as using one identical storage workflow.
- School packages with unapproved prices remain unavailable for purchase. No new prices were silently approved.
- The Google Calendar export opens a prepared calendar entry; it is not a bidirectional account sync.
- Manual review/refund cases require operator handling. No automatic bank refund has been implemented or attempted here.

Local review: `http://127.0.0.1:3233/.business-preview.local/index.html` shows all visual variants; `http://127.0.0.1:3234/` uses persistent shared synthetic accounts and the public test merchant. Neither is production authentication.

## Superseded proposal: collecting and distributing service payments

The requested release now includes service payments in addition to business tariffs and promotion purchases. The existing fifteen-migration candidate does NOT implement these new payments or seller payouts and must not be described as a complete release of the revised scope.

Confirmed commercial terms:

- Tutor lessons: Xelay 15%, tutor 85%. The tutor marks the lesson completed and the student confirms it. Mere attendance or a calendar end time is not student confirmation.
- Organizer tickets: Xelay 5%, organizer 95%. Free tickets have zero platform commission. The user wants organizer payouts before the event, after the ticket payment; refund arrangements must be agreed with WayForPay first.
- All acquiring and payout costs are borne by Xelay inside its commission. Do not deduct them from the seller's 85%/95% or add a new student surcharge.
- A payout from collected lesson money replaces collection of the same commission as a separate tutor debt. Never charge both.
- Disputed orders, requested refunds and unverified recipients cannot receive a new payout. Refunds after an early organizer payout create a recovery obligation; they cannot be hidden as a negative available payout or erased from the history.

Local implementation completed for this revision: `serviceAccounting.ts` calculates commissions in integer minor units, reverses them using cumulative confirmed refunds, exposes seller recovery after early payout and keeps unknown provider costs distinct from zero. Existing tutor settlement estimates now use this exact calculation. Its payout eligibility function is a calculation over server-supplied facts, NOT an authorization endpoint, persistent ledger, payment integration or proof that money was transferred. The focused accounting and existing tutor tests passed 39/39 including fail-closed input validation.

Remaining implementation: persistent service orders and ledger, owner-scoped financial screens, signed purchase/return/refund reconciliation, approved-recipient onboarding, atomic payout reservations, provider reconciliation, cancellation/refund recovery and monitoring. The empty, unapplied tutor debt migration stub was removed after the requested change to payment distribution; the release migration manifest is unchanged.

Provider facts checked in official documentation on 3 December 2026:

- Standard merchant settlement is the next banking day, not weekends or holidays: https://help.wayforpay.com/uk/view/3342386.
- The simple merchant payout-proportion setting supports up to four accounts and does not establish per-order marketplace routing for unlimited tutors/organizers: https://help.wayforpay.com/uk/view/3342894. Do not use one global percentage rule to mix unrelated sellers.
- Account2card describes card payouts, normally immediate with possible bank delay up to a day: https://wiki.wayforpay.com/view/852064. This does not confirm access for Xelay, available funding, recipient eligibility or the commercial fee.
- Account2account describes transfers to Ukrainian business/FOP accounts: https://wiki.wayforpay.com/view/853306.
- Purchase documents authorization holds up to 20 days: https://wiki.wayforpay.com/view/852102. Do not treat a hold as indefinite escrow, collected revenue, an available balance or a paid seller.

Before enabling service money flows, obtain WayForPay confirmation of Xelay's marketplace setup, supported recipients (including tutors without FOP), routing versus funded payout APIs, funds availability, actual fees, delivery times, refunds/chargebacks after an organizer advance and no-charge test credentials. No support message, payout, live charge, push or production schema change was performed for this revision.

## Current decision: direct payments and separate platform commission, 3 December 2026

This section supersedes the service-money/payout proposal above. WayForPay support replied that it cannot provide the requested ready marketplace arrangement. The user chose direct student-to-provider payments and a separate WayForPay invoice for Xelay's commission. The old payout eligibility calculator is not wired into the payment flow and must not be described as an enabled payout service.

- Students pay the tutor/organizer directly using details agreed with that provider. Xelay neither collects their full payment nor transfers seller proceeds.
- A tutor confirms the appointment time; this now creates `confirmed`, not `paid`. The reserved time does not expire as an unpaid platform checkout. After the lesson, tutor requests completion and student confirms it (or an administrator resolves an existing dispute). Only that completed transition creates one 15% commission charge.
- An accepted event registration is not payment. Organizer reports receiving the direct payment and the student confirms. Exactly one 5% charge is then accrued from the registration price snapshot. Free registrations create no fee.
- The provider's private commission screen shows itemized debt, paid commissions, held sums and immutable invoice contents. An owner explicitly opens a single-payment WayForPay checkout. There is no recurring charge or automatic card debit. Minimum invoice is 1 UAH; smaller accrued amounts remain in the ledger.
- Acquiring costs are borne by Xelay on its own commission invoice: at the quoted 2%, a 1,000 UAH lesson yields a 150 UAH invoice, 3 UAH acquiring cost and 147 UAH net platform receipts before other costs. This is arithmetic, not a recorded bank settlement.
- Disputed ticket payments and reported refunds hold the affected fee. Student confirmation of a full direct refund voids an unpaid fee or records paid commission as `credit_due`. These records do not themselves transfer or refund money. Partial refunds, bank refunds and review cases require operator handling; no automatic refund or seller payout endpoint exists.
- Server-only verified WayForPay events settle commission invoices. Wrong owners, amounts, modes, repeated approvals, stale declines, refunds, expired invoices and late approvals are covered. A late or disputed payment is placed in review rather than silently applied to another invoice.

The candidate now has sixteen migrations, ending in `20261203092037_business_direct_commissions.sql`. It is applied only in the isolated local database. No production migration, push or real charge was made for this change.

Verification: actual PostgreSQL-compatible fixture tests and the existing server signature verifier passed the direct commission scenarios. Shared local HTTP accounts verified a 200 UAH ticket generating a 10 UAH fee, student visibility and confirmation, stranger rejection, persistence and a test-merchant checkout form with the commission amount. Browser verified the saved 10 UAH ledger and payment dialog after refresh at 390px in both themes. No card was submitted. A real successful provider payment remains untested under the user's no-real-debit constraint.
