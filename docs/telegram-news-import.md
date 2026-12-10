# Telegram → platform news

Source: @xelayknu / -1003902949000. Scope is exclusively platform news (both academic scope IDs NULL). SPU and faculty sources are not configured by this integration.

## Run and inspect

`node scripts/telegram-news/local.mjs`

- http://127.0.0.1:3234/news-preview — persistent local PostgreSQL news and the actual TelegramNewsBody/TelegramNewsManager React components used by NewsPostPage/NewsPage. Roles in this preview are explicitly synthetic; no production login or credentials are involved.
- http://127.0.0.1:3234/ — receiver diagnostics.
- Secret: `.env.telegram.local`, ignored by Git. Server only.
- Persistent local database, inbox, original updates and images: `.telegram-news.local`, ignored by Git.

The local PGlite database is a real PostgreSQL engine with a small synthetic baseline, not a full local Supabase stack. It runs the new migration, RLS and RPCs; production platform helper behavior is modeled with ADMIN, verified MFA and active-account checks. Full compatibility with all installed production triggers must be checked before release.

## Database integration

Migration: `20261210222204_telegram_platform_news.sql` (created using Supabase CLI).

- `telegram_news_sources`: channel settings, publisher, mode, pause, last successful import. No bot token.
- `telegram_news_imports`: unique `(channel_id, source_key)`, stable news ID, revision, pending and published snapshots.
- `news_posts.telegram_blocks`: ordered text and media blocks; existing news text/excerpt remain populated.
- `xelay_telegram_news_configure` / `xelay_telegram_news_approve`: require server-side `xelay_is_platform_news_admin()` including MFA. Other roles cannot read source settings or the review queue. Imported posts also have an admin-only mutation trigger.
- `xelay_telegram_news_ingest`: executable only by service_role. Source lock + unique key serialize duplicate deliveries. Edits keep news ID, publication timestamp and comments. Archived/manual-edited news creates a conflict rather than being overwritten.
- Private `xelay-telegram-news-media` bucket: authenticated reads only when the corresponding news row is readable through existing news RLS. No client writes.

Local receiver calls these SQL operations against its isolated database. No production Supabase RPC, webhook, migration or Storage write is performed. The source is initialized with a synthetic local administrator only.

## Reception and content

Receive regular and rich_message posts, captions, nested text, custom emoji fallback, ordered images and media references. Album grouping waits 2.5 seconds after the latest part. Original Telegram events are saved before the acknowledgment cursor advances and can be replayed after parser fixes. A local receiver lock prevents concurrent polling.

Photo downloads are bounded to 10 MiB with timeouts, redirects rejected and JPEG signatures checked. Tokens and file IDs are excluded from browser data. Video is currently an original-post link, not a copied video player (the real example is 40.3 MiB).

Only one poller may own the Telegram cursor. Stop the local receiver before enabling a production webhook and migrate its retained inbox; acknowledged Telegram updates cannot be fetched again. Local inbox/media retention and quota still need production configuration.

## Verification and release boundary

- Real Telegram channel post #69 imported into persistent local news with text and all nine photos; video reference retained.
- Pure parser tests: mixed content, rich messages, replay, duplicates, outdated revisions, pause, hashtag boundary, no credential exposure.
- PostgreSQL tests: admin MFA and role denial, unique import, updates/comments, review approval, private-media visibility, manual conflicts, persistence after close/reopen.
- Browser: actual React content and manager with local synthetic student/admin/SPU/no-MFA roles.

## Production receiver

`POST /api/news/telegram` routes to the existing media maintenance function. Telegram requests require the server-only `TELEGRAM_NEWS_WEBHOOK_SECRET` header; `TELEGRAM_NEWS_BOT_TOKEN` downloads photos. Configure both as sensitive production variables, never VITE variables. Other requests require a live user session, same-origin validation and the platform-admin MFA RPC.

`telegram_news_messages` stores the latest original event for each message before publication. A source-scoped sequence orders revisions, and stale Telegram edits cannot replace newer ones. Telegram retries failed webhook requests; already uploaded photos are reused on retry. The admin sync button retries the most recent post. Photos are limited to 10 MiB each; Telegram events to 512 KiB. Video remains a link to Telegram. Superseded photo revisions are retained; periodic orphan cleanup is not yet implemented.

Release sequence: apply the migration, configure the source through an admin session with MFA, deploy the receiver, stop the local poller, then set Telegram's webhook to the production endpoint with `drop_pending_updates=false`. Replay retained real local events through that endpoint, since previously acknowledged updates cannot be fetched again. Verify one news ID and no duplicate on replay. Never deploy the local preview server: its role selector is development-only.
