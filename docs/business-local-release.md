# Xelay Business: first local implementation

Historical first-increment notes below. For the current production wiring, payment verification and rollout boundaries, see [business-release-readiness.md](business-release-readiness.md).

This is a working **local increment**, not a claim that the entire business product is ready for production. Nothing in this increment publishes student schedules, changes grades, sends real mail or performs a real payment. The local preview uses synthetic identities and browser storage. Its role selector is a test control, not authentication or authorization for production. The detailed product, permissions, pricing sources and promotion architecture are documented in [business-product-and-promotion.md](business-product-and-promotion.md).

## Agreed product scope

- One platform with student opportunities, organization workspaces and a tutor workspace. Same-account switching remains a future integration task.
- Companies: 800 / 1,450 / 2,350 UAH per package; 1 / 3 / 7 active offers and 1 / 3 / 5 team seats respectively. Candidate search is planned for the second and third packages and only includes discoverable profiles.
- Schools: 550 UAH for a 30-day course placement. Organizers: 550 UAH for up to 30 days, capped by the event end. No percentage of external sales at launch; confirmed-sale attribution is required before adding that charge.
- Tutors: free profile after verification, with a 15% commission on completed lessons. No mandatory paid tutor profile at launch.
- Individual packages for all four categories: request, administrator draft, sent terms, client acceptance or decline, then payment. Accepted terms are frozen and do not themselves activate access.
- New student resume forms show employer discovery enabled by default, with a visible switch before completion. Existing private completed resumes remain private. Discovery remains limited to verified, subscribed employers and excludes contact details and documents from search.
- Calm, readable layouts, warm accents, light and dark themes, responsive views and reduced-motion support. No heavy decorative scene in a work screen.

## Implemented locally

### Existing organization flows reused

The preview mounts the existing opportunities provider and organization workspace instead of recreating applications or messages in a disconnected mockup. It reuses company/school registration previews, organization profile and approval, publication editing and moderation, applications and conversation history, team interface and the existing student opportunities catalogue. `OrganizationWorkspace` now includes the new plans view in local preview mode. Organization overview labels were simplified.

The existing registration implementation still treats organization accounts separately from student accounts; it is not yet the agreed unified identity model. The organizer now has a separate complete local workspace rather than a pricing-only screen.

### Company and school workspace extension

- Dedicated master-detail messaging: search by student, publication or message text; active, completed and needs-reply filters; actual timestamps; mobile back-to-list navigation.
- Selected conversations retain their publication, application stage, supplied contacts and consented resume snapshot. Sending and changing stages use the existing local opportunities repository. Closed/withdrawn conversations preserve history and cannot receive new messages.
- Composer drafts are scoped per conversation in local preview session storage. Failed sends retain the draft. No unread/read receipts are invented; needs-reply comes from the latest real sender.
- Analytics for 7, 30, 90 days or all time: applications, unique applicants, current status distribution, per-offer results, awaiting replies and median first response. CSV export neutralizes spreadsheet formulas. Current statuses are not represented as a historical conversion funnel, and completed applications are not claimed as hires or sales.
- Additive synthetic company/school examples provide timestamped conversation cases without replacing user-created records. They run only through the preview initializer.
- The overview has a future video guide slot and readable written steps, not an autoplay decorative animation. No completed explainer video is claimed.

### Organizer workspace

- Overview, events, participants, messages, statistics, promotion, profile and plans navigation.
- Organizer profile review, draft event editing, owner-supplied poster, submission for review and explicit publication after approval.
- Event and registration deadlines, publication expiry, capacity checks and separate requested/accepted/cancelled registrations. Requests do not reserve seats until accepted.
- Student registration and withdrawal, organizer confirmation, preserved per-registration messages and statistics derived from saved applications/messages.
- These screens use a local organizer repository. They are not yet bound to authenticated production organization/payment APIs.

### Plans and individual offers

