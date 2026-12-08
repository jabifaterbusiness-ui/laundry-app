# LA-05 through LA-07 correction log

Status: implementation evidence collected; **not accepted**. This log does not
mark any phase complete or accepted. See B2-13 for the latest authenticated
recovery acceptance and verification; older status notes are historical and
are superseded where later evidence explicitly says so.

## Numbered corrections

### B2-01 — Offline authorization and retained workspace (LA-05)

**Root cause:** Authentication tokens and auth state are intentionally
memory-only, so a cold offline reload had no authenticated workspace context.
Persisting tokens or a prior authenticated boolean would weaken security.

**Correction:** The API issues a short-lived, signed offline grant bound to
the user, business, branch, device public key, permissions, issuance and
expiry, with a maximum lifetime of 48 hours. This is conditional offline
authorization, not a promise of 48 hours across browser/device shutdown or
clock manipulation: access is allowed only in the page session that can
reliably check its monotonic deadline. If expiry cannot be verified after
reload/restart or unverifiable suspension, the app fails closed and requires
the existing online authentication/renewal flow. The browser stores the grant
encrypted under a key derived from the account password; it does not persist
access or refresh tokens. The workspace snapshot is encrypted and scoped by
user/business/branch. An expired or unverifiable grant does not delete pending
work. After online authentication, queue replay is not automatic: the user
must explicitly select Sync pending work, which first revalidates current
user/business/branch access and then relies on server authorization during
replay.

**Relevant files:** `apps/api/src/config/env.ts`,
`apps/api/src/config/index.ts`,
`apps/api/src/modules/auth/offline-authorization.controller.ts`,
`apps/api/src/modules/auth/auth.routes.ts`,
`apps/api/tests/unit/offline-authorization.controller.test.ts`,
`apps/web/src/lib/offline-authorization.ts`,
`apps/web/src/lib/offline-authorization.test.ts`,
`apps/web/src/lib/order-workspace-persistence.ts`,
`apps/web/src/routes/RequireAuth.tsx`,
`apps/web/src/state/auth-store.ts`,
`apps/web/src/components/layout/AppShell.tsx`,
`apps/web/src/pages/auth/LoginPage.tsx`,
`apps/web/src/pages/orders/OrdersPage.tsx`.

**Evidence (current policy):** A previous exploratory note claimed that a
cold-reloaded/restarted browser unlocked an offline workspace. That claim was
incorrect and is superseded. The confirmed browser workflow signs in online,
reloads while offline, attempts “Unlock saved workspace offline”, stays on
`/login`, clears the password, and displays that online sign-in is required
because expiry cannot be verified safely after a page or browser restart.
Offline authorization is therefore limited to the JavaScript page session
that received the server-issued grant. No deployment configuration changed.

**Limitations:** A browser cannot prove elapsed time across a closed page,
browser, or device. The current implementation fails closed after those
events; it does not grant offline access until online sign-in renews the
lease. Within the same live JavaScript page, grant expiry uses
`performance.now()` rather than the wall clock, so wall-clock rollback or
advancement does not extend or shorten that deadline. Browser/OS sleep-counter
behavior is not guaranteed uniformly. Multi-branch accounts are not granted
offline access because there is no branch-selection lease flow.
The server signing key must remain stable across renewals; key rotation needs
a planned reauthorization/recovery path. Offline scope is intentionally
limited to the cached order workspace.

### B2-02 — Offline queue aging, retry and recovery visibility (LA-06)

**Root cause:** Queue timestamps/status existed but lacked consistent
bounded retry, stale-work handling and user-visible recovery behavior.

**Correction:** Retry uses bounded exponential backoff with jitter. Old
pending work is surfaced for review at the 48-hour threshold rather than
silently discarded or replayed. The status panel shows unresolved operations
to the original actor and supports export and an explicit online Sync pending
work action; network recovery or reauthentication alone does not start replay.
The explicit action revalidates the current user/business/branch before
replay. Export does not remove the stored operation.

**Relevant files:** `apps/web/src/lib/offline-sync-queue.ts`,
`apps/web/src/lib/offline-sync-replay.ts`,
`apps/web/src/components/offline-sync/OfflineSyncManager.tsx`,
`apps/web/src/components/offline-sync/OfflineSyncStatusPanel.tsx`,
`apps/web/src/pages/DataManagementPage.tsx`, and associated queue, replay,
panel and page tests.

**Limitations:** The 48-hour age decision is based on monotonic time in the
current page session; records from an earlier runtime are held for review.
An actor-scoped localStorage recovery marker now detects an empty/recreated
IndexedDB queue if that marker survives. It does not recover queue content.
If the browser evicts all origin storage, including both the database and the
marker, the app cannot distinguish first use from total eviction and cannot
restore the only local copy. Corrupt records are reported and preserved; a
failed IndexedDB write states that no local copy was saved. Queue payloads
remain unencrypted in IndexedDB; credentials and auth tokens are not queue
fields. No subscription-payment queue or processing behavior was changed.

### B2-03 — Order admission and transactional replay (LA-07)

**Root cause:** The client and server admission/replay contracts needed a
stable mapping between the browser operation ID and the server operation
UUID, along with idempotent replay and consistent payload/status fields.

**Correction:** The browser submits a stable client operation ID, associates
the returned server operation UUID with its queue record, and reuses the
logical ID for replay. The server validates tenant/branch/actor context,
calculates canonical prices/totals, allocates server order/invoice
references, and commits order, invoice and operation result transactionally.
Changed web/API tests cover the admission/replay contract and duplicate-safe
behavior.

**Relevant files:** `apps/web/src/lib/orders-api.ts`,
`apps/web/src/lib/offline-sync-queue.ts`,
`apps/web/src/lib/offline-sync-replay.ts`,
`apps/web/src/pages/orders/OrdersPage.tsx`,
`apps/api/src/modules/sync/sync.validation.ts`,
`apps/api/src/modules/sync/sync.service.ts`,
`apps/api/src/modules/orders/orders.controller.ts`,
`apps/api/src/modules/orders/orders.service.ts`,
`apps/api/tests/integration/orders.routes.test.ts`,
`apps/api/tests/integration/sync.routes.test.ts`, and related web/API tests.

**Local database evidence:** Synthetic acceptance data produced two APPLIED
sync operations, exactly two corresponding orders and two invoices. Order
00001/invoice 00001 totalled 2400; order 00002/invoice 00002 totalled 1200.
The second was created offline, retained locally across reload/restart, then
replayed after the original owner authenticated online. Both operation rows
were APPLIED. No payment was created as part of reconciliation.

**Historical acceptance gaps (superseded by B2-04/B2-05):** The mandatory post-commit dropped-response browser test
was not run. The mandatory real concurrent PROCESSING 409 and altered-payload
permanent 409 browser/client workflows were not demonstrated. A mocked
response or ordinary successful replay does not satisfy these checks. Thus
duplicate recovery under committed response loss and client conflict
classification remain unproven at the required acceptance level.

## Earlier verification record (superseded by B2-04 below)

- Focused web LA-05/06/07 suite: 62 tests passed across seven files after the
  final grant-key adjustment. The latest full web suite included the final
  tests and reported 320 passed, 5 failed, one unhandled error.
- Focused API LA-05/06/07 suite: 95 tests passed across four files after the
  final stable-key adjustment. The latest full API suite reported 1,256
  passed and 48 failed.
- API and web TypeScript checks passed. API and web production builds passed.
- Web lint passed with existing warnings. API lint did not pass: the existing
  `apps/api/src/modules/migrations/formats/dbf.ts:47` `no-control-regex`
  error remains; other output was warnings.
