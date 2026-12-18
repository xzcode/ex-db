# B3 — Native table designer refinement

## References and implementation boundary

The [Navicat 18 navigation manual](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/main_window.html)
describes access to table elements and table designers. Navicat's
[partition designer walkthrough](https://www.navicat.com/en/company/aboutus/blog/1755-how-to-partition-a-mysql-table-using-navicat)
illustrates structured partition configuration. The product's separate object
designer page could not be retrieved during this review; actual DDL behavior
is checked against the native database manuals rather than inferred from UI
screenshots.

- [MySQL CREATE INDEX](https://dev.mysql.com/doc/refman/8.4/en/create-index.html),
  [ALTER TABLE](https://dev.mysql.com/doc/refman/8.4/en/alter-table.html),
  [invisible indexes](https://dev.mysql.com/doc/refman/8.4/en/invisible-indexes.html),
  and [partitioning key restrictions](https://dev.mysql.com/doc/refman/8.4/en/partitioning-limitations-partitioning-keys-unique-keys.html).
- [MariaDB ALTER TABLE](https://mariadb.com/docs/server/reference/sql-statements/data-definition/alter/alter-table)
  and [ignored indexes](https://mariadb.com/docs/server/ha-and-performance/optimization-and-tuning/optimization-and-indexes/ignored-indexes).

The previous native object designer scope is retained. B3 extends it rather
than replacing existing per-engine validators.

## Implemented

- **Field properties:** changing a type explicitly resets incompatible
  enum/charset/collation/ON UPDATE attributes and invalid autoincrement or
  unsigned flags. Turning off nullable clears a NULL default. Generated fields
  cannot be selected as primary/auto-increment fields through the form. Column
  charset and collation suggestions come from actual server metadata and filter
  by the selected charset. Original attributes are not silently rewritten when
  loading an existing definition. MySQL-family spatial types are available in
  the column designer; unknown native spatial attributes remain protected.
- **Native indexes (MySQL/MariaDB):** BTREE, HASH (MEMORY), FULLTEXT and SPATIAL
  (supported ordinary InnoDB/MyISAM tables), uniqueness, per-column prefix
  lengths and order, comments and optimizer visibility. The compiler checks
  field types, known prefix bounds, index method and supported server version;
  database byte/page limits still apply. Existing metadata shows the native
  index type, comment, and visibility when the server exposes it. Rename and
  optimizer visibility changes are staged using native ALTER syntax. MySQL 8
  uses VISIBLE/INVISIBLE; MariaDB 10.6+ uses IGNORED/NOT IGNORED. DESC is gated
  by MySQL 8 or MariaDB 10.8+. Primary indexes are protected; the database
  additionally enforces implicit primary and foreign-key dependencies.
- **Foreign keys:** optional different referenced schema on MySQL/MariaDB,
  explicitly loaded database/table/field metadata, referenced-index column
  selection, ordered composite mappings, and actual ON DELETE/UPDATE rules.
  SET NULL requires nullable local columns; MySQL-family foreign keys require
  InnoDB. Existing representable FK definitions can be loaded and replacement
  staged as DROP+ADD in the same ALTER. Server constraints and native ALTER
  limitations remain authoritative; no automatic two-step fallback or disabling
  foreign-key checks. SQLite keeps same-database foreign key semantics.
- **Table options:** InnoDB row format and auto-increment start for creation or
  staged modification. Auto-increment values remain exact decimal strings;
  the server may enforce a higher effective counter or reject a value based on
  actual column limits. Defaults and engine support come from live metadata.
- **Partitions:** new MySQL/MariaDB InnoDB table HASH (one integer field) and KEY
  (supported scalar fields), explicit count 1–128, primary/unique key coverage,
  FK/fulltext/spatial compatibility checks. Existing tables have a read-only
  partition tab with paged native information_schema metadata and approximate
  row/data/index sizes. Opening it does not query table records.
- **DDL review:** copy/export generated CREATE/ALTER SQL, and copy/export original
  table DDL; native operations remain staged until explicitly confirmed.
  Existing schema revision checks and protected definitions remain in place.

## Validation and limits

Local targeted suite: 48 related unit tests, 6 distinct Playwright scenarios,
TypeScript checks and production build passed. A duplicate locale key and a
test selector ambiguity were corrected. New disposable MySQL integration
coverage checks native prefix/comment/visibility, index rename, cross-schema
FK metadata, exact auto-increment and partition paging. The advanced native
fixture also covers applicable MySQL and MariaDB versions. These database
tests require the GitHub CI fixture environment; they were not executed locally.

B3 does not implement arbitrary native DDL, functional/multi-valued indexes,
FULLTEXT parser selection, cross-engine schema conversion, RANGE/LIST or
subpartition creation, or destructive repartitioning of an existing table.
Foreign-key target types and index availability are finally checked by the
server. Existing foreign key replacement can be refused by the server's
algorithm restrictions. Explicit SQL remains the route for unsupported
definitions. SQLite and ClickHouse continue using their existing native designer
and DDL semantics; the new MySQL index/partition syntax is never applied to them.
