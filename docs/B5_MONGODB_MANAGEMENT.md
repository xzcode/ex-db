# B5 — MongoDB native management, first increment

## Implemented

- Estimated native query plans for existing supported single-statement find and aggregate scripts. The main process reconstructs only an allowlisted find or aggregate command, retains exact BSON inputs, and requests MongoDB queryPlanner verbosity. It never requests executionStats or allPlansExecution, and rejects write operations, server-side JavaScript and prohibited nested pipeline stages using the existing policy.
- Visual native plan tree, including winning and rejected branches, index names, collection-scan and sort warnings, raw Extended JSON copy and export. The plan uses the same preview limit as the query; no result or draft is replaced. The native reply is bounded to 1 MiB and the tree to 300 nodes/32 levels. Unrecognized structures remain available in the original plan.
- Independent read-only index statistics dialog on the collection index panel, using the native $indexStats stage. Retains each server/node row, exact access counts and start time; unavailable values are not manufactured. Incomplete results are explicitly marked and not exported as complete.
- Existing collection design, BSON editing, index creation/drop and write guards are unchanged. New strings use English and Traditional Chinese translations, with existing English fallback in other locales.

## Verification (2026-12-11)

- Three focused unit cases and a real isolated MongoDB 8.0.15 integration case passed: exact Int64 filter, index scan, aggregation plan, native index statistics and rejected write stages; fixture documents remained unchanged.
- Application typecheck completed and production assets were generated. Two targeted Playwright B5 UI cases passed, preserving the query result and displaying exact per-node statistics in a read-only session.
- Full candidate CI and release packaging remain outstanding. No master merge or release.
- Advanced index option design, view administration, GridFS and other management capabilities remain separate work.


## Second increment — visual aggregation pipeline designer

- Open from collection Aggregation and native saved-query editors. Blank queries can start with an explicit collection or view selected from loaded metadata. Existing supported aggregate scripts open at their original collection; non-aggregate or invalid scripts are not overwritten.
- Add, edit, duplicate, remove, reorder and enable/disable individual stages; select from the same 33 read-stage types supported by the native execution policy. Stage templates are starting points, not guaranteed valid server queries without configuration.
- Retain a local stage draft until Apply. Apply includes enabled stages only; disabled stages are retained while editing, then omitted from the generated query. Unchanged native queries keep their original text. Modified native queries are emitted as canonical-compatible Extended JSON with the same collection, preserving BSON constructors semantically rather than preserving comments and exact shell spelling.
- Preview the selected stage prefix or the entire enabled pipeline through the existing isolated read path (up to 50 returned documents; existing byte/time limits apply). Preview results remain separate from the original editor results and no write stages or server JavaScript are admitted.
- Stage validation protects duplicate keys, unsupported operators and unsafe raw integers. Long/Decimal wrappers and numeric spelling are preserved. Server-side stage parameter validation remains authoritative.
- New labels use English/Traditional Chinese with existing English fallback for other locales.

### Second increment verification

- 22 focused and related regression unit tests passed (pipeline designer, MongoDB read policy, locales); one integration case intentionally skipped in that unit invocation.
- Nine focused tests passed with isolated MongoDB 8.0.15 enabled, covering both B5 increments, real stage-prefix/full previews, unchanged source documents, exact typed filters, optimizer plans and index usage.
- Four targeted B5 Playwright cases passed, including blank-query creation, exact BSON preview, stage ordering/duplication/removal, disabling, applying and discarding changes.
- Application typecheck and production build succeeded. Local UI dev server emitted a Monaco font allow-list warning because the working directory reuses a symlinked dependency directory; all four functional UI cases passed. Full candidate CI with native dependency installation and packaging remain outstanding.