- Full-suite baseline comparison used a separate pristine worktree at
  `f9781963a706e0fb256b154f06ca4bf7c0d04bb0`. Baseline/current failure-set
  comparison: API 48/48, no unique failures; web 5/5, no unique failures.
  The web suite also reports the same FinancePage unhandled `reason.trim()`
  error at `apps/web/src/pages/finance/FinancePage.tsx:1255` in baseline and
  current. These are baseline failures, not evidence that all quality gates
  passed.
- `git diff --check` reported no whitespace errors; Git warned that the
  working copy of `apps/web/src/lib/offline-sync-replay.ts` will be converted
  from LF to CRLF on a future Git operation.
- At that earlier correction point, no migration had been added. B2-04 below
  documents the later nullable result-reference migration, applied only to
  the disposable local database. No payment, refund, subscription-payment,
  backup, production data or deployment behavior was changed.

## Earlier acceptance status (superseded by B2-05 below)

**Earlier status (superseded by B2-05 evidence below): NOT READY FOR
INDEPENDENT ACCEPTANCE.** The response-loss and real API 409 proof gaps noted
in the preceding verification record were subsequently addressed as
documented below. B2-05 closes the browser 409 and same-business
account-switch gaps; other offline matrix items remain open.

## B2-04 — Final response recovery, concurrency and trusted expiry evidence

**Corrections completed:** The API stores the created order ID on the
offline-sync operation and resolves an already-applied order retry to the
existing order. The browser re-admits a queued operation using the same
client identity and payload before replay, so changed local payload is
classified as a permanent conflict. Retry timing and the current 48-hour
authorization deadline use monotonic time within the live JavaScript
runtime. Because browser APIs cannot prove elapsed time across a closed or
suspended device, authorization fails closed after reload/restart or
unverifiable suspension; older unresolved queue records remain for explicit
review. Workspace persistence tests use an explicit test-only storage fixture
compatible with this Node/jsdom runtime.

**Actual local acceptance (synthetic data only):** A browser POST whose actual
API request returned 201 was cut off after API completion. The browser kept
client operation `e9a6be67-4e56-4790-becb-9788766d3224` unresolved;
PostgreSQL showed server operation `f985b688-ebe3-4097-a125-d7e4fbe4c820`
APPLIED with result order `6f9d0c55-e874-4b36-a013-294a8d62bcfd`. On
reconnect, the browser marked the entry APPLIED. An authenticated same-key,
same-body retry returned that result; PostgreSQL still contained one
operation, one matching order, and one invoice, with order/invoice totals
both 2400 and the foreign-key relationship intact. The browser was reloaded
and the existing result remained visible.

A separate live authenticated concurrency run admitted client operation
`486c9916-431d-43b0-af6c-0720656b7249` as server operation
`0f133497-6df3-4277-8080-9e3c16f2cbc8`. Two real replay requests overlapped:
the first completed 200/APPLIED; the concurrent request received 409 with
“Sync operation is already being processed”; and a later same-identity
retry returned 200/APPLIED. PostgreSQL contained one operation, one order
(`82e2c36e-bf1b-491f-82db-74d3bed23a6f`) and one matching invoice, both with
total 1200.

For that committed operation, a real API request with the same client
operation ID and a changed quantity returned 409 with “Client operation ID
is already used for a different sync operation”. Repeating the original
payload returned the original APPLIED operation. This proves server-side
permanent conflict and recovery. The first browser queue mutation attempt was
blocked by its old-runtime review gate. A same-runtime synthetic browser
queue workflow subsequently demonstrated the actual permanent 409 transition;
see B2-05.

**B2-04 focused results:** Offline authorization, queue/replay, orders API,
status panel, workspace persistence, Orders page and AppShell: 80 tests
passed across 8 files. Focused API sync, orders and offline-authorization
controller: 95 tests passed across 4 files. Full current web suite: 5 failed,
324 passed, 1 unhandled error (329 total). A clean archive of baseline
`f9781963a706e0fb256b154f06ca4bf7c0d04bb0` had 17 failed, 242 passed and 1
unhandled error (259 total). The 12 baseline OrdersPage failures caused by
the absent test-runtime `localStorage` are resolved by a shared in-memory
test storage fixture. The remaining five failures/unhandled error match the
baseline SubscriptionPage and FinancePage findings. Full current API suite:
48 failed, 1,256 passed (1,304 total); clean baseline: 48 failed, 1,227
passed (1,275 total). Failure-name comparison found the same 48 failing
tests, with no current-only or baseline-only failures. Web and API
TypeScript checks passed; web and API production builds passed. Changed
web/API source and test lint passed with two API test-file unused-variable
warnings; whole API lint still reports `dbf.ts:47` `no-control-regex` and
existing warnings. These baseline failures remain open gates.

**Historical remaining gaps at B2-04 (partially addressed by B2-05/B2-06):** Browser-level client classification
of both 409 cases, the complete cross-user/business/branch/storage-eviction/
revocation matrix, and trusted expiry through actual device shutdown and clock
rollback were unproven. B2-05 below closes the browser 409 and same-business
account-switch gaps. A browser/PWA cannot supply trusted monotonic time across a
full device shutdown. A guaranteed 48-hour lease across that boundary needs
an OS/native trusted-time facility with tamper-resistant monotonic state or
an online time check; current policy denies offline authorization when that
guarantee is unavailable. This evidence does not establish acceptance of
LA-05, LA-06 or LA-07.

The result-reference migration was applied only to the disposable local
acceptance database. No production database was accessed and no payment,
subscription-payment, refund, backup, or deployment behavior was changed.

## B2-06 — Isolation, storage-loss detection and current offline policy

**Different-business browser check — partial PASS.** The existing synthetic
Business A owner had unresolved local operations. In the same Edge profile,
the normal UI logout/login flow authenticated the synthetic Business B owner.
Business B's dashboard did not show Business A's operation details. An actual
browser-origin request to read Business A's server operation using Business
B's valid Branch A context returned 404. IndexedDB inspection after the
switch still found Business A's original queue rows unchanged. The browser
also showed Business B's own Branch A operation when signed in as its owner.
The Business B download click did not produce a new acceptance export file in
this continuation, so **cross-business export exclusion is verified by the
focused component test, not by a new browser download**.

**Different-branch browser/API check — partial PASS.** A second synthetic
business had Branch A and Branch B, separate staff identities, and explicit
test-only permission overrides for orders/customer/service viewing and order
creation. With the Branch B staff identity authenticated through the normal
UI flow, the Branch A owner's unresolved queue entry was absent from the
status panel; there was no retry or export control for it. An authenticated
browser-origin replay request using the Branch B staff token and Branch B
header against the Branch A server operation returned 404. The owner-visible
Branch A queue entry remained present in IndexedDB. A Branch B order created
online in an earlier attempt was APPLIED; an attempted offline submission in
this continuation stalled in the browser's `Creating...` state and did not
produce a new pending row, so no Branch B pending-operation browser pass is
claimed.

**Server revocation and suspension checks — live local API PASS; browser
offline pass not established.** In the local acceptance database, a newly
created synthetic staff actor was deactivated while a same-business,
same-branch CUSTOMER_CREATE server operation was PENDING. Its still-valid
access token received 403 for `GET /orders` and `POST /sync/:id/replay`.
Afterward the owner still saw the operation as PENDING; the account was
reactivated. Separately, the synthetic business `isActive` flag was set false
temporarily; the live API returned 403 for `GET /orders`, and the business
was restored active and queried as active. These final live checks exercised
the current route middleware. Integration tests independently cover the
same denials. An actual browser request during revocation was attempted but
the Edge target stalled, so no browser offline/reconnect replay result is
claimed. An offline device cannot learn about server-side revocation until
reconnecting.

