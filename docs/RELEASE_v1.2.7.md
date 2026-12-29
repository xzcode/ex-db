# EX DB v1.2.7 — Refined desktop workflows and safer operations

## What's new (B15–B17)

- More consistent compact toolbars, navigation, active tabs, menus and keyboard focus in the database workspace, query editor, data grid and object inspectors. Light/dark themes and narrow-window layouts are supported.
- Preserve selections and search when refreshing a catalog. Keep the first double-click opening the table even if a definition preview is still loading. Scope delayed preview, clipboard and export results to the correct object and session.
- Improve table designers: stable field identity after reordering or deletion, searchable fields, index-name drafts, and guarded connection settings. Preserve exact numeric text in JSON/BSON and protect uncommitted edits.
- Improve row and field editing, query history, parameter drafts, result snapshots and staged save/cancel; identical values do not count as pending edits.
- File import/export: clear invalid previews, require complete field metadata, offer mapping by name/position, reject duplicate targets, distinguish preview samples from full-file import and matching export scope, and prevent duplicate cancellation.
- Data transfer: preserve configuration across tabs, show source/target summaries and review steps, reject stale plans and lossy numeric values, and associate progress with the correct task.
- Update mysql2 to 3.25.0 and the development-only Axios dependency to 1.22.0. Retain dependency audit and real-server verification gates.

## Distribution and compatibility

- Twelve database engine identities remain available within their documented capabilities. PostgreSQL, Oracle and SQL Server have real-server acceptance; Dameng DM, Huawei GaussDB and YashanDB still require authorized real-server acceptance. No new advanced commercial-engine schema designer, automatic write-back or native backup capability is claimed.
- On-demand OpenJDK 21 JRE/JDK installation remains opt-in, with SHA-256 verification and a private reusable runtime directory.
- macOS ARM64 (ad-hoc signed, not notarized), Windows x64 (no commercial signing certificate), Linux x64 (AppImage and DEB). Check platform SHA-256 files after downloading.
- The application ID, encrypted profiles, backup formats and Linux package identity remain unchanged. Upgrade from v1.2.6 is part of the three-platform release gate.

See the [B15 handoff](https://github.com/xzcode/ex-db/blob/master/docs/HANDOFF_B15_2026-12-21.md), [B16 handoff](https://github.com/xzcode/ex-db/blob/master/docs/HANDOFF_B16_2026-12-21.md), [B17 handoff](https://github.com/xzcode/ex-db/blob/master/docs/HANDOFF_B17_2026-12-29.md) and [B14 capabilities](https://github.com/xzcode/ex-db/blob/master/docs/B14_DATABASE_ENGINES.md).

The publisher requires all ten acceptance workflows (57 jobs) on the exact release commit and verifies all five installers and three checksum files before publication. Previous release tags and assets remain unchanged.