- Standard plan catalogue and explicitly labelled pending plan selections.
- Idempotent repeated selection of the same standard plan.
- Individual request text persists on the device while it is being composed.
- Requests are scoped to the selected organization or local tutor identity.
- Administrator draft editor includes amount, duration, publication and seat limits, candidate search, commission, expiry and detailed terms.
- Identical repeated draft-save returns the existing draft; changing an existing draft requires its revision.
- Sent terms cannot be rewritten. Acceptance checks revision and expiry and stores a separate immutable snapshot.
- Accepted offers create only `awaiting_payment` orders. There is no client-side paid status or subscription activation.
- No checkout, charge, refund or payout is performed by this screen.

### Tutors

- Student search by subject/topic/name, today or scheduled availability and budget.
- Tutor profile editing, moderation submission and administrator review.
- Availability slots, student booking request, tutor confirmation and reservation expiry.
- Explicitly labelled demonstration payment for exercising the local lesson flow. It cannot establish a real payment or server entitlement.
- Overlap protection, saved price/commission snapshot and preserved booking history.
- Completion confirmation, cancellation/dispute handling, reviews after a completed lesson and a local earnings summary.
- Dedicated overview, offers, availability, bookings, messages, analytics, promotion, profile and plans sections.
- Multiple lesson offers with topic, duration and price; published offers and available slots drive the student catalogue. Existing bookings retain their original terms.
- Urgent/planned/no-priority preference affects ordering within the matching student search; the student's urgent/planned filter selects slots within or after 24 hours. The preference does not forbid the tutor's other available times and is not paid catalogue priority. Slots are tied to an offer (older slots retain a compatibility mapping), and changing a published offer does not rewrite existing bookings.
- Booking-specific messages and richer analytics distinguish completed lesson amounts, commission and expected earnings from actual bank payouts.

### Promotion extension

- Local campaigns for a concrete publication: bump, category TOP and opportunities showcase, with draft, quote/payment waiting, scheduled, active, paused, expired, cancelled and blocked states.
- The available plan-source estimates are clearly labelled: tutor TOP 69 UAH/week and a provisional seven-day showcase at 17.50 UAH/day. Other promotion prices require a quote; none is silently invented or approved for sale.
- Explicit demonstration activation cannot establish a provider payment. Campaign changes check ownership/revision, creation requests are idempotent and overlapping duplicate products are rejected.
- TOP cards rotate in category catalogues; bump ranking changes the position of eligible filtered offers. The shared student overview showcase includes companies, schools, organizers and tutors and opens the chosen offer/event/lesson. An eligible category, open publication, verified profile and availability are required. Student filters must remain authoritative.
- Actual local promotion impressions and opens are recorded with per-visitor/day deduplication. The visibility trigger requires half the card for one second; an explicit open also records its impression. Own-actor events are excluded. These are demonstration interactions, not live traffic or sales.
- The local preview toolbar has an explicit advertising switch. It persists through the local admin command without changing other settings; shared student views apply the same advertising/Premium eligibility and visitor ID to company, tutor and organizer placements.
- Promotion pricing, live payment, server delivery and authorization, organization-member exclusion, attribution, reconciliation and refunds are still production tasks. See the product document for the exact current placement/ranking coverage.

### Resume completion

The prepared self-completion migration removes the obligatory administrative review step without claiming that documents were verified. The new completion command accepts an explicit boolean `discoverable` in the same transaction. Omission preserves the previous setting, defaulting to false, so older clients and existing private profiles do not become public automatically. Draft saves alone do not open a profile. Turning discovery off preserves previously submitted applications and their resume snapshots.

### Server foundation

An isolated Supabase/Postgres migration and a fail-closed repository adapter were added and tested locally. The foundation starts disabled, enforces actor ownership and administrative AAL2, locks booking resources and keeps trusted payment confirmation separate from client commands. See `docs/business-backend.md` for the exact RPC contract and security boundaries.

The current screens still use their explicit local repositories. The server adapter is **not yet wired into those screens**. No migration has been applied to the working database.

## Open the preview

Run from this worktree in PowerShell:

```powershell
$env:PORT = '3233'
node scripts/preview-business.mjs
```