**Storage correction:** Queue writes now maintain a local, actor-scoped
recovery marker without storing credentials or payloads. If IndexedDB is
recreated empty while the marker remains, the status panel states that the
previous operation is missing and cannot be restored from that device. Invalid
queue records are reported without deletion. IndexedDB write failure states
that no local copy was saved. Focused tests cover missing-record detection,
corrupt-record preservation, quota error messaging, actor filtering, and an
export containing only the matching business/branch/actor. Existing browser
checks already showed a missing grant and corrupted grant are denied without
deleting queue/workspace records. Actual browser missing-object-store,
whole-origin eviction, and quota-failure scenarios were not completed. If a
browser evicts all origin storage, including the recovery marker, the app
cannot distinguish that loss from first use; the only evicted copy is not
recoverable here.

**48-hour authorization guarantee:** A signed lease is limited to at most 48
hours by a monotonic deadline held only in the live JavaScript page. Wall-clock
rollback/advancement during that same page does not change the deadline. A
page reload, browser restart, device restart, or unverifiable suspension
causes offline unlock to fail closed and require online sign-in to renew; no
offline guarantee is made across those boundaries. The login page now
explains this before the unlock action. Browser/OS monotonic-clock behavior
during sleep is not uniform enough to guarantee a precise elapsed 48 hours
through device suspension.

**Legacy APPLIED work:** Four older local APPLIED order operations still have
null `resultId`. Their orders cannot be associated deterministically, so no
backfill was attempted. The regression test confirms a null result reference
does not trigger guessed lookup, order creation, or replay. The existing
legacy rows remain unchanged; response recovery for those specific operations
is unavailable.

**B2-06 initial focused tests:** web queue, status-panel, and LoginPage tests:
24/24 passed. API sync/orders routes, HTTP security logging, offline
authorization controller, sync service, audit, and error-handler tests:
112/112 passed at that stage. See B2-08 for final rerun totals.

**Decision:** Batch 2 remains **NOT READY FOR INDEPENDENT REVIEW**. The browser
cannot guarantee the full 48-hour period across shutdown, and actual browser
storage eviction/quota, Branch B pending work, revocation while the browser is
offline, and export file evidence remain incomplete. No LA-05/06/07 phase is
marked accepted.

## B2-05 — Browser queue classification, account switch, export and legacy rows

**Temporary PROCESSING conflict — browser PASS.** Scenario B2-05-T409 used
synthetic owner `acceptance.owner@example.test`, business
`d7255338-8a7f-45a6-abc5-da34f9e37a33`, and branch
`bfad4a8c-e76e-4be3-8eb0-6e2e3a15093b`. A test-only trigger in the disposable
PostgreSQL database held the first real replay claim while the authenticated
browser manager sent a concurrent replay. The browser network recorder saw
the replay response sequence 204/409, followed by 204/200 on retry. For
client operation `5614c103-1a64-4e46-ab58-aadde0757df7` and server operation
`1d881fb6-96e1-4977-8477-62625c0b0f83`, the queue after 409 was PENDING,
attempt count 1, and `lastError` was “Sync operation is already being
processed”. It was neither rejected nor a permanent conflict. After the
original request completed, retry changed the same row to APPLIED at attempt
2. The retry response returned order
`372e8837-9d81-4a1f-b881-22a0b7e0e705`, order number 00011, total 2400.

Independent PostgreSQL query found one logical operation, one matching order
and one invoice; the operation was APPLIED and its resultId matched the order.
Invoice 00011 referenced that order and its total was 2400. The temporary
trigger and function were removed from the disposable database immediately
after the scenario.

**Permanent idempotency conflict — browser PASS.** Scenario B2-05-P409 used
the same synthetic owner, business and branch. A new order was submitted
through the real Orders UI under client operation
`e0791af8-e873-488e-8e7f-db452cb7fcbd` (server operation
`f8a17f01-1984-4e94-aeea-c18023b35ce2`). The browser's local queue payload
was changed in the same live runtime from quantity 3 to quantity 4, then
the normal queue retry event was dispatched. The browser observed the real
POST `/api/v1/sync` response 409. The local row became CONFLICT with the
server's “Client operation ID is already used for a different sync
operation” message, and no follow-up retry appeared during the observation
period. The original server operation remained APPLIED. Independent SQL
found exactly one operation, one order (00008) and one invoice; order and
invoice totals remained 3600 and the invoice relation remained intact.
The original same-key/same-payload API recovery was verified in B2-04. No
altered order was created.

**Same-browser account switch — PASS; same business/branch only.** Scenario
B2-05-ACCOUNT switched from synthetic owner
`f034697d-e501-4195-a02e-b6f10f1db328` to synthetic staff
`4b0d1142-5c10-4fa2-abf7-ff777d71e75b`, both in business
`d7255338-8a7f-45a6-abc5-da34f9e37a33` and branch
`bfad4a8c-e76e-4be3-8eb0-6e2e3a15093b`. The owner queue contained unresolved
CONFLICT entries. After the staff account authenticated online in the same
browser, the owner's conflict entry and offline status panel were not shown
to staff. The owner's local workspace key remained scoped to the owner's
business/user/branch and its value is encrypted. This scenario does not prove
different-business or different-branch browser isolation.

**Grant recovery scenarios:** B2-05-RELOAD signed in the synthetic owner
online, reloaded while offline, and attempted “Unlock saved workspace
offline”. It remained on `/login`, displayed “Offline authorization expiry
cannot be verified safely after a page or browser restart. Connect and sign
in online to renew access.”, exposed no workspace data, and cleared the
password field. This is the intended fail-closed security result; offline
access does not survive page reload. A full browser/device restart was not
re-tested in this pass. B2-05-MISSING temporarily removed the owner grant
from the local authorization database; the browser denied unlock (“No offline
workspace is available for this account.”). B2-05-CORRUPT temporarily
corrupted its ciphertext; the browser denied unlock (“The account password
could not unlock this offline workspace.”) and cleared the password input.
In both cases the original synthetic grant record was restored immediately;
no workspace or queue record was deleted. No API request was required for
the missing/corrupt denial.

**Queue export — PASS.** B2-05-EXPORT clicked “Download unresolved work” in
the authenticated owner browser. The downloaded JSON contained the two
unresolved owner CONFLICT entries. A recursive key check found no
password-, token-, secret-, private-key-, or credential-like fields. The
same queue entries remained in IndexedDB with unchanged status after export.

**Legacy applied operations:** The disposable local database has four APPLIED
ORDER_CREATE operations with null resultId, showing that legitimate older
operations can need response recovery. The existing record stores payload,
actor, branch and timestamps, but no stable foreign key from the order back
to its sync operation. Payload/customer/item and time similarity cannot
safely prove a unique association; repeated identical orders are possible.
No backfill was made. A new unit test proves replay of a null-result legacy
APPLIED operation returns APPLIED without looking up a guessed order,
creating an order, or claiming/replaying the operation. It therefore fails
safely without a duplicate, but cannot recover the original order response.

**Additional matrix and quality evidence:** The focused replay test uses an
injectable monotonic clock: 24-hour work remains eligible, 48-hour work is
retained for review, and prior-runtime work is held for review. Unit tests
cover wall-clock rollback/advancement, retry backoff and queue context
scoping. Browser tests for different business, different branch, expired
grant under simulated browser time, missing workspace records, simulated
IndexedDB eviction, quota failure, and revoked/suspended user remain NOT
TESTED. Full browser restart/shutdown was also NOT TESTED here. Page reload
denial, rather than continued offline access, is the verified policy.

After the legacy test was added, focused API tests passed **96/96 across 4
files**. Current full API suite: **48 failed, 1,257 passed** (1,305 total);
the pristine baseline: **48 failed, 1,227 passed** (1,275 total), with the
same failure names and no unique failures. Current full web suite remains
**5 failed, 324 passed, 1 unhandled error** (329 total), against baseline
**17 failed, 242 passed, 1 unhandled error** (259 total); the 12 eliminated
OrdersPage storage failures are not regressions. Both TypeScript checks,
both builds, changed-file lint and `git diff --check` passed. Whole API lint
still has the baseline `dbf.ts:47` error.

