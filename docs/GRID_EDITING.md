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

## Specialized cell editors and clipboard append (Navicat 18)

Official references rechecked: [RDBMS Data Editor: special types and paste](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/data_rdbms.html),
[MongoDB Data Editor: tree, specialized cell editors](https://www.navicat.com/en/products/data-editor-for-mongodb),
and [RDBMS Data Editor: specialized cell editors](https://www.navicat.com/en/products/data-editor-for-rdbms).

- Double-click a BSON document/array/binary cell or use its field editor.
  Document trees are scoped to the selected cell; nested arrays have a
  paged sub-grid with typed add, update, remove and reorder operations.
  Original document identity and untouched canonical BSON types are retained.
  All modifications are staged before the existing optimistic batch write.
- MySQL/MariaDB ENUM and SET choices come from the actual server declaration.
  They preserve case and escaping; SET values follow the declared order.
  Dedicated editors work for existing cells and the new-record draft.
  Temporal and JSON cells also have direct specialized editor entry points.
- MongoDB binary fields support hex editing, local file selection, raw-byte
  export and raster image preview; uploads are limited to 512 KiB and the
  binary subtype is preserved. UUID/MD5 lengths are checked. SQL binary
  query results remain exact read-only previews/export. Table browsing now
  uses a separate binary editing path described below.
- HTML preview renders a static, allowlisted fragment. Scripts, active
  elements, navigation and external resources are blocked; existing CSP
  is unchanged. This is not a general web browser or a remote HTML loader.
- Paste as new records is an explicit alternative to replacing selected
  cells. The dialog accepts tab-separated rows from the clipboard or manual
  input, optional headers, editable source/target mapping, MongoDB types
  and opt-in markers for NULL (backslash-N) and default/missing (backslash-D).
  Positional mapping excludes automatic/generated fields and respects the
  visible column order. It previews the first 50 of at most 500 records,
  validates the entire batch before invoking existing confirmed import
  operations, and blocks retries after a possible partial write. SQL
  batch append retains existing InnoDB atomic-import requirements.

## Foreign-key lookup, column profiling and editor history

References: [Navicat 18 RDBMS Data Editor](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/data_rdbms.html) and [Navicat Premium data editor features](https://www.navicat.com/en/products/data-editor-for-rdbms?product=navicat-premium).
- MySQL/MariaDB foreign-key lookup uses structured metadata from
  information_schema, including cross-schema references and composite keys.
  Double-click or use the cell menu to browse the reference table. Filter
  by field, paginate, sort, and show/hide additional columns. The chosen
  tuple is validated and staged in its entirety; read-only or immutable
  fields permit preview only. Selection never writes directly. The database
  remains authoritative about reference validity and concurrent changes.
- Data profiling works on the currently loaded records (not the entire
  table). It distinguishes NULL, missing, empty-string and unavailable
  values, displays exact typed distinct/unique counts, frequencies and
  exact numeric min/max where possible. It does not use server collation
  or claim server-side aggregate semantics. Top 30 frequencies are shown.
- Current editor history records supported browse and write operations
  with time, status, duration and affected rows. MySQL/MariaDB successful
  responses carry bounded SQL templates observed at the driver boundary,
  without bound parameter values. MongoDB history records operation
  metadata, not invented SQL. Failed operations without a trace display
  their status/error. History is in memory only and can be searched,
  filtered, copied or cleared; it is not a durable audit log.

## SQL binary cell editing, image thumbnails and server profiling

References rechecked: [Navicat 18 RDBMS Data Editor](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/data_rdbms.html),
[Data Profiling](https://help.navicat.com/hc/en-us/articles/46711325532697-How-to-use-the-Data-Profiling-feature-to-analyze-data)
and [MySQL binary casting rules](https://dev.mysql.com/doc/refman/8.4/en/cast-functions.html).

- MySQL/MariaDB BLOB-family, BINARY and VARBINARY columns support dedicated
  hex editing, local binary/image import, original-byte export and explicit
  NULL versus zero-length values. New-row drafts also support binary fields.
  The backend binds actual Buffer parameters, checks column capacity and
  exact fixed-length values, and compares the complete original row,
  including every original binary byte, before updating. A primary key,
  complete bounded original, writable base table and explicit write
  confirmation are required. Existing query results remain read-only for
  binary edits. Existing preview and payload limits remain; binary and ordinary edits now share the mixed-row staging path described below.
- Optional image thumbnails for exact SQL binary and BSON binary cells.
  The per-object grid layout stores the preference; raster data URLs are
  used without fetching remote images or rendering SVG/HTML.
- MySQL/MariaDB profiling adds explicit current-filter and whole-table
  modes. The server executes bound, read-only aggregation queries rather
  than transferring all rows. Counts, distinct/unique values, empty
  strings, extrema, mean, population standard deviation and top 30
  frequencies are available for supported scalar field types. Text groups
  use server collation; displayed labels can be shortened. Numeric counts
  are transported as exact strings. Average/standard deviation follow
  server numeric semantics. Large scans remain subject to the existing
  operation timeout; nontransactional tables and weaker transaction
  isolation may change between queries. The current-page mode remains
  available, including MongoDB's type-sensitive and missing-value counts.
  Full-table MongoDB profiling and non-scalar SQL profiling are not yet
  implemented.

## Data generation, masking and MongoDB server profiling

Official references: [Navicat 18 RDBMS Data Editor](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/data_rdbms.html),
[Navicat 18 masking techniques](https://help.navicat.com/hc/en-us/articles/64246541384857-Which-masking-techniques-are-available-in-Navicat),
[Navicat data masking walkthrough](https://www.navicat.com/en/company/aboutus/blog/4008-data-masking-in-navicat-18-safer-dev-and-test-environments),
and [MongoDB aggregation facets](https://www.mongodb.com/docs/manual/reference/operator/aggregation/facet/).

- Data Generation opens from the current MySQL/MariaDB table or MongoDB
  collection. Configure each field using compatible generators: constant,
  sequence, random integer/decimal, a value list, text prefix with sequence,
  UUID, synthetic name/email, random date, Boolean or ObjectId, as applicable.
  SQL field lengths, integer bounds, decimal precision, ENUM/SET declarations,
  defaults and generated columns are checked; MongoDB keeps explicit BSON
  types, null and omitted fields, and supports adding a field to the draft.
  Preview generates the entire bounded batch and freezes it for JSON/EJSON
  export or confirmed append. It never clears or replaces existing rows.
  SQL append uses the existing transactional import path; MongoDB uses
  ordered insertion and disables blind retries after uncertain/partial writes.
  Read-only sessions can preview and export but cannot append.
- Data Masking processes up to 500 currently loaded records. Omit is the
  default for every field. Explicit rules support substitution, numeric/date
  variance, keyed HMAC-SHA256, NULL/empty, random shuffling, and explicitly
  keeping the original. Hashes and replacements are consistent within one
  preview; the HMAC key is newly generated for each preview and never exported.
  Unknown/truncated values cannot silently become source data. The output
  is reviewed and exported as JSON/EJSON only: no source writes, no automatic
  copying of unselected fields. Some rules deliberately change a field's type;
  this output is not guaranteed to match the original schema. Variance
  currently supports plain exact decimal strings and date/day offsets; it
  rejects unsupported/out-of-range values. Shuffling and perturbation are not
  anonymization, and keeping original fields can disclose sensitive data.
- MongoDB profiling now has current-filter and entire-collection scopes.
  It operates on an original top-level field (ignoring browse projection),
  uses a single read-only aggregation with bounded facets, and distinguishes
  missing, null, empty, and present values. It includes a BSON type
  distribution and numeric-only extrema, mean and population standard
  deviation; frequencies and distinct/unique counts are type-sensitive for
  supported scalar values. Complex types and strings longer than 4096 UTF-8
  bytes are counted in quality/type statistics but excluded from frequency
  and distinct calculations, with the exclusion count displayed explicitly.
  Native aggregation limits and the 30-second operation timeout still apply;
  no server-side JavaScript or write stages are introduced.

## Reusable generation/masking profiles and destination append

References: [Navicat 18 data editor profiles](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/data_rdbms.html),
[Navicat masking transfer guide](https://help.navicat.com/hc/en-us/articles/64247211774873-How-do-I-mask-data-while-transferring-it-to-another-database),
and [Navicat masking workflow](https://www.navicat.com/en/company/aboutus/blog/4008-data-masking-in-navicat-18-safer-dev-and-test-environments).

- Generation and masking dialogs can save named profiles, load, update, or
  delete them. The existing encrypted local profile storage isolates recipes
  by saved connection, database engine, database, object, and tool. Profiles
  contain only explicitly configured rules, field types, generation counts
  and selected foreign-key constraint names/modes. They exclude previews,
  retrieved parent records, original rows, hash secrets and transfer targets.
  On load, current SQL schema metadata takes precedence; incompatible
  fields/rules or missing foreign-key constraints are rejected. New fields
  in masking profiles remain omitted until the user explicitly selects them.
- MySQL/MariaDB generation supports foreign-key rules derived from current
  reference metadata. Read up to 500 available parent rows per reference,
  deduplicate exact non-null scalar tuples and preserve every column of a
  composite key together. Choose random, no-repeat or ordered-cycle
  assignment. Reject overlapping rules, insufficient unique records and
  incomplete or incompatible values. Parent records are fetched at preview
  time, not persisted. Actual referential constraints are checked by the
  database when the reviewed child batch is appended.
- Masking now additionally supports an explicit reviewed append to a
  different existing database on the same connection. The destination must
  be an existing InnoDB table (MySQL/MariaDB) or ordinary writable MongoDB
  collection. Reject source/system databases, incompatible SQL fields,
  non-scalar SQL payloads and active SQL transactions. Destination schema
  is read again by the backend before insertion. The native confirmation
  shows the target and source database; the application submits only the
  reviewed output, not the original records. No implicit database/table
  creation, update, delete, or truncation is performed. SQL uses the atomic
  import path; MongoDB ordered inserts may partially succeed. A transfer
  attempt cannot be repeated from the same dialog; check the destination
  before starting another job. Database constraints, triggers and external
  concurrent schema changes remain server responsibilities.

## Mixed binary/scalar grid editing and multi-table generation

References: [Navicat 18 relational data editor](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/data_rdbms.html)
and [Navicat database test data generation](https://www3.navicat.com/en/company/aboutus/blog/3974-database-test-data-generation-made-easy-with-navicat).

- MySQL/MariaDB ordinary fields and binary fields now share a staged grid
  batch. Exact nonbinary originals and original binary bytes must cover
  the complete row and its scalar primary key. Multiple binary/scalar
  fields in one row are updated in one bound statement. InnoDB batches
  are atomic (or use a savepoint inside the user's transaction); supported
  nontransactional tables report partial completion. NULL and empty
  binary values remain distinct. Row/column-scope saves commit all staged
  fields for the affected rows in mixed mode. Successfully committed rows
  remain locked until refresh, avoiding stale rebasing after server-side
  triggers or generated values. Incomplete originals, oversized binary
  values, unsupported binary types, primary-key changes and ambiguous
  query-result binary writes remain blocked. Existing 2 MiB/500-row batch
  limits remain; the full exact original counts toward the payload.
- Multi-table generation opens from a MySQL/MariaDB table editor and uses
  saved per-table generation profiles within the same database. Select up
  to ten InnoDB tables, read their current structure and complete FK
  metadata, then preview in automatically sorted parent-before-child order.
  Composite foreign keys sourced from a parent in the job use its reviewed
  generated values, not guessed auto-increment keys. Explicitly generate
  every referenced parent key in the profile; if the parent is outside the
  batch (including self-references), use bounded existing parent records.
  Cross-table cycles are rejected rather than disabling FK constraints.
  The whole preview is exportable as JSON. Backend checks current schema,
  target engine, dependency order, and rows again, then appends all tables
  in one confirmed transaction. A failed child insertion rolls back
  parent inserts too. Existing active transactions are not accepted.
  Each batch is bounded to 10 tables, 500 total records and 2 MiB, and
  follows the normal operation timeout and actual server constraints.
  There is no implicit truncation, replacement, or automatic retry.

## Cross-connection masked transfer

Reference: [Navicat 18 masking transfer workflow](https://help.navicat.com/hc/en-us/articles/64247211774873-How-do-I-mask-data-while-transferring-it-to-another-database).

- In the masking dialog, select Cross-connection transfer, a separate
  saved destination connection, an existing database and target object.
  MySQL, MariaDB and MongoDB are supported in either direction. The source
  session may remain read-only. Optional catalog/field lookup reads metadata;
  MongoDB destination field names are entered explicitly.
- Map only fields present in the reviewed masking output. Use explicit
  field renames and the existing migration conversion rules (automatic,
  text, integer, decimal, double, Boolean, binary, EJSON, ObjectId).
  Replacements and hashes of SQL fields are treated as text, not their
  original SQL numeric type. Unmapped source fields are not retrieved or
  transferred. Missing values, unsupported conversions, precision loss,
  incompatible SQL column types and required-field omissions are rejected.
- The main process opens isolated endpoint connections and checks server
  identity, target schema and MongoDB collection identity where applicable.
  It prepares a transient, source-session/window-bound, single-use plan
  containing only the converted masked output. The renderer displays a
  converted preview before a separate native confirmation of destination
  and record count. Configuration, identity and target schema are checked
  again before writing. The plan expires after ten minutes, is discarded
  when replaced/closed, and is never persisted in migration history.
- Existing migration endpoint append paths enforce strict SQL settings and
  foreign-key checks, use an InnoDB transaction, and reject special or
  trigger-dependent SQL objects. MongoDB targets must be ordinary existing
  collections (no capped, time-series, clustered or encrypted collections).
  Ordered MongoDB insertion may partially succeed. An uncertain or attempted
  write consumes the plan, requiring the user to check the destination
  before starting again. No source record reread, auto-create, in-place
  modification, upsert or destructive replacement is performed.
- Limits remain 500 loaded source records and 2 MiB of request/converted
  output; target-side constraints and timeout still apply. The supported
  conversion set is intentionally conservative rather than promising
  arbitrary lossless cross-engine conversion.

Still pending: larger streaming generation/masking, wider complex-value
profiling, additional data-analysis charts, and job automation.
No server raw-expression execution or automatic save on row changes has been
enabled. New UI strings have English and Traditional Chinese translations;
other locales retain the existing English fallback for new strings.