Equivalent command in a shell supporting inline environment variables:

```sh
PORT=3233 node scripts/preview-business.mjs
```

Base: `http://127.0.0.1:3233/.business-preview.local/index.html`

| Preview | Query |
|---|---|
| Company | `?role=company` |
| School | `?role=school` |
| Organizer workspace | `?role=organizer` |
| Student catalogue and tutor search | `?role=student` |
| Tutor | `?role=tutor` |
| Administrator | `?role=admin` |
| New company registration | `?role=new-company` |
| New school registration | `?role=new-school` |
| Dark theme | append `&theme=dark` |

Use the preview toolbar to change roles, switch theme or open the phone-width view. Keep the same origin/port when checking cross-role flows, because local data belongs to that origin. There are no real passwords in this preview.

### Suggested manual paths

1. Company → plans → individual conditions → send a request. Switch to Administrator → Individual packages → save a draft → send it. Return to the same company → plans → inspect and accept terms. Refresh: terms and awaiting-payment order should remain; no active subscription should appear.
2. Student → Tutors → choose a slot → send a request. Tutor → confirm it. Student → open the explicitly labelled demonstration payment. Refresh and inspect the booking from both roles. Cancellation of a paid booking must preserve its history and enter the review flow rather than pretending money was returned.
3. Tutor → profile and availability → edit and submit. Administrator → Tutors → review the latest revision. Only approved profiles should appear to students.
4. For new resume completion, use a fresh/incomplete student fixture. Inspect the discovery switch before completing the form, disable it, complete and refresh. Existing completed private fixtures should remain private. The default student role in this preview is an already completed fixture for exploring the catalogue, not a brand-new resume.
5. Company or School → Messages → search a student or offer → open a thread → send → refresh. Compare the stage and history in Applications. Analytics → select a period → inspect per-offer counts and export CSV.
6. Organizer → profile/event draft → submit → Administrator → review → Organizer → publish. Student → Events → register. Organizer → accept and reply. Reload both roles and check the saved registration, message and capacity.
7. Tutor → create a lesson offer → publish → add time → choose urgent or planned priority. Student → inspect compatible available times. Complete the existing demonstration booking path and inspect its conversation and analytics.
8. Preview toolbar → explicitly enable «Реклама у демо» (fixtures intentionally default it off). The switch uses the local administrator repository and preserves other settings; it changes no live setting. Any business role → Promotion → choose an eligible publication → save → submit → explicitly activate demonstration. Student → the corresponding category or shared showcase → view/open the labelled card. Return to the owner → inspect counters → pause → verify removal. Real payment must remain absent. An active campaign alone does not override the global advertising switch or Premium exclusion.

These are manual review instructions, not a claim of completed browser verification.

### Browser checks completed on 2 December 2026 for the first increment

- Company custom-package request → administrator terms → company acceptance. After a reload the accepted version and awaiting-payment order remained. No entitlement or real payment was created.
- Student tutoring request → tutor confirmation → explicitly labelled demonstration payment. The same lesson, time and amount remained after a reload.
- Company overview, navigation and plans were inspected at a 390 px viewport in light and dark themes. The tutor booking view was also inspected in dark theme. This is viewport emulation, not a physical-phone test.
- The local preview is open at port 3233. Future-dated lesson completion was covered by automated clock-controlled checks rather than waiting for the lesson in the browser.

The checks above predate the expanded messenger, organizer, tutor and promotion screens. They are not evidence that every newly added flow has already passed browser verification; record that extension's results separately after its review.

## Required before a production release

