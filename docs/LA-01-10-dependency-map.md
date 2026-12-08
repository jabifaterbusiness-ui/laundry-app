# LaundryAngel Next 10 dependency map

This map reflects the approved ten workstreams and their dependencies. LA-01
and LA-02 are **Credential Security** and **Authorization & Audit Integrity**.
LA-03 and LA-04 cover inactivity protection and shared-device/session security.

## Dependency overview

```text
LA-01 Credential Security ──> LA-02 Authorization & Audit Integrity
                                      ├─> LA-03 Inactivity Protection
                                      │       └─> LA-04 Shared Device & Session Security
                                      │               └─> LA-05 48-Hour Offline Resilience
                                      │                       └─> LA-06 Offline Duration Management
                                      │                               └─> LA-07 Offline Order & Invoice Reconciliation
                                      │                                       └─> LA-09 Offline Sync, Conflict & Recovery
                                      └─> LA-08 Universal Reference & Alias Search

LA-02 through LA-09 ──> LA-10 Security, Regression & Acceptance Testing
```

The server remains authoritative for order numbering and invoice creation
during offline reconciliation. This is a dependency map, not a release
schedule. Existing partial implementations should be extended without
replacing their established contracts.

## LA-01 — Credential Security

**Scope:** Protect credential values throughout their browser, HTTP, logging,
audit, and account-management lifecycles. This includes login, registration,
setup, password changes and resets, staff credentials, and encrypted backup
passwords. Keep credential values out of logs and audit metadata.

**Current implementation:** Password hashing and verification live in
`apps/api/src/modules/auth/`; browser auth state is in-memory in
`apps/web/src/state/auth-store.ts`. LA-01 changes are isolated to the
`laundry-app-next10` worktree. The separate Email + Cloud Backup checkout is
not part of this work.

**Dependencies:** This is a foundation for LA-02 authorization decisions and
LA-03 inactivity and LA-04 session behavior. Keep existing API and token
contracts.

## LA-02 — Authorization & Audit Integrity

**Scope:** Enforce server-side role, permission, tenant, and branch boundaries;
record security-relevant actions with trustworthy, sanitized audit metadata.

**Current implementation:** Role checks are in `middleware/rbac.ts`, business
context and branch membership are validated per request, fine-grained
permissions are in `middleware/permissions.ts` and `modules/permissions/`, and
tenant scoping is centralized in `lib/tenant-scope.ts`. Audit writes use
`lib/audit.ts` and its recursive metadata sanitizer. Offline replay checks
permissions again on the server.

**Dependencies:** LA-02 depends on LA-01 credential boundaries and provides
the authorization context used by LA-03 through LA-10.

## LA-03 — Inactivity Protection

**Scope:** Warn users before an inactivity timeout and clear the local session
through the established logout path without introducing competing token
refresh behavior.

**Current implementation:** `apps/web/src/components/layout/AppShell.tsx`
shows a warning after 13 minutes of inactivity and clears the local session
after 15 minutes. Keyboard, mouse, touch, pointer, and application interaction
events reset the timers; route and authenticated-context changes restart
them. Logout clears the in-memory auth store immediately and, when online,
attempts revocation through the existing `/auth/logout` endpoint. Offline
logout preserves queued operations and recoverable business work. No competing
token-refresh mechanism was added.

**Dependencies:** LA-03 builds on LA-01 and LA-02. It must preserve offline
business work and use the existing session-clearing behavior.

## LA-04 — Shared Device & Session Security

**Current implementation:** The browser keeps tokens in the in-memory Zustand
auth store, and offline workspaces remain scoped by business, user, and branch.
Offline replay selects operations for the authenticated actor and verifies
their business and branch context before sending. The sync API also compares
the stored `actorUserId` with the authenticated user and rejects replay by a
different actor. Logout and account switching preserve pending operations.
The server stores hashed refresh tokens and supports rotation and revocation.

**Dependencies:** LA-04 builds on LA-01 through LA-03. Preserve pending work
on logout and account switching; require the original actor to authenticate
before replay. Do not persist tokens to local storage as a shortcut.

## LA-05 — 48-Hour Offline Resilience