**Decision:** Browser temporary and permanent 409 handling are now
demonstrated, but Batch 2 remains **NOT READY FOR INDEPENDENT ACCEPTANCE**.
The untested business/branch/storage-eviction/revocation matrix and the
browser trusted-time boundary remain. A native/OS facility with
tamper-resistant monotonic state or an online time source is needed for a
verified 48-hour limit through device shutdown and clock rollback.

### B2-07 — Order/sync account activity checks

Added `requireActiveTenantUser` at the order and sync router boundary. Each
request checks that the JWT subject is still an active, non-deleted user in
the token's business and that the business remains active before branch
membership, permission checks, order access, or sync replay. This is scoped to
order and offline-sync routes; the general branch-context middleware was not
changed. API route integration tests verify an inactive user cannot access
orders or replay sync work, and a suspended business cannot list sync work.
The route suites passed 50/50 tests after this change. This only takes effect
when the device reconnects; an offline browser cannot learn about server-side
revocation until then.

Actual UI checks showed the Business B owner could see only that actor's own
unresolved work and not Business A's queue details; Branch B staff likewise
did not see Branch A owner's queue details. Cross-business and cross-branch
server requests returned 404. Those checks do not prove every export/retry/
recovery path or return-to-original-actor workflow. Missing/corrupt IndexedDB
objects, real quota exhaustion, and whole browser/device restart remain
unverified. Component tests cover scoped queue visibility/export, and queue
unit tests simulate row loss/corruption/quota errors, but these do not replace
the outstanding browser scenarios. No pending business work was deleted.

### B2-08 — Final verification and baseline comparison

The final focused API set passed **119/119 tests in 8 files**, including the
order and sync route activity checks. The focused web set passed **24/24 in 3
files**. API and web TypeScript checks passed; the API and web production
builds passed; changed-file ESLint exited 0 with two existing unused-variable
warnings in `sync.routes.test.ts`; and `git diff --check` passed with the
existing line-ending warning for `offline-sync-replay.ts`.

Against the pristine worktree at `f9781963a706e0fb256b154f06ca4bf7c0d04bb0`,
the full API suite has **48 failed / 1,260 passed (1,308 total; 12 failed
suites / 85 passed)**, versus baseline **48 failed / 1,227 passed (1,275
total; 12 failed suites / 81 passed)**. Exact failed-suite names match; there
are no new failed suites. The full web suite has **5 failed / 330 passed (335
total; 2 failed suites / 41 passed), plus 1 unhandled error**, versus baseline
**5 failed / 254 passed (259 total; 2 failed suites / 36 passed), plus 1
unhandled error**. Exact failed-suite names and the unhandled-error source
match baseline; no new failure is attributable to this correction pass. The
extra passing counts reflect tests added by the existing LA-01–LA-07 work.

An additional synthetic local API check created a pending same-business,
same-branch sync operation, revoked a synthetic actor, then observed 403 for
protected orders access and replay while the operation remained PENDING. The
synthetic actor was left inactive. A temporary business suspension returned
403 from orders; its active flag was restored and queried as true. Both API
and web build checks passed (the web build emits the existing large-chunk
warning). Browser offline/reconnect revocation remains NOT TESTED.

**Final decision:** Batch 2 remains **NOT READY FOR INDEPENDENT ACCEPTANCE**.
The current offline authorization policy intentionally fails closed after
reload/restart; the browser cannot provide a trusted 48-hour elapsed-time
guarantee through device shutdown. Complete different-business/branch offline
browser workflows and the actual browser storage-loss/quota matrix before
claiming closure.

### B2-09 — Final browser storage and isolation continuation

**Additional real-browser queue storage evidence (synthetic isolated Edge
contexts):** A normal Business B owner UI login displayed the owner-scoped
queue entry. Deleting only that individual IndexedDB row while preserving its
recovery marker produced the explicit “Previously unresolved offline work is
missing” alert. Inserting a malformed queue row produced the unreadable-storage
alert, and a direct IndexedDB read confirmed the malformed row remained
stored. After unloading the application page to release its IndexedDB
connection, `indexedDB.deleteDatabase` succeeded in the disposable context;
after a normal online UI sign-in, the status panel reported the retained
recovery marker and explained that missing work could not be restored from the
device. These are browser-supported failure simulations, not evidence of
operating-system or natural browser eviction. The disposable context was
destroyed after the checks; no existing user-profile queue was modified.

**Workspace snapshot-loss safeguard:** Order workspace snapshots use
scope-specific encrypted `localStorage`, not an IndexedDB database or object
store. The prior code treated a missing snapshot as an ordinary empty
workspace. A scope-only recovery marker is now written after a successful
snapshot write. If the snapshot alone is missing while that marker remains,
loading throws a clear recovery error; the orders page already renders that
error as an alert. `order-workspace-persistence.test.ts` verifies this case
(6/6 tests pass), along with encryption, scope, corrupt data, wrong key, and
write/read failure. An isolated browser run could not produce an encrypted
workspace snapshot with the tested multi-branch owner (no offline encryption
key was issued), so the new snapshot-loss message was verified by the focused
test, not claimed as an observed browser UI result. The workspace snapshot and
marker share origin `localStorage`; total origin eviction removes both, so
the client cannot distinguish total eviction from first use or recover the
lost data. The queue marker similarly cannot detect eviction when the browser
removes all origin storage.

**Other storage limits:** The earlier B2-05 actual browser checks for missing
and corrupted offline grants remain valid: neither granted offline access,
password input was cleared, and records were restored after the test. A
browser-supported real quota failure was not forced in this continuation;
queue and workspace quota-error handling has unit coverage only. A missing
queue object store was not separately simulated; queue-database deletion and
recreation with retained marker was exercised. No full Edge process/browser
restart or OS/device restart was performed in this continuation. Existing
reload evidence still shows offline authorization fails closed after reload.
These checks do not establish genuine storage eviction or shutdown-resistant
48-hour timekeeping.

**Isolation/revocation final state:** The real-browser cross-business,
cross-branch and same-branch actor attempts recorded in the preceding
continuation remain limited to the operations described there. They establish
UI queue scoping and 404/403 server denial for the tested foreign business,
branch and actor requests, but do not cover every export/retry/recovery control
or a full offline-revocation/reconnect flow. A temporary pending synthetic
sync operation remained PENDING after a revoked actor's replay was denied;
both synthetic test staff accounts created for this continuation were
deactivated afterward, and the test business remained active. No pending
business operation was deleted.

**Quality results after the workspace-loss test was added:** The focused
workspace persistence suite passed **6/6**; the combined focused offline,
queue, workspace, order and status-panel set passed **75/75 across 7 files**.
Web `tsc --noEmit` and `tsc -b` passed. Changed-file ESLint for
`order-workspace-persistence.ts` and its test passed. The web production build
passed with the existing >500 kB chunk warning. The full web suite reported
**5 failed / 331 passed (336 total), plus
1 unhandled error**; the same two suites and FinancePage `reason.trim()`
unhandled error match the pristine baseline at `f9781963a706e0fb256b154f06ca4bf7c0d04bb0`
(5 failed / 254 passed (259 total), plus 1 unhandled error). The added
workspace regression is passing; the existing baseline failures remain
failures. Previous B2-08 focused API/web, API/web typecheck, builds, changed
file lint and full API baseline comparison remain the last complete results;
this continuation made no API changes. Those API results were 119/119 focused,
48 failed / 1,260 passed (1,308 total) current versus 48 failed / 1,227 passed
(1,275 total) baseline, same failed test names. A normal `pnpm --filter` invocation
attempted workspace lockfile setup and was blocked; its generated 114-byte
root lock stub was removed immediately after verifying it was newly created
in this pass. No package manifest, lockfile or workspace configuration
remains changed. The direct focused Vitest command passed after using the
approved read access needed by the installed test runner.

