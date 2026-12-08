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
  inequality filter adds to the current predicate; SQL cell equality/
  inequality filters replace the current predicate and retain its sort.
  The custom filter action opens the editable filter builder.
- These are independent EX DB implementations, not a pixel-perfect clone
  of Navicat. Existing safety limits, read-only defaults, concurrency
  checks, no-execution-on-copy, and release gates remain in force.