**Current implementation:** `apps/web/src/lib/offline-sync-queue.ts` stores
offline operations in IndexedDB through `idb`. Entries include business,
branch, actor, operation ID, payload version, status, retry information, and
timestamps. LA-05 uses conditional offline authorization: a signed,
device-bound grant has a maximum 48-hour lifetime, but access is allowed only
while expiry remains verifiable in the issuing page session. After reload,
restart, or unverifiable suspension it fails closed and requires the existing
online sign-in/renewal flow; no trusted-clock guarantee across shutdown is
claimed. Grant expiry does not delete pending work. Reauthentication alone
does not replay the queue: the user explicitly requests sync, current
user/business/branch access is revalidated, and server authorization is checked
during replay. Local grant storage is password-protected, workspace snapshots
are encrypted and scoped by user/business/branch, and offline use is limited
to the supported order workspace. The separate subscription-payment queue was
not changed. Policy and limitations are recorded in
`docs/LA-05-07-corrections.md`. The PWA worker precaches the HTML shell and
static build assets only; a fresh Chrome profile confirmed registration,
activation, and cached `/login` loading after a full browser-process restart
with network emulation offline. No authenticated API response is cached.
Review-required entries stay held until the original actor explicitly asks
for recovery and the server confirms the same operation is still pending and
eligible. Offline authorization remains fail-closed after restart.


**Dependencies:** Reuse established IndexedDB stores and queue APIs. Offline
data is not proof of identity or authorization. LA-05 feeds LA-06, LA-07, and
LA-09; avoid overlap with backup storage and schema work.

## LA-06 — Offline Duration Management

**Current implementation:** The order queue applies bounded exponential retry
with jitter and retains unresolved entries for explicit review. Pending
entries at least 48 hours old are held as conflicts rather than silently
deleted or replayed. The status panel exposes unresolved work to its original
actor and supports recovery export plus explicit online sync after
user/business/branch revalidation. Review-required entries are not reset
locally before server admission confirms eligibility; already-applied work is
queried through the idempotent replay endpoint. An actor-scoped localStorage marker
can surface an empty/recreated IndexedDB queue when that marker survives;
whole-origin eviction cannot be detected or recovered. Encrypted order
workspace snapshots now also have scope-specific recovery markers, so a
missing snapshot is reported while its marker remains. Whole-origin eviction
still removes the marker and cannot be detected or recovered. Queue payload
retention and the limits of browser-local aging remain documented in
`docs/LA-05-07-corrections.md`.

**Dependencies:** LA-06 depends on LA-02 authorization and LA-05 resilience.
Define expiry and recovery behavior before changing queue retention. It
precedes LA-07 reconciliation.

## LA-07 — Offline Order & Invoice Reconciliation

**Current implementation:** The server order transaction calculates totals,
allocates the canonical order number, and creates the related invoice when
applicable. Offline client operations and server sync validation/replay are
implemented in separate web and API modules. The browser admission/replay path
uses a stable client operation ID associated with the server UUID; server
replay is idempotent and creates the order and invoice transactionally.
Order and sync routers re-check current user and business activity before
protected order operations and replay; offline clients learn of revocation
only after reconnecting. Local browser/API/database evidence for response loss, concurrent
processing, idempotency conflict, and tenant/branch scoping is recorded in
`docs/LA-05-07-corrections.md`. Explicit recovery now returns its resulting
queue status to the manager; an applied result remains visible to the user and
refreshes the existing Orders query. Rejected work stays visible and
exportable. The authenticated local recovery evidence and remaining baseline
and database-verification limits are recorded in that correction log; no phase
is marked accepted here.

**Dependencies:** LA-07 depends on LA-02, LA-05, and LA-06. Preserve
server-side pricing, numbering, invoice creation, and transaction boundaries.
Use stable client operation IDs and avoid duplicate side effects on retry.

## LA-08 — Universal Reference & Alias Search