**Decision remains NOT READY FOR INDEPENDENT ACCEPTANCE.** Actual browser
quota exhaustion, full browser/device restart, whole-origin eviction, and
the complete export/retry/recovery cross-business and cross-branch matrix
remain unverified. Browser-only JavaScript cannot provide a trustworthy
48-hour elapsed-time guarantee across shutdown; fail-closed after reload is
the current security policy.

### B2-11 — Independent browser verification and quota-write correction

The earlier B2-10 statement that browser quota exhaustion was not forced is
superseded for queue admission only. Playwright was not installed in the
workspace, so an isolated local Chrome session was driven through the Chrome
DevTools Protocol with a fresh temporary profile. `Storage.overrideQuotaForOrigin`
reported a 64-byte quota; an independent 8 MiB IndexedDB write raised
`QuotaExceededError`. With the corrected queue code, an actual enqueue attempt
under that constrained profile returned `OfflineSyncStorageError` with kind
`unavailable` and the no-local-copy message, and the queue contained no row for
that attempt. After lifting the quota and reloading the same temporary browser,
the same operation was admitted as `PENDING` and was visible in the actor-scoped
queue. This verifies queue transaction failure and recovery in that browser;
it does not prove natural browser eviction behavior.

The queue previously returned apparent success before the IndexedDB write
transaction had committed. `enqueueOfflineSyncOperation` now waits for
`tx.done` before writing the recovery marker or reporting success. A regression
test simulates an `add()` request succeeding followed by transaction abort and
asserts that admission fails visibly and no queue row exists.

Independent Chrome/CDP browser checks also exercised workspace snapshot
restoration after reload and reauthentication, and the retained recovery marker
when the snapshot row was missing. A missing snapshot produced the explicit
recovery alert and did not reconstruct a draft. Cross-business checks used a
real server operation UUID: the other business's pending list omitted it, and
GET/replay returned generic 404 responses; A's local pending operation remained
pending after switching accounts and was not replayed. Browser export omitted
the other business's operation. These checks do not complete the full branch,
actor, export, retry, and recovery matrix. A correctly authorized branch-B
actor login could not be verified because the available synthetic staff
credentials were rejected; no credential reset or permission grant was made.

One attempted offline-order browser interaction was invalid as an offline test:
the stale UI selection resulted in a normal synthetic B online order `00002`
(total 1250), with no payment. It is not counted as an offline-order pass and
was left intact. No production fixture, payment, or subscription work was
changed as part of that interaction.

After the queue regression was added, the focused web set passed **66/66
across 6 files**. Web TypeScript and changed-file lint passed. The full web
suite reported **5 failed / 336 passed (341 total), plus 1 unhandled error**;
the same two failing suites and FinancePage `reason.trim()` unhandled error
match the clean baseline's **5 failed / 254 passed (259 total), plus the same
unhandled error**. The API suite remains **48 failed / 1,260 passed (1,308
total)** versus the clean baseline's **48 failed / 1,227 passed (1,275
total)** with the same failing test names. A later web build rerun in the
restricted workspace failed because esbuild could not read an ancestor
directory (`Access is denied`) while resolving `vite.config.ts`; the earlier
build pass recorded in B2-10 is not replaced by that environment-blocked
rerun. `git diff --check` passed. Remaining browser/device restart, natural
eviction, valid branch-B actor access, and complete reconciliation acceptance
gaps keep the status **NOT READY FOR INDEPENDENT ACCEPTANCE**.

### B2-10 — Approved conditional policy and final feasible verification

**Approved policy recorded:** A signed offline grant may live for at most 48
hours, but the application only permits offline access while the issuing page
can verify its monotonic expiry. Reload, restart or uncertain suspension fails
closed and requires secure online sign-in/renewal. No trusted-clock guarantee
across shutdown is claimed. Grant expiry does not delete queued or drafted
work. Reauthentication does not start replay: the user explicitly selects
Sync pending work, which checks the current user/business/branch through
`/auth/me` before replay; protected server endpoints also re-check current
authorization. Login and offline messaging explain why reconnection is
required and that unresolved business work is retained. The dependency map
and this log now describe this policy; LA-01 through LA-04 status is unchanged.

**Verification executed in this continuation:** Focused web tests passed
**65/65 across 6 files**, including grant/login messaging, queue recovery,
workspace persistence, explicit replay gating and status-panel behavior.
Focused API tests passed **131/131 across 5 files**, including sync/order
integration and service tests. API and web `tsc --noEmit` passed. API build
passed; web build passed and generated the service worker, with the existing
532.63 kB main-chunk warning. Web lint passed with five warnings. API lint
still fails on `apps/api/src/modules/migrations/formats/dbf.ts:47`
(`no-control-regex`), and reported four unused-variable warnings. Full API
suite: **48 failed / 1,260 passed (1,308 total; 12 failed files)**. The
pristine baseline at `f9781963a706e0fb256b154f06ca4bf7c0d04bb0` recorded
**48 failed / 1,227 passed (1,275 total)** with the same failure names; no
new API failure is identified. Full web suite: **5 failed / 335 passed
(340 total), plus 1 unhandled FinancePage `reason.trim()` error**. The
pristine baseline recorded **5 failed / 254 passed (259 total), plus the same
unhandled error** in the same SubscriptionPage and FinancePage suites. These
remain failures, not passing gates. `git diff --check` is required at closure.

**Browser verification limitation:** The CUA browser inventory in this
continuation returned no browser surfaces and explicitly reported that local
browser access is unavailable for this chat. Therefore no additional live UI
cross-business/cross-branch export, retry, replay, recovery, actual quota
exhaustion, or browser revocation/suspension workflow is claimed here. Earlier
browser evidence is recorded under B2-09 and remains narrower than the
required full matrix; simulated/unit-tested loss modes are not described as
real browser eviction or quota tests. The whole-origin eviction and shutdown
limitations remain. This environmental block leaves Batch 2 **NOT READY FOR
INDEPENDENT ACCEPTANCE**.

### B2-12 — Cold shell, explicit recovery, and final verification

**Service worker and cold shell — PASS.** The previous acceptance profile had
no registered worker because `apps/web/vite.config.ts` explicitly disabled
`devOptions`. Local acceptance mode now enables the Vite PWA development
worker. `vite build` generated `dist/sw.js`, Workbox runtime, and
`dist/registerSW.js`; the worker precaches the HTML shell and static build
assets (10 entries) and has no authenticated API runtime cache. A disposable
Chrome/CDP profile registered and activated the production worker. The Chrome
process was fully closed and relaunched with the same profile, network
emulation was switched offline before navigation, and cached `/login` rendered
under the active worker. Vite dev mode also injected its worker registration
entry and returned `/dev-sw.js?dev-sw` and `/registerSW.js` successfully.
No operating-system/device restart was tested.

**Offline grant and data continuity — PASS, carried forward separately from
shell proof.** Earlier authenticated synthetic-profile evidence showed that
the persisted grant record survives browser-process restart but offline
unlock correctly fails closed because elapsed-time continuity is unavailable.
The password field was cleared, the user remained unauthenticated, and
unresolved IndexedDB queue rows were unchanged. Online sign-in preserved the
rows. The new PWA-only profile was intentionally unauthenticated and therefore
proves shell availability only, not cached workspace data or offline grant
access. Pending operations are not deleted when grants cannot be verified.

**Review-required queue correction.** Previously, clicking the review button
locally changed an age-held `CONFLICT` row to `PENDING` before checking with
the server. Now the operation stays held until the original authenticated
actor explicitly requests review. The manager first checks `/auth/me` for the
current user/business/branch. It re-admits the same client operation at
`POST /sync`, which checks active tenant membership, branch context,
permission, payload, and idempotency. Only a server response of `PENDING`
allows the local row back into replay; the replay endpoint checks actor and
permissions again. If the server says `APPLIED`, the client queries the
idempotent replay endpoint for the committed result rather than creating a
replacement. Rejection/network errors leave the stored operation unresolved.
The panel exposes saved payload details to the scoped original actor, explains
pending/processing/rejected/failed states, and keeps download export available.
Ordinary sign-in still does not dispatch replay.

