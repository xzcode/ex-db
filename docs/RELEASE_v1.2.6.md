# EX DB v1.2.6 — Database workspace, native engines and on-demand Java

## Highlights

- Expand EX DB to **12 database engines**. PostgreSQL, Oracle, SQL Server,
  Dameng DM, Huawei GaussDB and YashanDB now have independent drivers,
  native schemas, table/view browsing, SQL and parameter binding, guarded
  record editing, transactions, compatible file and data transfer, and
  read-only comparison. PostgreSQL, Oracle and SQL Server have real-server
  acceptance. DM, GaussDB and YashanDB integrations are initial support:
  authorized real-server validation remains outstanding. Advanced schema
  design, native backup, account management and automatic comparison
  write-back for these six engines are not part of this release.
  See [B14 capabilities and limitations](B14_DATABASE_ENGINES.md).
- YashanDB detects Java 8+ locally; users can choose to install Eclipse
  Temurin OpenJDK 21 LTS JRE or JDK on demand. Windows x64, macOS arm64
  and Linux x64 have actual download and execution acceptance. Downloads
  require consent and SHA-256 verification, do not change system PATH,
  and are reused from EX DB's private runtime directory. Manage the
  runtime under Preferences / External tools. The official DM driver
  must be installed separately under the vendor's license.
  See [B14.9 Java runtime](B149_JAVA_RUNTIME.md).
- Fix the object-catalog first double-click race when a DDL preview is
  reading: keep the requested table open pending until the preview
  finishes, discard stale requests when selection changes, and reuse
  existing tabs. Single-click inspection remains available. Toolbar
  geometry stays stable when selecting a table.
- Expand native MongoDB and Redis management, data editing, accounts
  and permissions, backup/recovery, configurable shortcuts, server
  activity, data search and MySQL/MariaDB events/procedures across B5–B11.
- Add relational database models and diagrams for MySQL/MariaDB/SQLite,
  saved model documents and reviewed design handoff (B12).
- Add local task scheduling and automation (B13). Scheduled work runs
  only while EX DB is running.
- Update MongoDB driver to 7.10.1 (MongoDB server 4.4+; verified on 7/8),
  preserve SRV trust boundaries and BSON precision, maintain runtime
  dependencies and expose accessible schemas even with a default schema.
  See [release readiness and compatibility](B14_RELEASE_READINESS.md).
- This distribution provides macOS ARM64 (ad-hoc signed, not notarized),
  Windows X64 (no commercial code signature), and Linux X64. The installer
  does not bundle Java or require Node.js on an end user's machine.
  Check the platform SHA-256 file after downloading.

## Further changes

- Add the B13 automation center: ordered backup, SQL, transfer, schema-sync
  and data-sync steps; manual/interval/Cron schedules with IANA time zones;
  saved configuration snapshots, native revision-bound authorization,
  encrypted histories and local notifications. Each run waits for actual
  executor completion. Interrupted or partially committed writes pause and
  revoke the task; missed schedules are skipped without replay. Scheduling
  runs while the application process is open. See [B13 scope and boundaries](B13_AUTOMATION.md).
- Group the main workspace, data browser, result-grid and DDL inspector tools
  into compact SVG controls and keyboard-accessible menus. Preserve direct
  frequent actions, engine/write guards, icon-only preferences and native
  window controls. Narrow layouts retain all actions with both side panels
  open; connection-row icons no longer overflow under CJK fonts. See
  [toolbar details and command locations](WORKSPACE_TOOLBARS.md).
- Preserve the approved EX Brand V2.4 artwork, all pinned platform exports,
  the legacy ICNS and the existing app identity.
- Generate an opaque, edge-to-edge Icon Composer square from the approved
  artwork rather than nesting a pre-rounded, inset PNG inside a second
  background tile. Maintain the aspect ratio and original center design.
- Validate the actual system-resolved macOS icon's artwork scale against
  the new full-bleed layer. The previously published v1.2.5 native evidence
  has a database disk approximately 44.8% of the tile width, versus 54.2%
  in the new reference (ratio 0.83). The acceptance gate rejects that
  inset geometry even when the image has valid color and code signing.
- MySQL and MariaDB table browsing now stages a new record directly in
  the grid, including empty tables. The existing bottom toolbar saves or
  cancels that new row. Tab navigates fields, Enter saves, and Escape cancels.
  No whole-record JSON editor is required for new SQL records.
- Omitted/default, explicit NULL, empty string and typed values remain
  distinct; automatic and generated fields are handled by the actual
  server metadata. BIGINT/DECIMAL remain exact strings, and temporal
  values are validated without a JavaScript Date conversion. Binary and
  geometry values requiring special handling can still be inserted in SQL.
- An explicit single-row insert may use all server defaults; bulk-import
  validation is unchanged. Native write confirmation and the bound SQL
  execution path are retained. Cancelled confirmation and rejected writes
  keep the draft. Recovery of older SQL insert drafts uses the new row.
- MongoDB now uses the same grid insertion workflow, including empty
  collections and arbitrary new fields. Omitted values, explicit null,
  empty strings, BSON value types and auto-generated ObjectId remain
  distinct. The document and tree editors remain available for advanced
  updates. Document duplication opens an inline draft without copying _id.
