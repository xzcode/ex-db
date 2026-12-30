# EX DB v1.3.0 — Comparison, recovery, performance and native database review

## What's new (B18–B23)

- **Data and structure comparison:** review exact field differences side by side; distinguish NULL from missing values; retain cross-page selections and reviewed execution scope. Protect against expired synchronization plans, stale targets and dependency mistakes. Inspect individual structure steps and selected deployment SQL.
- **Backup and recovery:** clearer backup history, actual source/target review, cross-connection acknowledgment, scoped MongoDB restore preflight, per-record Redis overwrite settings, isolated SQLite integrity checks and ClickHouse server-job status. A matching file digest is not a successful restore.
- **Database administration:** refine MySQL/MariaDB, MongoDB, Redis and ClickHouse account and permission review. Bind details to the native account identity. Improve activity filtering, maintenance selection and stale event/routine/program-definition protection.
- **Performance:** load Monaco on first use, format BSON previews within a bounded viewport/cache, virtualize large ungrouped object catalogs, and avoid walking collapsed tree branches. In the documented Tokyo Chromium synthetic benchmark (five samples per browser case), the 10,000-object mount median changed from 2,333.2 ms to 87.4 ms, the 100,000-row BSON mount median from 458.7 ms to 55.6 ms, and empty-workspace JS/CSS decoded bytes from 6,817,242 to 3,451,701. These are scoped renderer measurements, not a universal Electron speedup or network benchmark.
- **Desktop experience:** consistent menu placement, focus and tab navigation, compact dialogs and toolbars, cancellation-safe query resizing, improved English/Simplified/Traditional Chinese labels.
- **Native SQL structure review:** searchable fields, indexes and constraints, details and metadata JSON export. PostgreSQL, Oracle and SQL Server have engine-specific catalog implementations; their new read-only review passed real-server tests on development candidate 1.3.0-dev.6. DM, GaussDB and YashanDB expose basic summaries without claiming detailed constraint support. Unavailable view definitions no longer appear as substitute CREATE TABLE scripts.
- **Dependency maintenance:** minimatch 11.0.31 and tar 8.2.3; original dependency audit gates remain enforced.

## Distribution and compatibility

- Twelve supported database identities have engine-specific capability limits. See the [capability matrix](https://github.com/xzcode/ex-db/blob/master/docs/B23_ENGINE_CAPABILITY_MATRIX.md). DM, GaussDB and YashanDB still require authorized real-server acceptance. No new graphical native DDL writer, native backup adapter, or graphical account management is claimed for the six extended SQL adapters.
- Optional on-demand OpenJDK 21 remains available for JDBC use. DM requires a separately installed official vendor driver.
- macOS ARM64 (DMG and ZIP; ad-hoc signed, not notarized), Windows x64 (NSIS; no commercial code-signing certificate), Linux x64 (AppImage and DEB). Verify the platform SHA-256 file. Do not use another platform's installer.
- The application ID and existing profile, encrypted credential and backup formats remain unchanged. Three-platform installation/upgrade from published v1.2.7 is a required release gate.

## Verification and limitations

The version-specific publisher requires all ten acceptance workflows and 57 successful jobs on the exact master release SHA, verifies five installers and three checksum files, and checks the uploaded assets before publishing. Previous release tags and public assets are never overwritten. This document and the source version alone do not establish that a public release exists.

- [B18 comparison](https://github.com/xzcode/ex-db/blob/master/docs/HANDOFF_B18_2026-12-29.md)
- [B19 recovery](https://github.com/xzcode/ex-db/blob/master/docs/HANDOFF_B19_2026-12-30.md)
- [B20 administration](https://github.com/xzcode/ex-db/blob/master/docs/HANDOFF_B20_2026-12-30.md)
- [B21 performance samples](https://github.com/xzcode/ex-db/blob/master/docs/B21_PERFORMANCE_RESULTS_2026-12-30.json)
- [B22 desktop UI](https://github.com/xzcode/ex-db/blob/master/docs/HANDOFF_B22_2026-12-30.md)
- [B23 native review](https://github.com/xzcode/ex-db/blob/master/docs/HANDOFF_B23_2026-12-30.md)

Large custom-group catalogs, fully expanded huge trees, multi-tab memory/long-run desktop RSS, full visual parity, per-field synchronization and further advanced native engine capabilities remain follow-up work.
