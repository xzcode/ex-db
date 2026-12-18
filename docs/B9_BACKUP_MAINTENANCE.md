# B9 — Backup, restore and database maintenance

B8 candidate 1d1c2c9 passed the integrated CI (415 tests passed, 6 skipped in the general test command; MariaDB and ClickHouse opt-in native fixtures passed separately), all 167 UI cases and three-platform packaging. This is development acceptance, not release: five master-only workflows were skipped.

## B9.1 Native logical backups and restore review

- Existing MySQL/MariaDB native tools gain explicit database or selected table/view scope, structure+data / structure-only / data-only, triggers, routines/functions and events for whole-database schema dumps, explicit DROP TABLE flag (off by default in the dialog), and Gzip. Exact table names are passed only after the native option separator. The new MySQL options disable GTID_PURGED output. The old programmatic no-option interface retains its original flags.
- MongoDB archive backup and restore permit an explicit collection or whole database, native Gzip, and retain existing append-only/no-drop restore semantics. No arbitrary command-line flags. No claim of full logical backup for unsupported topologies or external tools.
- SQL Gzip uses streaming local compression/decompression. SQL restore and Mongo restore/import select a regular file, hash it in bounded chunks and display size, SHA-256, compression and target in the main-owned confirmation. Before invoking a write, prepare a private snapshot and compare reviewed content, then run on that copy. A changed file prevents execution. Gzip is recognized by bytes rather than extension. SQL restoration can execute statements affecting other databases or drop objects; only use trusted files. This is file identity review, NOT SQL semantic analysis, a guaranteed restore, or a dry run.
- Native tools still use explicit configured executables and private credentials, no shell, native route/TLS constraints, and atomic non-overwrite publication. Compression and reviewed restore require temporary disk space; SQL Gzip restoration also needs space for decompressed SQL. Single-transaction dumps only provide consistent transactional-table data and must not race DDL. Native privileges remain authoritative.
- Focused option compilation, file-review, existing native MySQL/MongoDB fixture extensions and UI cases added. Fresh final-head CI required.

## Remaining B9 work

2. Engine-native maintenance: implemented below; fresh CI pending.
3. Persistent backup inventory, completion history, checksum verification and restore-from-history: implemented for native logical files; SQLite restore, Redis and ClickHouse follow below.
4. Redis archive management, SQLite restore-as-new-file and ClickHouse backup job improvements: implemented below; fresh CI pending.
5. Recovery workflow: native MongoDB dry-run, remapping and tool availability implemented below.
6. Unified backup/maintenance UI: implemented below. Final cumulative verification remains pending.

B10 remains global UI/shortcuts. Suggested subsequent B11 native workflow gaps, B12 relationship diagrams, B13 automation remain proposals; no scope expansion into new database engines.

## B9.2 Engine-native maintenance

MySQL/MariaDB CHECK/ANALYZE/OPTIMIZE/REPAIR (InnoDB, MyISAM, MariaDB Aria; REPAIR only MyISAM/Aria), SQLite quick/integrity/foreign-key checks, ANALYZE/PRAGMA optimize/VACUUM, and MongoDB ordinary collection validate/full validate/compact without force. Database context menu, explicit object selection and native preview, confirmation for all modes, write unlock for mutations, no open transaction, preflight all targets, per-object native status and stop on failure/uncertainty. Existing timeouts apply and completed server writes cannot be rolled back by cancellation. Per-operation review budget is 100 selected objects. ClickHouse/Redis additions remain B9.4. Added compiler, preflight and real MySQL/MariaDB/SQLite/MongoDB fixtures and UI coverage. Fixed the B9.1 context-menu locator. Fresh CI pending.

## B9.3 Persistent backup center

Encrypted metadata-only history for native SQL/MongoDB backups/restores and SQLite online backups, exact path and streamed SHA-256 before no-clobber publication. Running marker is persisted before work; interrupted tasks become uncertain on restart and are never replayed. Restore history resolves a main-owned record ID and compares stored digest before normal native review/confirmation. Failed restores remain uncertain. Verify reports match/changed/missing/unavailable; removing records never removes files. Engine-filtered center includes search, history details, write unlock and native backup/maintenance entry points. Local history capped at 200 metadata records, not a file size limit. Fresh CI required. B9.4 adds remaining engine-specific recovery.

## B9.4 Engine-specific backup and recovery

- Redis standalone-primary current database: reuse the existing binary DUMP/RESTORE archive pipeline and scoped transport, explicit MATCH, absolute TTL, no-overwrite default or explicitly reviewed replacement. Restore stages a private copy, verifies digest, scans every record and rejects duplicate keys before confirmation, then uses the existing native restore validation. Record read/committed/skipped counts on success and failure; partial/uncertain writes are not retried. SCAN is not a consistent snapshot; modules and non-standalone topologies remain excluded.
- SQLite restore to a new file, from history or chosen standalone SQLite file, refuses live WAL/journal dependencies, verifies exact bytes, checks integrity in a separate read-only utility process and atomically publishes without replacing any existing file or active database. This is not recovery of an arbitrary hot WAL database.
- ClickHouse backup center lists visible authorized disks and server backup job statuses, submits native table backup or restore to a new table, stores native job ID as submitted rather than completed, refreshes same-server history by ID and can prefill restore from completed backup. Restore no longer requires the original table to still exist. Server disk backups are never labeled local SHA-256 files; native server status remains authoritative. No ON CLUSTER or automatic deletion.
- Added SQLite no-clobber/independent snapshot and Redis scope tests and UI coverage. Existing isolated Redis and ClickHouse integration fixtures remain applicable. Fresh cumulative CI required.

## B9.5 Recovery preflight and namespace mapping

MongoDB native --dryRun (check-only, without write unlock) and literal source/target namespace mapping for ordinary databases and collections. Actual reviewed restore runs preflight against the same private verified file first; no fallback skipping a failed preflight. No --drop, arbitrary wildcard variables, system databases or oplog replay. Native dry-run completion does not prove matching namespaces exist or that the restore will succeed. SQL remains trusted-file review; Redis complete archive preflight and partial counts, SQLite independent integrity check and native transport restrictions retained. Added compiler, native compressed-remapping and UI tests. Fixed B9.3/B9.4 TypeScript failure by replacing ES2023 findLastIndex with a reverse walk at the existing target. Reference: https://www.mongodb.com/docs/database-tools/mongorestore/ . Fresh CI required.

## B9.6 Unified management and acceptance

- Backup center for all six engines: one toolbar and database context entry, history search/direction/status filters, digest verification, source/target review, record-detail copy, engine-specific create/restore, ClickHouse native job list/status and maintenance entry. Returning from native dump/restore returns to the center. Explicit cancel disconnects the session; no auto-retry. History retains 200 metadata records, not a backup file size limit, and never deletes underlying files.
- Tool availability checks configured executable paths and known transport compatibility; it does not execute a program, disclose arguments/credentials, or guarantee native version and server privileges. Existing verified TLS/SSH/proxy policy is retained; unsupported URI/discovery and combined TLS routes fail closed.
- B9.1/2 exact head ac0ca8b passed 421 tests (7 general-command skips), 169 UI cases, native SQL/Mongo Gzip restore and MariaDB maintenance fixtures and three-platform packaging. B9.3 and B9.4 initially failed TypeScript because Array.findLastIndex exceeded the existing target library; corrected in B9.5. Added native Mongo preflight/remap, Redis archive inspection and duplicate checks in the existing real fixture, and ClickHouse disk/job catalog and recovery of a removed original table in its existing fixture. Fresh final-head CI required before acceptance. All six implementation groups are present within documented native-engine boundaries; not merged or released.
