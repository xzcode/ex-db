# B12 — Database models and relationship diagrams

B12 adds a local database-model workspace for MySQL, MariaDB and SQLite to the
v1.2.6 development candidate. It is separate from the historical M12 migration
milestone. Its entry is **Database models / 数据库模型** in the toolbar, command
palette, database menu and supported table menus. The library and a new model
also work without an open connection.

## Delivered workflow

| Area | Behavior |
| --- | --- |
| Reverse engineering | Page and filter the native table catalog, explicitly select tables, and read their complete structure snapshots. No table-row scan is used. |
| ER canvas | Table cards with fields, types and primary/foreign keys, relationship selection, related-table navigation, dragging, panning, zoom, fit, automatic layout and minimap. |
| Native relationships | Composite keys retain their column order; self references, cycles and references to tables outside the selected model remain visible. SQLite implicit parent keys come from native primary-key metadata. |
| Visual editing | Create tables and edit typed fields, primary keys, indexes and foreign keys; stage supported changes against an existing snapshot, undo staged changes, and review original definitions. |
| Change review | Reuse the existing engine-specific structure compilers. New tables, existing alterations and explicit table-removal proposals appear in a SQL plan with dependency and destructive-change diagnostics. |
| Model files | Save/open/delete independent local models, import/export versioned JSON, and export standalone SVG or PNG. Layout, source definitions and staged changes roundtrip in the model file. |

## Applying a reviewed design

Saving, loading, importing, rearranging and exporting a model do not write to
the database. A reviewed ordinary SQL plan can open as a new, unsaved SQL query.
The query remains unexecuted until the user chooses the normal write workflow.

Existing-table changes can also open the native table designer. That handoff
reads a fresh table snapshot and compares its revision to the model before
staging changes. A changed source requires a fresh reverse engineering pass.
SQLite rebuilds and changes that retain native column definitions use this
guarded designer path: the existing transactional rebuild, dependency checks,
write access and native confirmation remain in charge of execution. Imported
native rebuild SQL is never accepted as the execution snapshot.

After applying a design, reverse engineer the affected tables again to create a
new baseline. Model save and database apply are deliberately separate actions.
The model file does not claim a previewed plan has already executed.

## Storage and portability

Each locally saved model is a separate atomic encrypted file under the existing
application profile's `schema-models` directory. It uses the application's
built-in encryption, with no system keychain or account requirement. The saved
timestamp is an optimistic revision: concurrent windows cannot silently save
over each other's changes. Delete rechecks the revision after native confirmation.

Imported files receive a new local identity. They cannot overwrite an existing
library entry by copying its ID. Model files contain schema definitions,
comments, layout and proposed changes; they do not contain connection profiles,
passwords or table rows. JSON and image exports are portable plain files.

Import validates the complete versioned structure, field types, identifiers,
object depth, finite coordinates, relation metadata and size. Unknown extension
fields, prototype keys, accessors and cyclic values are rejected. SVG output
escapes database-provided text and embeds no scripts, external images or links.
PNG dimensions and encoded size are bounded before native decoding, and the
main process re-encodes the image before saving it.

## Scope and operational boundaries

- Models support MySQL, MariaDB and SQLite `main`. MongoDB, Redis and ClickHouse
  remain available through their existing management workflows.
- Reverse engineering reads ordinary native tables. It does not infer foreign
  keys from data values, automatically scan every table, or invent relationships
  for matching column names. An external reference is shown as an external
  table, not as a complete reverse-engineered target.
- Catalog reads are paged. One model supports up to 200 selected tables, 500
  fields per table and 10,000 fields in total, with an 8 MiB model-file bound.
  An incomplete or oversized read fails explicitly instead of saving a partial
  diagram as complete. Models are saved independently; there is no aggregate
  model-count eviction policy.
- Catalog and reverse reads use disposable authenticated connections. Stop
  cancels that read while preserving the explorer's original session. Active
  transactions block reverse engineering. The complete reverse read has a
  120-second timeout; catalog reads retain the 30-second query timeout.
- Live schemas can change after capture. The model is a structure snapshot,
  and only the native-designer handoff verifies its saved baseline immediately
  before staging. SQL opened for manual review requires the user to check the
  intended target and current schema before execution.
- Unsupported native clauses remain in source definitions for inspection.
  The compiler reports edits it cannot safely represent; it does not replace
  the original table with a simplified reconstruction.
- Native unique-index metadata distinguishes prefix, partial and expression
  indexes from complete parent keys. For SQLite, an index whose column/collation
  compatibility cannot be proven is retained for inspection but is not offered
  as the target of a newly generated foreign key. The plan directs the user to
  review it in the native table designer; existing relationships remain visible.
- PNG generation scales the SVG viewport before decoding to at most 8,192
  pixels per side and 16 million pixels total. The main-process file boundary
  additionally enforces 16 MiB, 16,000 pixels per side and 32 Mi pixels total.
  Large diagrams can be exported as SVG or split into separate models. Canvas
  cards abbreviate long field lists; the model retains the complete definitions.

## Verification

The final worktree passed these checks on 2026-12-16:

- Frontend/main-process typecheck and the production build.
- Focused model, file-storage, native-metadata and adapter suite: **35 passed,
  zero failed, two environment-gated cases**. The two gated service cases were
  then executed successfully by the isolated native harness.
- Real **MySQL 8.4.13, MariaDB 11.4.13 and SQLite**: complete native metadata,
  composite/self/cyclic/cross-database references, actual generated-SQL
  execution, ordinary versus incompatible unique indexes, cancellation of a
  genuinely blocked metadata read, original-session preservation and active
  transaction rejection. Each server invocation passed its four applicable
  cases and skipped only the other server's case.
- **Eight of eight browser scenarios**: selected/paged reverse engineering;
  relationship navigation, drag/zoom/layout/minimap; local save/reopen and
  JSON/SVG/real PNG export; offline typed design and rename propagation;
  unsaved SQL handoff without execution; SQLite staged rebuild and stale-source
  rejection; cancel/transaction guards; English file workflow and PNG scaling
  before decoding. The successful relationship-canvas screenshot was reviewed.

The cumulative CI includes the B12 native harness and all eight browser cases.
Its packaged Electron smoke also exercises the real preload/main-process model
APIs: encrypted model files, native SQLite reverse engineering, actual
JSON/SVG/PNG output, fresh-identity import and model restoration after restart.
Commit-specific cumulative results and three-platform native-package acceptance
are recorded in [PR #29](https://github.com/xzcode/ex-db/pull/29).
No stable-branch merge or release is part of B12.
