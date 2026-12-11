# B6 — Redis native management

## First increment: Key browser and conditional batch TTL

- Native SCAN remains bounded, with explicit cursor and in-batch offset continuation. Process at most 500 candidate keys per request and display at most 100 matches. Replay oversized native batches instead of discarding unshown keys; skipped unsupported key encodings remain visible in the scan notice.
- Key type and expiration-state filters: all/six standard types; all/persistent/expiring. TTL zero means expiring, missing keys are not displayed. Continue/previous/first retain the applied pattern, filters and actual selected master, independently of unsubmitted filter changes.
- SCAN is live traversal, not a snapshot: concurrent mutations and topology changes can affect results or repeat keys, and an empty page may have a continuation. This is a per-node scan, not a merged all-cluster view.
- Conditional batch TTL acts on up to 100 explicitly selected keys. Apply to all, only persistent keys, or only expiring keys; positive seconds set expiration and -1 removes expiration. Reject zero, unsupported policies, invalid keys and oversized batches. Main-owned native confirmation reviews the exact key list and policy; existing read-only gating remains.
- One fixed internal single-key Lua script checks PTTL and updates expiration atomically per key, with normal cluster key routing. Never issue cross-slot multi-key mutations. On first failure stop the batch and report changed, unchanged, missing, uncertain and not-run keys separately. A connection timeout may still leave the entire operation outcome uncertain. No automatic retry or cross-key transaction.
- Existing key archive export is protected: with applied type/expiration filters, require explicit selected keys and disable pattern-based export rather than silently widening scope. Existing unfiltered archive behavior remains.
- English and Traditional Chinese labels with existing fallback for other locales.

## Verification

- 38 focused/related unit cases passed; one real-engine case intentionally skipped in the unit invocation.
- 16 cases passed with isolated Redis 7.4.12 and DB_EX_INTEGRATION enabled (new B6 tests and existing real Redis integration suite). Oversized 707-key mock SCAN, sparse/empty filtered pages, exact key validation, per-key partial outcome reporting, native 230-key fixture traversal, conditional TTL and unaffected values/unselected keys verified.
- Three targeted Playwright cases passed on final code: previous SCAN/String CAS, explicit archive pattern, B6 filtered continuation and conditional batch TTL plus selected-only archive protection. A test-only wrong close-button selector was corrected and the three-case suite passed.
- Final typecheck and production build succeeded. Comprehensive final-head CI and release remain outstanding. No master merge.
- Real Cluster/Sentinel integration of the new batch TTL behavior is not claimed; covered by per-key routing design and existing topology code. Future increments: native member editor refinements, memory analysis, command console and topology management.

## Second increment: native value/member editor refinements

- Direct native editor entry from the loaded Key browser. Open directly on the values/members tab; keep raw mutation commands available in a collapsed advanced section.
- Inline editing for Hash field/value, List value, Set member and ZSet member/score. Double-click or use an explicit row action; edits remain local until reviewed native save. Escape/Cancel restores the exact original row. Reuse the existing native binary CAS operations, not decoded grid text or arbitrary commands. Incomplete members cannot be updated/deleted; List changes carry the observed length and exact indexed bytes.
- Stream messages expose ordered field/value details, preserving duplicate fields and exact byte encoding; Stream supports append/delete rather than editing existing messages. New-member draft preparation remains separate from reviewed existing members.
- Member MATCH pagination retains applied scope independently of the unsubmitted pattern. Successful native edits refresh the editor; if the refresh fails, block resubmission until reload. Quick String saves omit TTL and preserve the server expiry; TTL has its own explicit save. Unsaved quick drafts block navigation and can be discarded. Designer state remains mounted across session visibility changes; disconnect guards unsaved Redis drafts and ongoing designer operations.
- New English and Traditional Chinese labels, existing locale fallback. Local drafts are in-memory, not persistent crash-recovery or multi-row staged transactions.

### Second increment verification

