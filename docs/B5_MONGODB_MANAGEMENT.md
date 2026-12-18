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
- Remaining unsupported MongoDB administration capabilities are documented by increment below.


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


## Third increment — native index designer

- Create indexes using an ordered field list (1–32 fields), add/remove/reorder, six existing native directions, optional name and explicit default/true/false values for unique, sparse and hidden. TTL, partial filter and collation are editable; common collation locale/strength controls coexist with raw EJSON for advanced options. Existing syntax help and examples remain.
- Preserve compound-key order by constructing a driver Map from the parsed source order. Validate strict JSON with bounded AST traversal, duplicate-key detection, unsafe numeric-token rejection and typed EJSON preservation. Reject unsupported options, unique hashed indexes, combined sparse/partial indexes and invalid TTL definitions. Server-specific restrictions and compatibility remain authoritative.
- Review existing indexes using a complete listIndexes snapshot. The native collMod operation only changes hidden or an already configured TTL interval, rejects _id indexes and no-op/unsupported property changes, uses the existing main-owned write confirmation and checks the snapshot immediately before execution. This is a preflight stale check, not an atomic server-side compare-and-swap. No automatic index drop/rebuild, unique conversion or TTL enable/disable conversion. TTL changes and creation warn about server-driven expiration.
- New labels include English and Traditional Chinese; existing fallback applies to other languages.

### Third increment verification

- 23 focused and related unit tests passed, one real-engine test intentionally skipped in the unit invocation. The existing index-help expectation was updated to include the newly supported collation option.
- 13/13 focused tests passed with isolated MongoDB 8.0.15, including native compound order, collation, partial EJSON Int64, sparse and TTL, hidden/TTL collMod, stale snapshot rejection and write permission/confirmation. Only disposable fixture data was used; its document count and index identities were retained.
- Typecheck and production build succeeded. Four targeted Playwright cases passed (syntax help, index statistics, ordered visual/raw creation and guarded native property changes). Full final-head CI and release packaging remain outstanding.
- References: https://www.mongodb.com/docs/manual/reference/command/collmod/ and https://www.mongodb.com/docs/manual/reference/method/db.collection.createIndex/.


## Fourth increment — MongoDB view management

- Native create, inspect, modify and drop operations, with same-database collection/view sources. New views can be opened from database/category/object menus and the view catalog toolbar. Existing view data stays read-only.
- Reuse the visual aggregation stage designer, raw EJSON editor and bounded isolated preview (50 rows). Preview does not create or modify the view. New views default to simple collation; existing view collation cannot be changed. Native create and collMod preserve exact supported BSON values, with main-process command review and write authorization.
- Existing view mutations verify the complete original metadata snapshot before executing. Drop requires a typed view name in the renderer, native confirmation, an actual view target, and a preflight check for direct viewOn dependents. The snapshot check is not atomic, and indirect dependencies in arbitrary nested pipelines are not enumerated. MongoDB validates native stage parameters, source relationships and cycles.
- Unsupported definitions remain inspectable as raw EJSON. No automatic drop/recreate, view rename, materialized views, or write-producing aggregation stages.
- English and Traditional Chinese labels with the existing fallback architecture.

### Fourth increment verification

- 22 focused/related unit cases passed, one integration case intentionally skipped in that unit run.
- 17/17 B5 focused cases passed with isolated MongoDB 8.0.15: real preview, create, collMod and drop, exact Int64, write authorization, stale definition and source/dependent-view protection; fixture source document count remained unchanged.
- Three targeted Playwright cases passed, including existing catalog/read-only view browsing, visual creation and unsaved preview, and native definition edit/typed-name deletion. The local Vite dev server emitted the existing symlink-related Monaco font warning.
- References: https://www.mongodb.com/docs/manual/core/views/create-view/ and https://www.mongodb.com/docs/manual/core/views/update-view/.
- Application typecheck and production build succeeded. Full final-head CI and release packaging remain outstanding.


## Fifth increment — GridFS file management

- Dedicated GridFS workspace for existing paired buckets. Browse and search filename literally (case-insensitive), page through metadata, select by actual file ID, and inspect/copy the original canonical EJSON. Files and chunks are not exposed as editable records in this workspace.
- Native GridFS streaming upload and download, using main-owned local file dialogs and existing per-window job ownership/cancellation. Upload uses a fresh ObjectId, checks the selected file's identity and size, and never replaces a same-name GridFS file. Read-only sessions may download; uploading and deleting require explicitly enabled write access and main-process confirmation.
- Downloads use a private sibling staging directory, verify the reviewed metadata and expected byte length, and publish without overwriting an existing destination. Empty files are supported. Remote filenames are sanitized only for the local filename suggestion.
- Deletion uses the reviewed file ID and exact metadata preflight, then the driver's native GridFS delete. Filename confirmation in the UI and native confirmation precede deletion. Other same-name files are not targeted. Snapshot checks are not atomic; interrupted uploads can leave chunks or an uncertain outcome, and failed deletes may be partial. No automatic retry or claim of rollback. Cancellation cleanup is best effort.
- Transfer progress reports streamed bytes, not server-committed bytes. One active file job per window. Existing buckets only; no new-bucket creation, whole-bucket drop, metadata editing, orphan repair, checksum verification against a stored server checksum, or unsupported document-valued IDs. The supported list recognizes conventional paired collections; server authorization and driver validation remain authoritative.
- English and Traditional Chinese labels with existing fallback for other languages.

### Fifth increment verification

- 20 focused/related unit tests passed; one integration case intentionally skipped in that run.
- 19/19 B5 focused cases passed with isolated MongoDB 8.0.15. The new real GridFS case covers a 1,048,593-byte multi-chunk payload, SHA-256 equality after download, literal filename search and pagination, same-name file isolation, empty files, stale metadata, write guards, source file identity, rejection of missing bucket pairs, pre-cancelled transfer and no-clobber local publication.
- Two targeted Playwright cases passed: existing classified explorer and dedicated GridFS workflow (read-only download, search/metadata, upload request, progress completion, typed-name deletion). UI uses a mocked bridge; native file dialogs and transfer bytes are verified separately by main-process integration coverage.
- Application typecheck and production build succeeded; local Vite emitted the existing dependency-symlink Monaco font warning.

## B5 completion boundary

All six planned B5 feature groups are implemented and locally verified. Fresh final-head comprehensive CI and release packaging remain required. This is not a claim of complete Navicat parity. Next: B6 Redis native management.
