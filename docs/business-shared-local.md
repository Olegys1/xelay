# Shared local business environment

Run `node scripts/serve-business-shared.mjs`, open http://127.0.0.1:3234.
The separate design preview remains on 3233. It is not the shared backend.

The loopback-only harness uses PGlite and production SQL RPC implementations, explicit fixture sessions, and an allowlist of callable functions. The accounts disclosure contains synthetic local credentials only. Admin AAL2 is a fixture assertion, not a production MFA implementation. Never deploy this harness or its fixture database.

Persistent database: `.business-shared.local/database.tar`. Saved atomically after commands; sessions and records survive a restart. Calls are serialized because PGlite uses one connection. This does not validate multi-connection PostgreSQL contention or production load.

HTTP checks: `node scripts/check-business-shared.mjs`, `node scripts/check-business-launch.mjs`, `node scripts/check-business-bookings.mjs`. These use six synthetic accounts. They cover persisted entitlements, PDF upload/access, decoded and normalized image covers, invalid uploads, resume publication and search updates, company applications and two-way messages, promotion quotes and payments, tutor booking settlement, organizer registration and notifications. Cross-account attempts to read private files or settle another user's checkout are denied. The shared smoke check passed again after a server restart.

Plans and promotions now open real hosted invoices at the official WayForPay QA merchant (`test_merch_n1`). Their status is fetched server-to-server with CHECK_STATUS, signature checked, and bound to the saved owner, reference, amount and UAH currency. No client-supplied approval or local simulator can settle those orders. Invoice records survive restarts and are available under «Мої тестові платежі». No public callback tunnel is used; the local UI checks status on request. Tutor booking checkout remains the explicitly labelled local simulator. New school prices remain unavailable for checkout.

Actual provider checks on 2026-12-02: a 550 UAH school plan invoice and a 100 UAH company promotion invoice were created by CREATE_INVOICE. The hosted page visibly identified the test merchant. Only synthetic test card/contact values were entered. Provider results: school Declined/1122 (Gate Declined), promotion Declined/1105 (Invalid card number). Signed results were reconciled into the local database; no school entitlement or student ad delivery was granted. Foreign accounts cannot read/check the orders. Records and denial remained after restart. These are real provider declines, **not successful payment verification**. Successful Approved settlement remains verified by automated fixtures only; it has not been obtained from WayForPay without a real charge. Do not substitute a real card, even if a merchant is labelled test.

The provider returns signed Declined/1151 with empty amount/currency for a newly created unpaid invoice. The adapter treats that specific shape as AwaitingPayment, after verifying merchant/reference/signature; it never grants access. All approval responses require the exact amount/currency and reason 1100. Test adapter cannot select live credentials. Tests: `node --test tests/business-wayforpay-test.test.mjs tests/business-promotion-server.test.mjs tests/business-paid-entitlements.test.mjs` (22 passed); `node scripts/check-business-wayforpay.mjs --require-declined` validates the recorded provider declines across accounts. `--require-paid` remains an explicit future check, not a completed result.

Promotion campaigns are now stored in SQL. Owners request a quote; an administrator supplies test terms; payment activates the campaign. Pause stops delivery without extending the end date. Closed or expired listings disappear from ads. TOP, showcase and timed bumps use the eligible filtered catalogue. Impressions require a visible card and are deduplicated per viewer/day. SQL tests cover ownership, service-only settlement, replay, test/live isolation, overlapping campaigns, pause and expiry. Test campaigns are invisible by default; the local harness explicitly enables them.

PDF files are private and checked on every read (10 MB limit). Company covers accept PNG/JPEG/WebP and are decoded/re-encoded to WebP (2 MB input limit). Organizer posters use the same normalizer in the local transport. File bytes stay in the local database; no personal documents are copied to production. Browser blob URLs are temporary.

University, faculty and programme options come from the database rather than hard-coded demo lists. The local server reads only the public academic catalogue with a public anon key, refreshes every 60 seconds, and uses a cached snapshot if unavailable. The current snapshot has 1 university, 23 units and 308 programmes. No real student profiles were copied. The audience UI refreshes every 30 seconds/on focus; candidate search refreshes every 20 seconds/on focus and reads the current published resume. Draft edits remain private until published. Interest suggestions come from stored student preferences. Course numbers and degree codes remain validation enums, not a separate university catalogue.

Browser checks at phone width covered light/dark company navigation, promotion management, test checkout decline, student resume and application messaging. A message sent through the student UI remained after reload. This is responsive browser emulation, not a test on a physical phone.

Outstanding before production launch: a provider-approved no-charge success scenario, production merchant configuration and independently verified public callbacks, automatic refund reconciliation, production upload wiring for organizer posters, PostgreSQL concurrent-connection checks, migration ordering cleanup and physical-device checks. Google Calendar currently supports manual links/ICS, not OAuth synchronization. Notifications are in-app; external delivery is not enabled. No push, deployment, production database changes or real charges were made for this work.

The company offer row layout was corrected: actions occupy a separate line so the title and metadata retain full width inside a narrow dashboard column. Verified at desktop and 390 px mobile widths in light/dark themes, including the WayForPay result modal.

Migration dependency order for this harness is explicit in serve-business-shared.mjs. Existing draft timestamps are not in dependency order; do not apply the unreviewed directory blindly to production.
## Согласованные изменения 02.12.2026: выделение и переписка

Пока только локально, без публикации и реальных списаний.

| Услуга | Цена | Действие |
|---|---:|---|
| Поднятие | 19 грн | Одно поднятие, преимущество до суток |
| Выделение | 49 грн | Фон и рамка до закрытия публикации |
| ТОП | 69 грн | 7 дней, ротация в категории |
| Витрина | 119 грн | 7 дней, ротация на обзоре |
| Первый шаг | 39 грн | ТОП 3 дня, одно поднятие |
| Активная неделя | 99 грн | ТОП 7 дней, три поднятия |
| Длительный набор | 299 грн | ТОП 30 дней, девять поднятий, витрина 7 дней |

Выделение доступно компаниям, школам, организаторам и репетиторам. Оно не меняет порядок рекомендаций и не обходит фильтры. Применяется только после подтверждения оплаты; в визуальной демке есть отдельный явный демонстрационный запуск. Хранится без искусственной даты окончания. Пауза или недоступность предложения скрывает выделение; закрытие/удаление завершает услугу. Истечение срока подачи скрывает публикацию. Можно сочетать с ТОП/витриной/поднятием. Две активные услуги выделения для одной публикации не допускаются.

Сумма стандартного заказа назначается сервером; переданные клиентом цена и режим оплаты не принимаются. Предыдущие согласованные счета сохраняют свою стоимость. Индивидуальные условия остаются отдельным запросом. Реальных гарантий числа просмотров нет.

Миграции `20261202202128_business_highlighting_prices.sql` и `20261202203121_business_message_context.sql` применены только к общей локальной базе. Первая зависит от трёх миграций promotion 191449/192832/193146; вторая от launch core 184009. Production не обновлялся.

Чаты показывают источник обращения в списке и заголовке. Для новых откликов сохраняется название публикации; существующие отклики дополнены названием доступной исходной публикации. У событий и занятий используется сохранённая информация заявки. В переписке репетитора имя студента возвращается только через уже ограниченную участниками выборку записей.