**Review recovery evidence — focused PASS; authenticated browser recovery NOT
TESTED.** Web regression tests cover the explicit review event, manager-side
revalidation, the absence of a premature local reset, server confirmation
before replay, and idempotent handling of an already-applied server operation.
An authenticated end-to-end
browser run of this new review path was not performed. The earlier explicit
sync browser artifact predates this correction and cannot establish its
behavior; its stale operation was held and no replay request was sent.

**Revocation, suspension, and isolation.** Carried-forward local acceptance
evidence shows user deactivation blocks stale-token replay, inactive login is
denied, reactivation restores authentication, and queue data remains. Prior
local business-suspension evidence showed protected access/replay rejection;
the new `apps/api/tests/integration/sync.routes.test.ts` test specifically
asserts suspended-business replay receives 403 before the operation is loaded.
Previously captured same-branch actor, cross-branch, cross-business,
credential-free export, API idempotency, transactional order/invoice
association, response-loss recovery, and duplicate prevention evidence is
unchanged. No separate synthetic Platform Admin bootstrap was needed. The
synthetic orders numbered 00002 and 00003 and subscription-payment processing
were not modified in this pass.

**Commands and results from this pass:**

- Focused web queue/replay/status-panel/manager tests: 58/58 across 4 files
  passed.
- Focused API sync integration test: 23/23 passed.
- Web `tsc --noEmit`, API `tsc --noEmit`, API `tsc -p tsconfig.build.json`:
  passed.
- Web production build: passed; generated worker and 10 precache entries.
  The existing >500 kB main chunk warning remains.
- Changed-file ESLint: web changed source/tests passed with no errors (the
  Vite config is ignored by the existing ESLint pattern); API sync test passed
  with existing unused `OWNER_B` and `ORDER_A` warnings.
- Full web suite (before the final manager regression was added): 5 failed
  and 339 passed (344 tests), plus one unhandled
  FinancePage `reason.trim()` error. The established clean baseline has the
  same 5 failing tests and same unhandled error (5 failed, 254 passed; 259
  tests). No web failure is identified as new.
- Full API suite: 48 failed and 1,261 passed (1,309 tests). The established
  clean baseline has the same 48 failing test names (48 failed, 1,227 passed;
  1,275 tests). The new focused sync integration test passes; no current-only
  failure was identified.
- `git diff --check`: passed; Git emitted its existing LF-to-CRLF warning for
  `apps/web/src/lib/offline-sync-replay.ts`.

**Acceptance decision:** This pass does not accept any phase. Despite the
shell, policy, and focused recovery correction evidence, Batch 2 remains **NOT
READY FOR INDEPENDENT ACCEPTANCE** until the new server-gated recovery flow is
verified in an authenticated browser against a fresh synthetic operation and
the baseline full-suite failures are separately dispositioned. Browser-only
trusted time through device shutdown remains unavailable by design; the
approved policy continues to fail closed without deleting local work.

**Worktree safety exception:** An initial `pnpm --filter` command attempted
workspace setup and created a 114-byte untracked root `pnpm-lock.yaml` that
was absent at the start of this pass. Removal was rejected by the automatic
approval reviewer because the lockfile is explicitly protected. No alternate
cleanup method was attempted; the generated file remains and requires user
approval for removal. This is also a reason the checkout is not ready for
acceptance.

## B2-13 — Authenticated recovery acceptance and result visibility

**Local harness:** The isolated Chrome profile at `localhost:5174` used a
legitimate synthetic staff login against the local API and synthetic Postgres
database. A page-realm `window.fetch` boundary allowed only loopback requests
and blocked order/sync POSTs before native fetch during queue admission. The
actual Orders UI and `createOrderWithOfflineQueue` path wrote the queue row;
the IndexedDB `operations` read/write transaction completed. A direct
database query independently confirmed there was no server operation, order,
or invoice for that client operation ID before review. Harness scripts,
snapshots, and screenshots are retained outside the repository under
`%TEMP%\laundryangel-batch2-final-harness`; credentials and tokens are not
included in reports or logs.

**Stages A–D — PASS (synthetic localhost only):** Online `/auth/me` confirmed
the expected user/business/branch/permissions. Browser storage inspection
found an encrypted offline authorization record and no plaintext password or
access/refresh token fields. Restarting the same browser profile and invoking
offline unlock through the login UI failed closed because elapsed time could
not be verified; the password cleared, the queue/workspace recovery marker
remained, and no offline session opened. Normal online reauthentication did
not automatically replay the row. The original actor saw the pending work,
inspected its payload, and the explicit sync action moved unknown-runtime work
to review-required `CONFLICT` without a replay request.

**Stage E — PASS after correction:** The actual “Review and recover as
original user” control revalidated `/auth/me`, admitted the same client
operation, and called the server replay endpoint only after explicit user
action. Both admission calls resolved to server operation
`bef65470-8c19-408f-83f9-ea765f25ca5f`; replay returned `200/APPLIED` with
result order `6b0de589-e49e-4a03-9d5e-11b31cd83aa7`. The local queue stored
`APPLIED`. The first browser pass exposed that the panel disappeared without
showing the final status and the Orders query stayed stale. The correction
returns the final recovery status to the manager, displays a safe completion
message after the queue row resolves, and invalidates the existing `orders`
query after `APPLIED`. Focused tests cover manager status propagation, retained
completion visibility after the row resolves, and the Orders query refetch.
The first successful operation exposed the missing status/refetch behavior;
the separate post-fix fresh operation below verifies the corrected complete
manager-to-panel recovery path.

After the correction, a second fresh local pending operation
`c817c83d-106d-44f4-96dd-e9658bbb0f52` was admitted through the real Orders
form with the POST boundary blocking `/orders` and `/sync`. IndexedDB write
transaction completed, and authenticated `GET /sync` plus `GET /orders`
confirmed no server operation or matching order before recovery. A same-profile
Chrome restart made offline grant validation fail closed; normal online sign-in
left the operation pending without a POST. The explicit Sync action moved it
to review-required conflict with no replay POST. After the user clicked the
actual Review and recover control, the manager emitted `APPLIED`, the panel
showed the server-applied message, replay returned HTTP 200/APPLIED, and the
server sync record reported result order
`e93e8ef4-c932-48bb-a54d-40db058c6f9a` (order `00010`). Navigating to Orders
showed `00010`; the recovery event then caused an observed successful
`GET /orders` refetch. This completes the post-fix end-to-end UI/status path.

**Stage F applied path — PASS, with a new order:** Operation
`daeded34-287c-4c33-a6a8-29d589408de5` was admitted only after explicit
recovery. It produced order `00009` / ID
`6b0de589-e49e-4a03-9d5e-11b31cd83aa7` and invoice
`7ad6346f-aa36-4c17-bfa1-c74057d46c1c`, amount 1250. Two subsequent
authenticated replay POSTs returned `APPLIED` with the same result order ID.
No payment, refund, subscription intent, or subscription payment was created.

**Stage F ineligible path — PASS (synthetic localhost only):** A fresh client
operation was created with the production `enqueueOfflineSyncOperation`
function using schema-valid IDs for a nonexistent synthetic customer/service.
Explicit Sync held it for review because its runtime could not be verified.
The original authenticated actor then used “Review and recover as original
user”. Admission returned server operation `32d435e7-33a4-46a1-9a8b-acf979621293`;
replay returned HTTP 200 with operation status `REJECTED` and reason
`Customer not found`. The local row remained `REJECTED`, visible, and
exportable. No account or permission state was changed and no replacement
order was created. The final SQL query for this rejected record was blocked:
the available local DB role was denied access to the acceptance database.
Thus its no-order/no-invoice outcome was not independently recounted in SQL.
An authenticated `GET /sync/32d435e7-33a4-46a1-9a8b-acf979621293` independently
returned `REJECTED`, `Customer not found`, and `resultId: null`.