- MySQL/MariaDB and MongoDB data-cell context menus provide type-appropriate
  changes, exact field copying, three TSV modes, JSON/EJSON and CSV, clipboard
  paste, field export, filter/sort and refresh. Relational menus also provide
  UUID text generation and copy INSERT/UPDATE statements. MongoDB supports
  changing BSON types and removing fields. Binary values can be exported as
  original bytes. Changes are staged and retain the existing write gates.
- Data-grid refinement adds current-page record navigation, rectangular fill,
  data/field search, case-sensitive and incremental search, staged single/all
  replacement, header drag/reorder, column freeze/hide/width and row-height
  settings, field type/comment labels, copy whole-column/row selections,
  single-field sort removal, comparison and typed range filters. Rapid
  contextual filters preserve the prior predicate and sorting.
- Fixed the English locale core-key ordering regression without relaxing
  the locale completeness tests.
- Specialized cell editing adds BSON field-scoped document trees and paged
  nested array grids, exact ENUM/SET choices, direct temporal/JSON editors,
  BSON hex/image editing and file import/export, and script-free static
  HTML preview. SQL binary query results remain read-only.
- Paste as new records adds a reviewed clipboard import with explicit column
  and BSON type mapping, optional headers and NULL/default/missing markers.
  Existing atomic SQL import and confirmed MongoDB write gates remain.
  A possibly partial write blocks retry until the user refreshes.
- MySQL/MariaDB foreign-key record picker uses structured server metadata,
  supports composite tuples and cross-schema references, search, sort and
  paging, and stages linked fields together before saving.
- Current-page data profiling displays null/missing/empty counts, exact
  typed frequencies and numeric extrema. Editor-session history records
  operation status and bounded actual SQL templates without bound values.
- MySQL/MariaDB binary-cell editing and insertion use native bound bytes
  and full-row optimistic checks. Optional raster image thumbnails display
  in SQL and MongoDB grids; binary query results remain read-only.
- MySQL/MariaDB server profiling covers supported scalar fields over the
  current filter or whole table, with counts, distribution, extrema,
  mean and population standard deviation. Existing page profiling remains.
- Data generation for MySQL/MariaDB/MongoDB offers type-aware field rules,
  exact numeric sequences and ranges, UUID/ObjectId, synthetic text and date
  values, and reviewed JSON/EJSON export or confirmed append.
- Data masking offers opt-in field substitution, variance, keyed hashes,
  null/empty, and shuffle for loaded records, with review and export only.
  It never writes to the source database.
- MongoDB server profiling covers the current filter or whole collection,
  including missing/null counts, BSON type distribution, scalar frequencies
  and numeric statistics with explicit exclusions.
- Reusable generation/masking profiles use encrypted, per-object local
  storage and revalidate current metadata. Foreign-key generators preserve
  complete composite tuples with random, unique or cyclic assignment.
- Masking can append reviewed output to an existing different database on
  the same connection, with destination validation and native confirmation.
  Source records, unselected fields, previews and hash keys are not saved
  in rule profiles. No in-place masking or destructive replacement is added.
- Mixed scalar/binary grid changes share a single exact optimistic row
  snapshot and batch save path, including native bytes and NULL/empty
  distinctions. InnoDB edits roll back together on conflict.
- Multi-table generation uses saved recipes and current foreign-key
  metadata to preview parent-before-child batches, preserve generated
  composite keys, and append all selected InnoDB tables transactionally.
- Cross-connection and cross-engine masked transfer supports existing
  MySQL/MariaDB/MongoDB targets, explicit mappings and type conversion,
  a reviewed one-use target preview, physical identity/schema checks and
  native confirmation. The source session can remain read-only; only
  converted masked output is appended through isolated migration endpoints.
- B1 navigation refinement adds encrypted starred connections, engine and
  active-object filters, loaded-catalog search, flatten/collapse, group
  rename, active-tab locate, native table-element subtrees and keyboard
  navigation. See [navigation scope](B1_NAVIGATION.md).
- B2 catalog refinement adds multi-selection, applicable batch menus,
  local object groups, lazy multi-open, selected-object migration,
  MySQL/MariaDB table maintenance/copy, and MongoDB batch collection
  maintenance. See [B2 object management](B2_OBJECT_MANAGEMENT.md).
- B3 native table designer adds field-property linkage, server-aware
  index prefixes/types/comments/visibility and rename, cross-schema FK
  metadata and mapping, InnoDB options, HASH/KEY creation and partition
  metadata, and DDL copy/export. See [B3 designer](B3_TABLE_DESIGNER.md).
- B4 query workspace adds native estimated plans, SQL function hints and
  shortcuts, selection formatting, result names/rename, bounded immutable
  pins, loaded-result profiling, and opt-in read-batch error continuation.
  See [B4 query editor](B4_QUERY_EDITOR.md).
- See [grid editing reference and scope](GRID_EDITING.md).
  SQLite and ClickHouse insertion interfaces are unchanged.
- The macOS native output must pass CI and visual inspection before
  release. Windows and Linux artwork is unchanged.

Normal release and upgrade gates remain in force.
