# Database grid editing: reference and scope

The v1.2.6 data-grid work follows publicly documented desktop database editor
workflows, with separate SQL and BSON semantics. References reviewed
2026-12-08:

- [Navicat 18 RDBMS Data Editor](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/data_rdbms.html):
  inline record editing, special values, UUID, clipboard ranges, copy
  INSERT/UPDATE, TSV field names/data, single-cell export, filter and sort.
- [Navicat MongoDB Data Editor](https://www.navicat.com/en/products/data-editor-for-mongodb?product=navicat-for-redis):
  grid/tree/JSON views, manual batch apply/discard, specialized cell editors,
  contextual filtering and multi-field sorting.
- [MongoDB BSON types](https://www.mongodb.com/docs/manual/reference/bson-types/),
  [BinData](https://www.mongodb.com/docs/manual/reference/method/BinData/) and
  [Extended JSON v2](https://www.mongodb.com/docs/manual/reference/mongodb-extended-json/):
  BSON type identity, precise canonical values, omitted _id, binary subtype
  1 (Function), 4 (UUID), 5 (MD5), and 128 (User/custom). Code is stored as
  BSON data and is not evaluated by the renderer.
- [MySQL UUID functions](https://dev.mysql.com/doc/refman/8.4/en/miscellaneous-functions.html):
  text UUID and 16-byte binary UUID are different representations. EX DB
  generates client-side random UUID v4 text in 36/32-character form, not
  server UUID() v1. Binary UUID writes are outside this increment.

## Acceptance and intentional differences

- MySQL/MariaDB/MongoDB: one staged insert row, +/save/discard, keyboard
  editing, recovery, explicit native confirmation and normal write policy.
  MongoDB additionally permits a new top-level field in an empty collection.
  A missing field is not NULL. The existing full document/tree editor covers
  complex structures. No changes to SQLite/ClickHouse insertion.
- MongoDB right-click value types include normal scalar/array/document types,
  binary, regex, timestamps, min/max, code and scoped code, UUID/MD5 and
  binary Function/User, with explicit canonical EJSON as an escape hatch.
  Some server versions deprecate selected legacy BSON types. Server and
  driver validation remain authoritative. Existing _id is immutable.
- SQL context operations respect actual column metadata, nullability,
  primary keys and generated columns. Copied UPDATE statements require
  known primary keys. Statements are copied, never executed by the menu.
- Three TSV formats (names, data, both), JSON/EJSON, CSV and multi-cell
  clipboard paste operate on the selected range of the current page.
  Paste that exceeds the loaded range or includes unsupported fields is
  rejected as a whole; it does not silently append more rows.
- Save data operates on one exact, unmodified cell; binary fields export
  raw bytes through a native save dialog. SQL JSON/statement copying uses
  server snapshots; pending edits must be resolved first.
- Sort uses existing multi-field sorting. A MongoDB contextual equality/
  inequality filter adds to the current predicate; SQL cell comparison filters
  now add to the complete current predicate,
  including OR groups and raw parameterized filters, retaining existing sort.
  The custom filter action opens the editable filter builder.
- These are independent EX DB implementations, not a pixel-perfect clone
  of Navicat. Existing safety limits, read-only defaults, concurrency
  checks, no-execution-on-copy, and release gates remain in force.

## Further data-editor refinement (Navicat 18)

References checked against the current [RDBMS Data Editor manual](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/data_rdbms.html) and [MongoDB Data Editor feature description](https://www.navicat.com/en/products/data-editor-for-mongodb):

- Select a row via its number or a rectangular cell range; stage a uniform
  value using Fill selection or typing into a multi-cell selection. A mixed
  or noneditable range is rejected rather than partially written.
- Current-page first/previous/next/last record and direct record navigation.
  Ctrl/Cmd+F and F3 open/find; Shift+F3 moves backwards. Search fields or
  exact current-page data, optionally match case, highlight all, or enable
  incremental search. Replace one match or stage all matches.
- Drag column names to reorder columns within their pinned/unpinned group.
  Header menu supports select/copy column, freeze/unfreeze, hide/show,
  numeric width and row-height settings, and type/comment labels. Layout
  settings are scoped to the existing per-object browse profile.
- Single-field sort removal retains all other sort rules. Context comparison,
  NULL and MongoDB exists/missing filters append a new condition without
  discarding the current predicate or coercing canonical BSON values.
  The visual builder provides between/not-between with exactly two typed
  endpoints. All SQL still passes the existing query policy and bound
  parameter validation.
- Ctrl/Cmd+N, Ctrl/Cmd+Delete and F5 on the data grid use the existing
  guarded insert, delete and refresh paths.

Still pending: append clipboard rows as new staged records, specialized
embedded document/array sub-grids, foreign-key value selection, and session
data-editor command history. No server raw-expression execution or automatic
save on row changes has been enabled. New UI strings have English and
Traditional Chinese translations; other locales retain the existing English
fallback for new strings.
