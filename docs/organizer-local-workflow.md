# Organizer workspace: local implementation

The organizer role now has its own working workspace, rather than a pricing screen. It is still an explicitly local demonstration. It does not authenticate an external organizer, charge for a listing, sell a ticket, deliver an email, or publish to the production student catalogue.

## Entry points

`OrganizerWorkspace` accepts `mode="organizer"`, `mode="student"`, or `mode="admin"`, and an optional `promotionContent` node or render callback receiving the selected event ID. All modes share the same versioned local repository. The preview actor selector is test machinery, not a production access control.

Organizer navigation: overview, events, participants, messages, statistics, promotion, profile, tariff and payments. The overview includes the shared video-guide placeholder. The organizer supplies its own poster; no poster is generated or silently substituted.

## State transitions

- Organizer profile: draft → pending → approved or rejected. A saved edit returns the profile to draft. Existing records are retained, but new public registrations require an approved organizer.
- Event: draft → pending → approved → published. An owner submits, the administrator reviews, and the owner explicitly publishes. Rejected events can be edited and resubmitted. Editing a published event returns it to draft and retains its registrations and conversations. Closing stops new applications while preserving history.
- A publication lasts at most 30 days and never beyond the event end. Registration closes at its earlier configured deadline. Times are entered and displayed in `Europe/Kyiv`, with daylight-saving-gap validation.
- Registration: requested → accepted or cancelled. Only an organizer can accept. A request does not reserve a seat; acceptance checks current accepted count against capacity. A student cannot submit a second active request. Cancellation preserves messages and frees an accepted seat. Capacity cannot be lowered below the accepted count.
- Conversation: only that registration's student and the organizer can send messages. Cancelled registrations remain readable and do not accept new messages. The last actual sender determines “needs reply”; the UI does not claim per-message read receipts.

## Data and scope

The model stores profiles, event revisions, registrations, message history and an audit list under `xelay-business-organizers-preview-v1`. Mutations run through the model commands and a per-origin browser lock where supported. Other tabs reload on storage events. Student snapshots contain only their own registrations and public eligible events; organizer snapshots contain only that organizer's records. Production must enforce these same checks on the server: browser storage and synthetic roles are not security boundaries.

Posters accept PNG, JPEG or WebP up to 1.5 MB. The UI checks file signature and image decoding; the local model rejects other data-URL types and oversized data. Production needs private upload, server validation and a media pipeline instead of storing a data URL in a local record.

## Statistics

Period filters cover the last 7 days, 30 days or all time. Application totals, accepted/requested/cancelled counts, response-needed threads and per-event confirmation ratios derive from stored records. Current published/upcoming counts are labelled as current counts, not period conversions. There are no invented views, attendance numbers, ticket payments or revenue. A paid event's listed price is information only; registration is not proof of payment. Promotion statistics come from the separate promotion module's measured local impressions and clicks.

## Before production

Wire the organizer lifecycle into the shared organization identity, moderation and opportunity catalogue; persist and authorize commands in the private backend; activate listing entitlement only after a verified payment; store immutable event information shown at registration when implementing event-change notifications; define ticket checkout, refunds, cancellation and attendance rules before claiming ticket sales; add real mail/notification delivery. The current organizer module does not deploy any of these changes.

## Verification

Fifteen local workflow tests cover moderation and publication expiry, ownership and stale edits, duplicate applications and deadline enforcement, last-seat acceptance conflicts, cancellation history, student scope, profile re-review, Kyiv time conversion, derived metrics and cross-role repository persistence. CSS parsing passed with zero diagnostics.

## CRM improvements, 2 December 2026

The desktop sidebar collapses to accessible labelled icons and persists the preference. Mobile retains its separate menu. Every owned event has a promotion action; it selects that event through promotionContent(targetId) or onOpenPromotion(targetId), including drafts whose promotion eligibility is checked by the shared builder.

Owner profile preview and student profile view use the same public projection. Administrative contact, owner ID, review notes, revisions, registrations and chat records are omitted. The preview shows saved values, not unsaved editor changes. Only current published events from an approved organizer are listed.

Dates accept arbitrary minutes; the editor does not round to predefined slots. Direct messages keep per-thread drafts while switching conversations, offer editable quick replies, support Enter/Shift+Enter and guard against duplicate submissions. A client request ID makes retries idempotent for the same author and registration. Local success is labelled as locally saved, never delivered or read. Composition drafts persist in localStorage per actor and registration, including across page reloads; sending clears only that draft. A storage failure leaves the typed text visible and warns before refresh. Real cross-device delivery remains separate work.

Six added tests cover public-profile projection, message retry deduplication, storage failure without false success and custom-minute event persistence, per-actor composition draft persistence and draft-storage failure. The 15 organizer tests pass; TSX syntax and CSS parsing pass. The parent release performs integrated type checking, build and browser verification. No production data was changed.