1. Unified same-account identity/workspace switching and external-user registration boundaries. Keep KNU requirements for the student academic space without applying them blindly to outside organizations or tutors.
2. Bind the new organizer workspace to the same authenticated organization model and appropriate verification documents. The local workflow is now present; its production adapter is not.
3. Wire screens to authenticated server adapters and remove all preview identities/actions from production entry points. Client role selectors and browser storage never authorize access.
4. Real provider checkout, verified callbacks, reconciliation, refund ledger, payout flow, receipts and agreed cancellation/settlement rules. A provider reference alone is not proof of payment.
5. Subscription/placement activation, expiry and renewal. Enforce publication, seat and candidate-search quotas on the existing server commands, not just on tariff cards or helper functions.
6. Apply accepted individual entitlements and any negotiated tutor commission through the trusted billing flow; the current accepted quote is only an agreement record.
7. Email/notification delivery, booking reminders, abuse limits and payment/booking observability.
8. Full PostgreSQL concurrency and Supabase advisor checks on an isolated stack. PGlite behavior tests do not replace these.
9. End-to-end authenticated browser verification with isolated service accounts before deployment, preserving existing production subscriptions, applications and educational data.
10. Finish and connect the promotion contract described in `business-product-and-promotion.md`: approved prices, server-owned payment states, ranking coverage, uniform catalogue eligibility, statistics delivery tokens and refund/reconciliation audit. Local browser storage and demonstration activation cannot ship as the real commerce backend.

## Automated checks recorded for this increment

- `tests/business-plans.test.mjs`: agreed prices and limits, event expiry, exact minor-unit commission, owner isolation, stale/expired quotes, immutable acceptance, idempotent selection/draft creation and pending-only orders.
- `tests/business-resume-discovery.test.mjs`: explicit discovery choice, private defaults for old clients, stale version rejection and persistence.
- `tests/opportunities-self-completion.test.mjs`: PostgreSQL/PGlite completion, explicit boolean validation, employer access boundary and preservation of existing application snapshots after hiding.
- `tests/business-tutoring.test.mjs`, `tests/business-database.test.mjs`, `tests/business-database-adapter.test.mjs`: tutor lifecycle, server boundaries and adapter behavior; see their latest test output for execution status.
- TypeScript `--noEmit` passed during implementation.
- Final TypeScript check and `scripts/build-app.mjs` both exited successfully. The build reported an existing automatic-semicolon warning in `assistant-v2/XelayAssistant.tsx`, outside this increment; that file was not changed.
- The combined business, resume-completion and existing local organization workflow suite passed: 48 tests, zero failures.
- The repository CSS parser checked `BusinessPlans.css`, `BusinessWorkspace.css` and `TutorsWorkspace.css` with zero syntax/property diagnostics.

### Workspace extension checks

- `tests/business-organization-analytics.test.mjs`: period and company isolation, invalid timestamps, genuine awaiting-reply/response intervals, missing-publication history and safe CSV output.
- `tests/business-preview-examples.test.mjs`: additive/idempotent examples and preservation of existing or invalid stored data.
- These two suites plus `tests/opportunities-local-workflow.test.mjs` passed together: 20 tests, zero failures.
- `OrganizationInbox.css` and `OrganizationAnalytics.css` passed the repository CSS parser. The earlier successful whole-app build above belongs to the first increment; consult the newest full verification output before claiming the extension has passed its final build.

No production database mutation, live payment, push or deployment is part of this local increment.

### Workspace extension verified on 2 December 2026

- Combined business suites plus existing local organization and resume workflows: 87 tests passed, zero failures. Includes PGlite permission and payment-boundary checks, organizer capacity, tutoring reservations, quote revisions, promotion eligibility/rotation/expiry and real-event statistics.
- Whole-app TypeScript check passed. Whole-app build passed with the same pre-existing assistant semicolon warning; all business styles passed the repository CSS parser. Diff whitespace check passed.
- Browser: company message sent to the synthetic Sofia thread, then recovered after reload; unanswered-conversation count decreased. School analytics rendered actual seeded counts and response time.
- Browser: tutor urgent-lesson priority changed and remained selected after reload. Tutor dark mobile overview and organizer light mobile overview/menu were visually inspected at 390 px in the embedded preview. This is viewport emulation, not a physical device.
- Browser: company TOP campaign created, submitted for quotation and explicitly activated as demo. With the global local advertisement switch enabled, its card appeared in the internship category and opened the correct detail. Owner counters showed one qualifying view and one opening. Pausing changed its state without erasing events.
- Browser: tutor showcase campaign created and explicitly activated, appeared in the shared student showcase and opened the correct mathematics booking form. No actual payment or booking was submitted in this showcase check.
- Browser: promotion explanations were reviewed in the dark 390 px company workspace. The full organizer publication/registration and all promotion permutations remain covered by automated local checks, not claimed as a complete authenticated live end-to-end run.
- Local server retained on port 3233. No push, deployment or production business database change.
- Browser final filter check: selecting Courses hides the unrelated tutor showcase; zero ad regions remained for that category. The company promotion guide is left open for review.