**Record preservation:** The captured pre-recovery snapshot had 26 sync
operations and 19 orders/invoices; after eligible recovery it had 27 sync
operations, 20 orders, and 20 one-to-one invoices. Existing operation
identity/status/result fields and order/invoice associations were preserved;
the seven pre-existing pending rows and orders `00002`–`00008` were not
changed. Payment, refund, subscription-intent, and subscription-payment
counts were zero in that snapshot. Four synthetic orders `00005`–`00008`
from earlier failed browser attempts remain preserved. A fresh full SQL
snapshot after the later rejected operation could not be captured because of
the database-role denial.

The repository safety snapshot captured before this pass shows the protected
root `pnpm-lock.yaml` already existed (114 bytes; SHA-256
`17C814B167307942D3609C7B9D916CEDDB85839573AB39BAA114E30EDB132A1A`). The
same hash and length remain after this pass. This supersedes the earlier B2-12
statement that the lockfile was created during that pass and absent at start;
that earlier assertion is not supported by the saved before/after evidence.

**B2-13 verification:** Focused web tests passed 56/56 across four files;
focused API sync-route integration passed 23/23. Full web tests reported 5
failed and 342 passed (347 total), plus the known FinancePage unhandled
`reason.trim()` error; the five failures are the previously recorded
SubscriptionPage/FinancePage baseline failures. Full API tests reported 48
failed and 1,261 passed (1,309 total), matching the established baseline's
48-failure count. Previous baseline comparison found the same 48 API failure
names; a pristine baseline rerun/comparison was not repeated in this pass.
Web/API TypeScript checks and API build passed. Web build passed with a
temporary equivalent config; the checked-in Vite config failed to load because
esbuild was denied access to ancestor directory `../../../../..`. Vitest also
required temporary configs for the same access denial. Changed-file ESLint
had zero errors and two existing unused-variable warnings in `OrdersPage.tsx`.
`git diff --check` passed with the existing LF-to-CRLF warning for
`offline-sync-replay.ts`.

**Limitations:** A fresh full SQL snapshot after the later accepted and
rejected operations could not be captured because the `laundry_dev` role used
in the final read attempt was denied access; no other database credentials
were tried. Authenticated sync/order API responses confirmed the applied and
rejected statuses, null rejected result, order reference, and order count, but
do not substitute for invoice/payment SQL counts. A fresh failure-name
comparison against a pristine baseline was not repeated. Batch 2 is not marked
accepted by this report.

## Final LA-08–LA-10 independent-review correction pass

This section records the five corrections identified by independent review. It does not declare LA-08–LA-10 accepted.

### Findings 1–2 — Sync authorization and operation reads (High)

**Root cause:** Applied replay returned before checking current operation permission. Sync list/get used `orders.view` as a universal gate and returned full payloads without actor or category scoping.

**Files changed:** `apps/api/src/modules/sync/sync.service.ts`, `apps/api/src/modules/sync/sync.routes.ts`, `apps/api/src/modules/sync/sync.controller.ts`, `apps/api/tests/unit/sync.service.test.ts`, `apps/api/tests/integration/sync.routes.test.ts`.

**Correction:** Replay validates the stored payload and rechecks current action permission before APPLIED or non-APPLIED results. The idempotent result is returned without mutating the applied operation. Reads are scoped to authenticated actor, business, and selected branch; list records are filtered by the stored action's current permission (`orders.create`, `orders.update`, `orders.change_status`, `customers.create`, or `customers.update`) before visible totals and pages are returned. Inaccessible and absent single records share a not-found response. The permission catalogue has no separate sync-management permission; no cross-actor management access was introduced.

**Tests:** Service and Express coverage includes revoked/restored applied permission, category-limited list results/counts, actor ownership, safe not-found responses, and non-mutation/idempotency. Focused API run passed 131 tests across 5 files. No database-backed cross-tenant test was run.

### Finding 3 — Ordered reference search (Medium)

**Root cause:** Independent token `contains` predicates allowed reference parts in arbitrary order and positions.

**Files changed:** `apps/api/src/modules/search/search.service.ts`, `apps/api/tests/unit/search.service.test.ts`.

**Correction:** Reference predicates generate bounded, ordered contiguous variants with common separators. Unmatched fallback candidates are removed; punctuation-only input returns no results. Text identity matching and tenant/branch/permission scopes remain.

**Tests:** Returned records verify valid punctuation/case variants and exclude reversed/non-contiguous references; punctuation-only input returns none. Production-volume query plans were not benchmarked.

### Finding 4 — Search keyboard order (Medium)

**Root cause:** Keyboard indexes used API order while option rendering used category-group order.

**Files changed:** `apps/web/src/components/search/GlobalSearch.tsx`, `apps/web/tests/components/search/GlobalSearch.test.tsx`.

**Correction:** Keyboard navigation, active option IDs, ARIA selection and rendering share the flattened visible group order.

**Tests:** Interleaved results verify DOM order, ArrowUp/ArrowDown, active descendant, and Enter destination. Focused web search/AppShell/offline recovery run passed 76 tests across 5 files.

### Finding 5 — PROCESSING recovery (Medium)

**Root cause:** PROCESSING rows had no panel action to request the server's existing replay lease logic.

**Files changed:** `apps/web/src/lib/offline-sync-replay.ts`, `apps/web/src/components/offline-sync/OfflineSyncManager.tsx`, `apps/web/src/components/offline-sync/OfflineSyncStatusPanel.tsx`, `apps/web/src/lib/offline-sync-replay.test.ts`, `apps/web/tests/components/offline-sync/OfflineSyncManager.test.tsx`, `apps/web/tests/components/offline-sync/OfflineSyncStatusPanel.test.tsx`.

**Correction:** An explicit action revalidates the original actor and branch, then uses the existing replay endpoint and server operation ID. An active lease remains PROCESSING; stale lease recovery remains server-controlled; applied results remain idempotent and are reported; network failures retain local work. No panel-open replay or client-side lease timeout was added.

**Tests:** Replay tests cover active lease and already-applied result; manager tests verify actor/branch revalidation; panel tests verify the explicit action and no automatic request. Focused web run passed 76/76. No database-backed lease recovery test was run.

### Combined verification

- API focused sync/search/permission tests: **131/131 passed** (5 files).
- Web focused search/AppShell/replay/manager/status panel tests: **76/76 passed** (5 files).
- Full API with external temporary Vitest config: **48 failed, 1,280 passed, 1,328 total**. Saved baseline comparison found 48 common failure names, with no baseline-only or current-only names.
- Full web with external temporary Vitest config: **5 failed, 352 passed, 357 total**, plus the known FinancePage `window.prompt` / `reason.trim()` unhandled error. All five failure names match the saved baseline; no new names.
- API/web TypeScript checks passed; API build passed. Standard web build completed `tsc -b` then Vite config loading failed because esbuild could not access an ancestor directory. An equivalent external config built the web bundle and service worker into the OS temp directory; build passed with the existing >500 kB chunk warning.
- Changed-file ESLint had zero errors; sync route tests reported two unused-variable warnings (`OWNER_B`, `ORDER_A`).

**Acceptance boundary:** No database was queried or modified in this pass. Previously supplied SQL evidence remains carried forward and was not freshly verified. This record prepares the work for independent reacceptance and is not formal acceptance.