- 41 focused/related unit cases passed, one integration case intentionally skipped in that unit invocation.
- 16/16 cases passed with an isolated Redis 7.4.12 fixture (existing native integration and B6 Key management tests). Existing advanced real-driver validation passed: exact binary create/read/write for six types, byte-range CAS and TTL, duplicate-safe List edits, no-clobber member rename, multi-field Stream, stale-entry/ACL protection, bounded pagination. New helper tests cover byte-exact inline edits, truncated originals and ordered Stream fields.
- Seven targeted Playwright cases passed in the initial run; the remaining quick String test had an ambiguous alert selector (Monaco also provides alert elements). Corrected only the selector and reran the eighth case successfully. Typecheck and production build passed.
- Full candidate CI and installer verification remain outstanding. New editor changes have not been independently verified against Cluster or Sentinel.

## Third increment: Redis memory analysis

- Dedicated read-only analysis of the applied pattern, type/expiry filters and one pinned master node. Reuses the bounded native SCAN continuation, including in-batch offset. Requests MEMORY USAGE with SAMPLES 5 only for matching keys, in groups of ten; never fetches entire values or uses KEYS.
- Choose a sample limit of 100, 500, 1000 or 5000 keys. Deduplicate matching key names within one run. Stop between page requests, or when the traversal finishes, the sample limit is reached, 250 page requests are reached or 120 seconds elapse between requests. These are operation budgets, not stored-key limits. A native request already in flight must finish before cancellation can take effect.
- Top 100 keys by reported memory usage, type counts and known-memory subtotals, TTL buckets (persistent, under one hour, one to 24 hours, 24 hours or longer), exact byte sum of known values, duplicate count and explicit unavailable-memory count. ACL denial/unsupported MEMORY USAGE and keys that disappear are marked unavailable rather than zero; unsupported key encodings are excluded and flagged. A failed request leaves the last collected results available for export.
- Report JSON includes applied scope/node, timestamps, sample limit, nested sample count, page count, terminal state, aggregates and ranked top 100 (not an exhaustive export of all sampled names). Open a selected ranked key in the native editor. The result is a live traversal, not a snapshot, random sample or total database/server memory figure. MEMORY USAGE is a native estimate for nested types. No extrapolation across cluster masters.
- New English and Traditional Chinese labels with existing locale fallback.

### Third increment verification

- 39 focused/related unit cases passed, two real-engine cases intentionally skipped in the unit invocation.
- 19/19 cases passed with an isolated Redis 7.4.12 fixture, including native MEMORY USAGE comparison for String, Hash, List, Set, ZSet and Stream, large-key ranking and preservation of values/TTL. Mocked oversized scan tests verify filter scope, bounds, unsupported encoding flag, ACL denial and null reply.
- Four B6 Playwright cases passed, including the new memory report (deduplication, ranking, pinned node, applied filters and JSON export), existing Key filtering/TTL, inline editor and quick String workflow. Typecheck and production build passed.
- Previous candidate's full Verify EX DB failed only in Linux real Electron smoke: the Playwright main-process clipboard object did not expose readText. Windows/macOS packages and comprehensive typecheck/security/integration/UI job passed. Adjusted the smoke assertion to call the existing application clipboard-read bridge, retaining the actual clipboard-content assertion. Node syntax check passed; Linux real Electron smoke itself requires CI re-verification.
- Fresh comprehensive final-head CI and Cluster/Sentinel real-engine memory analysis verification remain outstanding.
- References: https://redis.io/docs/latest/commands/memory-usage/ and https://redis.io/docs/latest/commands/scan/.

## Fourth increment: native Redis command console