**Current implementation:** The existing `/api/v1/search` endpoint and web
combobox now cover customers, orders, invoices, payments/refunds, branches,
services, inventory items, and inventory movements. Per-category server
permission checks, business scoping, selected-branch scoping, assigned-branch
scoping, query length/result caps, exact/prefix/partial ranking, phone
normalization, and punctuation-tolerant reference matching use existing
schema fields. Exact reference candidates are retrieved separately with
bounded, business/branch-scoped equality queries before merging with capped
descriptive and partial candidates. The web combobox is keyboard accessible,
debounced, responsive through the existing top-bar rules, clears prior-query
results immediately, and ignores stale responses. No alternate phone or alias field/model exists, so
alias matching is unsupported and no fabricated alias or schema migration was
introduced. Search changes and test results are recorded below.

**Dependencies:** LA-08 builds on LA-02 authorization. Define alias sources,
normalization, and collision rules before considering schema changes. Preserve
canonical order and invoice references.

## LA-09 — Offline Sync, Conflict & Recovery

**Current implementation:** The browser queue tracks pending, processing,
applied, conflict, rejected, and failed operations. Replay policy lives in
`apps/web/src/lib/offline-sync-replay.ts`; server admission and replay logic
is in `apps/api/src/modules/sync/`. Existing queue/replay and authenticated
browser acceptance evidence from `docs/LA-05-07-corrections.md` is retained.
This batch reran replay, ownership, retry, stale-processing, UI recovery, and
Orders refresh regression tests; no new LA-09 production defect was found, so
no sync production code was changed. Browser whole-origin eviction and
cross-device queue sharing remain unsupported; device shutdown clock
continuity is not claimed. The accepted final synthetic-database snapshot is
user-provided prior acceptance evidence; this batch did not reconnect to the
database or change records.

**Dependencies:** LA-09 depends on LA-02, LA-04, LA-05, LA-06, and LA-07.
Preserve actor ownership, stable client operation IDs, payload versions,
idempotency, explicit conflict/retry states, and server-side permission checks.

## LA-10 — Security, Regression & Acceptance Testing

**Current implementation:** Existing unit and integration tests cover
authorization, audit, search, offline queues, sync, orders, and invoices.
Focused LA-08 search and LA-09 sync regressions were executed in this batch;
full web/API suites, type checks, changed-file lint, builds and whitespace
checks are recorded in the final verification entry below. Formal acceptance
remains an independent decision.

**Dependencies:** LA-10 gates completion of LA-02 through LA-09. Compare full
suite failures with the established clean baseline and preserve payment,
subscription, refund, backup, and reporting behavior.

## Worktree boundary

- The isolated `laundry-app-next10` checkout is based on clean `main` commit
  `f9781963`.
- The separate Email + Cloud Backup checkout is outside this review. Do not
  copy or overwrite its files; compare shared paths before any later
  reconciliation.
- No auth controller, schema, backup service, production data, deployment
  configuration, commit, push, merge, or deployment changes are in scope.

## LA-08–LA-10 final correction record

### B3-01 — Extend global search safely

**Requirement:** Search existing operational references consistently without
weakening tenant, branch, or module permissions.

**Files:** `apps/api/src/modules/search/search.service.ts`,
`apps/web/src/lib/search-api.ts`,
`apps/web/src/components/search/GlobalSearch.tsx`, and their unit/component
tests.

**Correction:** Expanded the existing search endpoint across existing
customer/order/invoice/payment/refund/branch/service/inventory fields. Search
uses current `hasPermission` checks for each module; all queries are bounded
by authenticated business, selected branch, or assigned branch as appropriate.
Names and text use case-insensitive matching; identifier punctuation and
spacing can be varied without changing stored references; phone searches use
the existing normalized phone field. Exact references rank above prefixes and
partials, and combined results are capped by the validated limit. No aliases
or alternate phone values are stored in the current schema. No schema,
migration, API route, or dependency changes were needed.

**Tests:** API search unit and route tests: 21 passed. Web GlobalSearch tests:
12 passed, including exact ranking/limit, scope/permission query assertions,
accessible combobox keyboard selection, and stale response suppression.

**Limitations:** No database query-plan/representative production-volume
benchmark was run. Existing indexes support tenant, branch, phone and name
lookups, but contains searches may require further measurement on large
datasets. Alias search is unsupported because no alias data exists.

### B3-02 — Verify accepted offline synchronization and recovery

**Requirement:** Confirm current queue/replay state handling, original actor
ownership, explicit recovery, retry, and order refresh without rebuilding
accepted LA-05–LA-07 behavior.