**Commands executed:** Focused API: `npm run test --workspace=apps/api -- tests/unit/sync.service.test.ts tests/integration/sync.routes.test.ts tests/unit/search.service.test.ts tests/integration/search.routes.test.ts tests/unit/permissions.service.test.ts`. Focused web: `npm run test --workspace=apps/web -- --run tests/components/search/GlobalSearch.test.tsx tests/components/layout/AppShell.test.tsx src/lib/offline-sync-replay.test.ts tests/components/offline-sync/OfflineSyncStatusPanel.test.tsx tests/components/offline-sync/OfflineSyncManager.test.tsx`. Full API and web suites ran via `npx vitest run --config` with temporary configs in the OS temp directory; their include/setup roots pointed to the respective app workspaces. Checks: `npm run typecheck --workspace=apps/api`, `npm run typecheck --workspace=apps/web`, `npm run build --workspace=apps/api`, `npm run build --workspace=apps/web`, changed-file `npx eslint` over the 15 source/test files listed above, and `git diff --check`. The standard web build failure and equivalent temp-output build are described above.

## B3-04 — Final rejection corrections (LA-08)

**Historical entry:** The initial verification statements below describe the
state before the follow-up in B3-05. B3-05 supersedes its database-verification
blocker, suite totals, and independent-review status. The search correction
history and its findings remain part of the record.

**Finding 6 — Exact-reference candidate retrieval (High):** Ordinary recent
candidate queries could omit an older exact reference before ranking. The
search service now runs additional bounded equality queries for exact order,
invoice, payment, and inventory-movement references, using the same business,
branch, and category-permission scopes. Exact candidates merge by ID with the
ordinary capped candidates before ranking and final response limiting. Common
separator variants are bounded; long references use only the entered form and
uniform common separators rather than a combinatorial expansion. No schema,
index, route, or payment behavior changed.

**Finding 7 — Stale result activation (High):** Query changes now immediately
clear prior results and errors, reset selection, and enter a loading state.
While loading, closed, or showing an error, the selectable collection is
empty; Enter, arrows, mouse options, and `aria-activedescendant` cannot point
to hidden prior-query results. Existing request-generation suppression and
visible grouped ordering remain.

**Files changed:** `apps/api/src/modules/search/search.service.ts`,
`apps/api/tests/unit/search.service.test.ts`,
`apps/api/tests/integration/search.routes.test.ts`,
`apps/web/src/components/search/GlobalSearch.tsx`,
`apps/web/tests/components/search/GlobalSearch.test.tsx`, and this correction
record plus `docs/LA-01-10-dependency-map.md`.

**Focused verification:** API search/sync service and route tests passed
105/105 across four files. Web GlobalSearch, AppShell, offline replay,
manager, and status-panel tests passed 78/78 across five files. Added tests
cover an older exact order surviving eleven possible recent descriptive
matches with the normal ten-row query limit through both service and Express
response paths, punctuation/case exact matching across
order/invoice/payment/movement references, bounded scoped exact predicates,
debounce Enter/Arrow suppression, and out-of-order responses.

**Initial full-suite verification (superseded):** The preceding B3-04 run
reported 48 API failures and five web failures, with the FinancePage jsdom
`window.prompt` / `reason.trim()` unhandled error. Its baseline-name comparison
found the same 48 API and five web failures. See B3-05 for the latest totals,
including skipped tests, and the rerun name comparison.

**Database-verification state at B3-04 (superseded):** At that point, no
isolated disposable database-backed suite had been run. This was a historical
status, not the status after B3-05. The earlier synthetic acceptance-database
snapshots described above remain historical carry-forward evidence; they are
separate from the disposable database used in B3-05.

## B3-05 — Final rejection corrections (LA-08 + LA-10)

**Correction 8 — Search context invalidation:**
`apps/web/src/components/search/GlobalSearch.tsx` now associates each search
snapshot with its trimmed query and an opaque context identity. The identity
changes with the authenticated user, business, security role, effective
permissions, branch memberships, access token, offline state, and selected
branch. Result/error rendering and selectable options require an exact query
and context match; event handlers also recheck the live auth store before
activating a result or quick operation. Earlier-context responses are ignored
by request generation and cannot become visible under the new context.

Regression tests in `apps/web/tests/components/search/GlobalSearch.test.tsx`
cover completed branch-A results followed by an immediate branch-B switch;
Enter, ArrowDown/Enter, and mouse attempts during the transition; removal of
the stale active descendant; account/business switching; and pending old/new
context responses arriving out of order. They also confirm normal selection
after the new context returns results. Existing query-clear, Escape-close,
query-change stale-response, and loading-state tests remain. The focused web
offline/search run passed **99/99 tests across six files**.

**Correction 9 — Deterministic PostgreSQL lease contention:**
`apps/api/tests/integration/sync.postgres.integration.test.ts` now places a
test-only barrier after each of two replay requests has read the same stale
`PROCESSING` row and before either can issue its claim update. The test records
both reads and asserts identical operation/business/branch scope, actor,
status, and stale timestamp before releasing the requests. It then asserts one
new claim/application and that the other request cannot report claim ownership.
The production lease code was not changed; its conditional update still
compares the prior status and `lastAttemptAt`. The test-only delegate wrapper
restores the original Prisma method reference after the concurrent requests.

The five real HTTP/Prisma/PostgreSQL tests passed: `enforces current
applied-replay permission, actor, business and branch before returning the
stored result`; `filters sync GET, list rows and pagination counts by action
permission, actor, business and branch`; `does not claim a PROCESSING
operation while its PostgreSQL lease is active`; `reclaims stale leases
exactly once under concurrent requests and preserves order/invoice
idempotency`; and `prevents duplicate customer creation and retains
rejected/conflicted operations unchanged` (**5/5**).

The suite was run after 37 repository migrations against the new disposable
loopback cluster `la_sync_verify` at `127.0.0.1:63887`, role
`la_verify_admin`. Before fixtures, the live connection identity was checked
for database name, server address, port, role, and the unique temporary data
directory; the guard rejects the known acceptance-cluster path. The temporary
cluster was stopped and its own directory removed after the run. No connection
was made to the earlier synthetic acceptance database, and its records were
not read or changed. The test suite uses synthetic fixtures only; it does not
claim to verify independent PostgreSQL backend PIDs.

**LA-09 status:** LA-09 was independently accepted. This correction preserves
that status and does not reopen its production implementation. LA-01–LA-07
remain protected.

**LA-05 browser/device limitation:** Offline authorization remains fail-closed
after page reload, browser restart, or unverifiable suspension. IndexedDB
pending work is not claimed to survive whole-origin eviction, all browser
failures, or every device failure. The cached application-shell restart test
does not establish durable authenticated offline workspace recovery.

**Current full-suite verification:** API: **48 failed, 1,284 passed, 5
skipped (1,337 total)**; the five skips are the opt-in PostgreSQL test cases
when the full suite is run without the disposable-database flag. Web: **5
failed, 359 passed (364 total)**, plus one existing unhandled FinancePage
`window.prompt` / `reason.trim()` error. Failure-name comparison with the saved
clean-baseline logs found API **48/48** and web **5/5** identical names, with
no new or missing failure names. Neither full suite is green.

Focused API sync/search tests passed **105/105 across four files**. API and web
TypeScript checks passed. Changed-file ESLint passed with zero errors; the
full changed API test set reports only the existing unused-variable warnings
in `sync.routes.test.ts`. `git diff --check` passed with the existing
line-ending warnings.

**Acceptance boundary:** LA-08 and LA-10 remain subject to independent final
reacceptance. This correction record does not self-accept either phase.

## Final independent acceptance update — 2026-11-30

Final independent acceptance has been granted for LA-01 through LA-10. This update supersedes earlier status statements in this document that describe any phase as unaccepted, pending reacceptance, or awaiting formal acceptance. Those statements remain unchanged as historical records of the status at the time each entry was written. The documented LA-05–LA-07 operational and browser/device limitations remain limitations; acceptance does not remove or expand those guarantees.