- Native single-command CLI-style text input with quoted arguments and supported escapes; retains JSON argv mode and conversion between both formats. This is a controlled argv parser, not a shell or arbitrary redis-cli interpreter. Multi-command input, arbitrary scripts, administrative/transaction/blocking commands and unbounded reads remain prohibited.
- Shared command policy drives both renderer completion and the main-process allowlist. Native command syntax hints and context-aware keyword suggestions; adds bounded HGET/HSTRLEN/HEXISTS/SISMEMBER/ZSCORE reads. Existing legacy command API and its structured previews remain compatible.
- Native reply mode distinguishes text, binary (Base64), safe integers, nil and nested arrays. Reply preview has bounded depth, nodes and bytes; truncated results and integers unavailable at exact precision are explicitly marked. SCAN returns a native cursor/array preview and the default master node identity; this is not a merged Cluster scan or a full redis-cli RESP implementation.
- Console result is independent of the Key browser. Supports text/JSON display, copy and JSON export. Up to 30 recent commands in memory per session, each at most 16 KiB, with recall and clear. History is not written to disk; existing opt-in query-draft recovery remains separate. No automatic retry on writes.
- Read-only commands execute without write confirmation. Write commands require explicit write access and main-owned confirmation of the normalized full argv; SET and destructive commands have visible warnings. Refresh the Key browser after attempting writes. No permission expansion to administrative or arbitrary Lua commands.
- English and Traditional Chinese labels with existing locale fallback.

### Fourth increment verification

- 30 focused/related unit cases passed; three real-engine cases intentionally skipped in the unit invocation.
- 23/23 tests passed with an isolated Redis 7.4.12 fixture, including native quoting, binary/empty/integer/array replies, write gating, bounded previews and prior B6 regressions.
- Five targeted B6 Playwright cases passed: native/JSON conversion, command history and export, guarded write request, Key browser preservation, and prior Key/TTL/editor/memory workflows. Main native dialog argument review is implemented but not re-tested by the mocked browser bridge.
- Final typecheck and production build passed.
- Fresh comprehensive CI and real Cluster/Sentinel console verification remain required. Next: B6 topology/node management.

## Fifth increment: native node topology and replication inspection

- Read-only topology panel uses CLUSTER NODES and CLUSTER INFO from an existing connected master. Shows announced node address, ID, role, upstream master, flags, link state, slot ranges, migration/import markers, slot coverage, missing and overlapping slots, and selected server metrics. Client pool status is displayed separately from server-reported status; absent client connections are not interpreted as failures.
- Observer selection, refresh, node search, issue filtering, node details and JSON export. Browse a ready, matched master directly using the previously applied Key filter; do not dial arbitrary addresses from server metadata. Replicas and failed nodes are not treated as writable scan targets. Retain and label the previous snapshot after a refresh error.
- Standalone and Sentinel show INFO replication from the currently connected data node, including upstream/replica relationships, replication offsets and link state. Sentinel failover is reflected by subsequent refreshes. This is not Sentinel quorum inspection or a cluster-wide synchronized snapshot.
- Parsing and response budgets reject malformed or excessive topology metadata (up to 512 nodes and bounded response/range counts); replication offsets and epochs preserve decimal text. No resharding, node add/remove, manual failover or configuration mutation. Existing transport, read budget and session permission boundaries remain in force.
- English and Traditional Chinese labels with existing locale fallback.

### Fifth increment verification

- 37 focused/related unit cases passed; five opt-in real-engine cases skipped in the unit invocation. Parser coverage includes overlap/gaps, migration markers, IPv6 addresses, replica roles, warning/failure states, invalid input, exact offsets and fixed read-only metadata queries.
- Two real Redis 7.4.12 topology tests passed in an isolated container with three cluster masters and one attached replica, plus a Sentinel primary/replica fixture. Verified all 16,384 slots, actual replica relationships, alternative observer, authenticated proxy routing, cross-slot CRUD/batch TTL, per-node memory samples, native GET replies and primary rediscovery after Sentinel failover without replaying a submitted mutation.
- Six B6 Playwright regression cases passed, including topology details, fault filtering, observer switching, export and selected-master browsing. Final typecheck and production build passed.
- Previous console candidate's full Verify EX DB and macOS ad-hoc validation succeeded. Fresh final-head CI remains required; this is not a release.

## B6 completion boundary

All six planned B6 feature groups have been implemented and locally verified. Cluster and Sentinel data-path integration is now exercised with disposable real fixtures. Destructive topology administration, synchronized full-cluster snapshots and Sentinel quorum monitoring remain outside this increment. Next: B7 data editor refinements.