**Files changed:** None in LA-09 production code; existing browser/API tests
were rerun. Existing accepted browser and synthetic-database evidence remains
in `docs/LA-05-07-corrections.md`.

**Verification:** API sync service/route suites passed 70 tests (47 unit and
23 integration). Web offline queue, replay, manager, status panel, workspace
persistence, and Orders regression suites passed 78 tests. Tests exercise
bounded retries/backoff, review-required age handling, stale processing,
idempotent applied response, original-actor checks, current authorization,
explicit replay only, retained conflict/rejection work, recovery UI, and
Orders refresh.

**Evidence boundary:** The final accepted synthetic-database snapshot (29
sync operations, 21 orders/invoices, two successful recovery orders with
invoices, one rejected operation with null result/no resulting order or
invoice, and preserved pending work) was supplied as accepted baseline in the
assignment. It was not independently queried during this batch. Whole-origin
browser eviction, actual OS shutdown clock continuity, and general
multi-device queue synchronization remain unsupported or untested; no such
guarantees are claimed.

### B3-03 — Targeted final security/regression checks

**Requirement:** Verify the new search boundary and rerun LA-09-sensitive
regressions without reopening accepted security work.

**Verification:** The search integration tests make real requests through
the configured Express app, verify authenticated branch membership, denied
permissions issue no category queries, and assert business/branch predicates.
The complete results contain summaries only and no counts/autocomplete
side-channel. LA-09 suites above verify original actor and server
authorization. Full web suite: 5 failed, 344 passed (349 tests) and 1
unhandled FinancePage error. The five failure names were the known FinancePage
and SubscriptionPage baseline failures; two additional passing search tests
account for the total increasing by two over the historical 5-failed/342-pass
run. Full API suite: 48 failed, 1,270 passed (1,318 tests), matching the
historical 48 failures; the established baseline comparison recorded the same
failure names. The failure details concern existing quick-operation reason
inputs, receipts projections, subscription tests, and related unrelated
modules. New search and LA-09 focused suites passed. No failures were repaired
outside this assignment.

API and web TypeScript checks passed. API TypeScript build passed. The normal
web build script completed `tsc -b` but Vite config loading was blocked by the
local esbuild ancestor-directory access denial; an equivalent temporary
external config using the existing React and PWA plugins completed the web
production build. It emitted the existing >500 kB chunk warning. Changed-file
API/web ESLint checks passed. Full test suites were run with temporary Vitest
configs outside the repository because the checked-in Vite config has the
same local access restriction. These results are not green full suites.

Existing LA-01–LA-07 production implementation, payments, subscription
processing, refunds, backup, offline subscription-payment queue, schema,
database, and deployment configuration were not changed in this batch.

**Status:** This is a correction and verification record, not formal
independent acceptance.

## Final independent-review correction record (LA-08–LA-10)

The five independent-review findings were addressed in this correction pass: applied replay current-permission enforcement; actor/category-aware sync reads; ordered reference matching; keyboard selection matching visible order; and explicit PROCESSING recovery using the server lease endpoint. Exact files, root causes, tests and verification outcomes are recorded at the end of `docs/LA-05-07-corrections.md`.

Focused suites pass (API 131/131; web 76/76). Full suites remain non-green: API 48 failures/1,280 passes and web 5 failures/352 passes plus one known FinancePage unhandled prompt error. Saved baseline comparison found the same failure names and no new failure names. API/web TypeScript checks and API build passed. Standard web Vite build remains blocked by local esbuild ancestor-directory access; an equivalent temporary config build to the OS temp directory passed with a chunk-size warning.

No fresh database inspection was made. The previously supplied SQL snapshot remains carried-forward evidence. This correction record is not independent acceptance; LA-08–LA-10 remain pending reacceptance review.

## Final independent acceptance update — 2026-11-30

Final independent acceptance has been granted for LA-01 through LA-10. This update supersedes earlier status statements in this document that describe any phase as unaccepted, pending reacceptance, or awaiting formal acceptance. Those statements remain unchanged as historical records of the status at the time each entry was written. The documented LA-05–LA-07 operational and browser/device limitations remain limitations; acceptance does not remove or expand those guarantees.
