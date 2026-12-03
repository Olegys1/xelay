# Authenticated business runtime

This implementation is prepared and tested locally. No production setting or data is enabled by these migrations. `business_private.settings.enabled` remains the entry gate. The local HTTP server supplies actual separate authenticated session identities; a UI mode never grants database privileges.

## Modules and adapters

- Foundation: `20261202154729_business_tutoring_foundation.sql`.
- Tutor and organizer runtime: `20261202184009_business_tutor_organizer_launch_core.sql`.
- Listing analytics: `20261202185704_business_listing_metrics.sql`.
- Billing and notifications are separate extensions. Runtime invokes the optional billing trigger installer if billing was installed earlier. The normal order is foundation, runtime, billing, recruiting, notifications; listing metrics can be installed any time after foundation.

`createSupabaseTutoringRepository(client)` and `createSupabaseOrganizerRepository(client)` expose `mode: 'server'`, asynchronous `load()` and `execute(command)`. They use the caller's signed-in session, never a browser service role. Components accept `repository` and `actor` props. Without these props the isolated visual fixture remains available. Empty server accounts start at a profile creation form rather than borrowing a sample identity. Loading and polling results cannot overwrite a later completed mutation.

| RPC | Parameters | Result |
| --- | --- | --- |
| `xelay_tutoring_workspace` | none | tutoring domain snapshot |
| `xelay_tutoring_command` | `command` JSON | changed database entity; adapter reloads snapshot |
| `xelay_organizer_workspace` | none | organizer domain snapshot |
| `xelay_organizer_command` | `command` JSON | changed database entity; adapter reloads snapshot |
| `xelay_business_listing_event` | `p_opportunity_id`, `p_type`, `p_request_id` | whether a new unique event was stored |
| `xelay_business_listing_metrics` | `p_company_id`, `p_days` (7, 30, 90) | per-listing counts and totals; no visitor identities |

## Tutor allocation and history

Offers and profile edits have revision checks. Profile approval requires platform administration with AAL2. Published offers require an approved owner profile. Lesson times and durations support exact minutes, 15–240 minutes, rather than fixed presets.

An advertised availability window does not reserve a tutor. A negotiated urgent lesson can use part of a free window. Acceptance snapshots the exact agreed start, duration, price, subject, offer title and commission into a booking. Every allocation serializes the student and tutor, then rechecks active overlapping bookings for both people. A partial urgent reservation blocks an overlapping ordinary booking, and vice versa. Expired or cancelled unpaid bookings release the advertised window. Private urgent slots never become ordinary catalogue slots.

The legacy `xelay_business_command` tutor path dispatches to these same checks. The old private implementation is inaccessible to browser roles. Historical booking conditions are not rewritten when an offer or profile changes. Participant-only messages have stable client retry identifiers. The browser cannot mark a booking paid; `booking.demo-pay` is rejected in the server adapter and command handler.

`onCheckoutBooking(bookingId)` is the integration point for the payment module. Without it, the server UI shows that payment is not connected. Payment completion, refunds and payouts must not be simulated by student or tutor actions. Existing Google Calendar links and `.ics` files are manual exports; account connection, external conflict checking and OAuth synchronization are not implemented here.

## Organizer lifecycle

The server owns profiles, reviews, event drafts, publication state, registrations and messages. Organizers cannot self-approve. Event approval and profile review require AAL2 administration. Owner profile locks precede event locks, including publication, so the billing quota extension can safely serialize publications per organizer.

Applications do not consume a seat until the organizer accepts them. Acceptance locks the event and checks current capacity. Cancellation releases capacity and retains conversation history. A registration keeps a snapshot of its submitted event conditions. Student cards display the original time, place and price and indicate changed event times. Private contact information is limited to the participants and administrators.

## Listing metrics

Enable the optional `listingMetrics` repository capability only in environments with the analytics migration. Without the capability existing production pages do not call the new RPCs.

A card emits an impression after at least half of it is visible for one second. Opening the detail view emits `open`, including entry from a notification. Client failures are non-blocking; retry identifiers are retained. The database independently deduplicates by authenticated student, listing, type and Kyiv calendar day. Organizations, their own staff, administrators, unpublished offers and expired offers do not count. Accepted application counts come only from actual application records, not from browser analytics events.

Counters reject more than 120 new events per minute and 800 per day from one account. The event table and counters have RLS and no direct browser read/write grants. Company owners and editors receive aggregates for their own organization; recruiters and unrelated users cannot request them. User IDs and event trails are never returned in the report. The signals describe browser activity and do not prove human attention or prevent a signed-in user from manually calling the permitted event endpoint.

Reports query at most 90 days of traffic. The service-only `business_private.prune_listing_metrics()` removes older events and rate buckets. A deployment must schedule this routine for inactive users; active users also prune their own old rows on collection. No production cron or external tracking service was installed by this local change.

## Verification

`tests/business-launch-core.test.mjs` exercises authenticated RPCs, permissions, AAL2, conflicting allocation orders, partial windows, expiry, snapshots, private idempotent messages, organizer capacity and preserved history. `tests/business-listing-metrics-server.test.mjs` checks dedupe, rejected spoofed event kinds, actual application counts, ownership, revoked membership, rate bounds, cleanup and decoder failures. Notification integration additionally runs these runtime commands across independent authenticated users.

PGlite tests exercise transactions and both allocation orders on one connection. They do not replace a separate multi-connection PostgreSQL contention/load test before production release.