### CRM and package increment verified on 2 December 2026

- Combined business suites and existing opportunity/local organization/self-completion workflows: 119 tests passed, zero failures. This includes company courses, impression measurement, recommendation ordering, package schedules and overlap protection, urgent requests, calendar exports, messenger drafts and authorization boundaries.
- Whole-app build passed. The existing assistant semicolon warning remains outside this change.
- Browser: a weekly tutor promotion was saved, explicitly activated as a demonstration and recovered after reload. Individual promotion requests open with the selected listing and use a separate purpose from workspace subscriptions. No real payment was made.
- Browser: a student requested mathematics from 20:10 to 20:40 with a 450 UAH budget; the tutor offered 300 UAH and the student accepted. The time, duration, amount and awaiting-payment booking survived reload. This exposed and led to a fix for partially overlapping free availability: free time is not a reservation, while a live booking hold blocks overlapping ordinary and urgent bookings.
- Browser: Google Calendar and ICS actions are visible for a confirmed lesson. They prepare a calendar entry; automatic synchronization and OAuth are not connected, and no external calendar was changed during verification.
- Browser: company course fields and public-profile preview were inspected. An actual synthetic student's listing visit produced one qualifying card impression and one opening in company analytics. Own-company visits are excluded.
- Browser: urgent tutor requests in dark theme, company promotion in dark theme and organizer navigation in light theme were inspected at 390 px. This is viewport emulation, not a physical-phone test.
- New statistics, urgent request handling and the expanded CRM still use browser-local repositories in this preview. Cross-device storage, verified payment callbacks, real message delivery and authenticated production adapters remain release requirements above.
- Preview stays at port 3233. No push, deployment, production business database update, real payment or student publication was performed for this increment.

### Publication pause and notifications verified on 2 December 2026

- Company and school publications now have separate publisher pause, resume and final close actions in the local workspace. Existing applications and conversations remain. Resume is restricted to an unchanged, owner-paused, approved publication with an eligible organization and valid deadline. The SQL migration is prepared and tested locally, not applied to production; live UI actions remain gated until a release.
- Local shared notifications cover applications, incoming conversations, moderation, tutor bookings and urgent replies, organizer registrations, promotion expiry/blocking and package records. They are scoped to the recipient and role. The panel has unread/action/message filters, optional category preferences and per-browser read marks; it does not send email, SMS or push. Production delivery and cross-device state remain required work in `business-notifications.md`.
- Combined focused suites passed: 80 tests, zero failures. Includes local and PGlite publication lifecycle, notification owner isolation, read watermarks, category preferences, existing company/school workflows, organizer registrations, tutoring and custom packages.
- Whole-app TypeScript check passed. Whole-app build passed with the existing unrelated assistant semicolon warning. Diff whitespace check passed.
- Browser: paused the synthetic internship, reloaded, resumed it and confirmed all three previous applications remained. Returned the fixture to its active state.
- Browser: a notification opened Sofia's exact company conversation; the unread count decreased from 9 to 8 and remained 8 after reload. The message stayed marked as read. Opening the panel alone did not mark everything read.
- Browser: student booking notification switched from Opportunities to Tutors and selected the confirmed mathematics booking. Notification panel was inspected in the embedded 390 px dark preview; this is viewport emulation, not a physical phone.
- Preview remains available on port 3233 with company publications open. No push, deployment, live database update, real payment or external message occurred.
