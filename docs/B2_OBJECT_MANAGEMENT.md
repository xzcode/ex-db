# B2 — Object catalog organization and context actions

## Reference

- Navicat's [virtual grouping and connection colouring](https://www.navicat.com/en/company/aboutus/blog/720-navigation-pane-tips-and-tricks-part-2-virtual-grouping-and-connection-colouring.html) describes local logical groups, group management, drag-and-drop and flat object display.
- The official [table and collection copy guide](https://help.navicat.com/hc/en-us/articles/217791738-Can-I-copy-tables-or-collections-by-drag-and-drop) distinguishes structure-only copies, structure-and-data copies and cross-server transfer.

## Implemented scope

| Interaction | B2 behavior |
| --- | --- |
| Object catalog selection | Single, Ctrl/Cmd toggle, Shift range, Ctrl/Cmd+A, keyboard navigation, selected count |
| Batch context menu | Applicable actions derived from all selected objects; right-click on an already selected object preserves selection |
| Open selected objects | Existing object tabs reused; new tabs are mounted lazily, with the last selected object active |
| Copy names | Selected object names or qualified names |
| Transfer and structure sync | Existing migration dialog receives the explicit selected table/collection names |
| Virtual groups | Create, rename, delete, move selected objects, ungroup and drag onto a group; collapse and flatten |
| Group persistence | Local UI metadata scoped to saved connection, engine, database and catalog category; no database DDL or credential changes |
| MySQL/MariaDB table maintenance | Clear, truncate, drop; copy structure or structure and data to explicitly named tables in the same database |
| MongoDB collection maintenance | Batch clear/drop for ordinary collections; existing single-collection menus retained |

Selection is restricted to visible rows. Filtering or collapsing a group
cannot silently include hidden objects in a destructive operation.
Object grouping is a catalog presentation feature; the left-hand resource tree
continues to display the actual database hierarchy. Groups do not rename,
move, create or drop physical database objects. Deleting a group releases its
members. Catalog categories have independent grouping preferences.

## Database semantics and safeguards

- The write bridge requires an enabled writable session and explicit native
  confirmation. The dialog shows exact database/object names and copy targets.
- A batch is limited to 100 objects in one database. Protected databases,
  unsupported object types, duplicate names, active transactions and
  conflicting unsaved data editors are excluded. The backend preflights
  all requested objects before starting mutations.
- MySQL-family clear uses DELETE FROM; truncate uses TRUNCATE TABLE;
  drop uses DROP TABLE. Server constraints and cascades remain in force.
  Operations run sequentially and stop on failure; prior effects are not
  automatically rolled back.
- MySQL-family copy requires a recognized ordinary InnoDB definition,
  no visible foreign keys or triggers and a nonexisting destination name.
  It uses native CREATE TABLE LIKE and, when requested, explicit-column
  INSERT SELECT. Data copying enables strict SQL mode and preserves explicit
  zero auto-increment values, then restores the original session SQL mode.
  If restoration cannot be confirmed, the session is disconnected.
  The source table is not modified; no existing destination is overwritten.
  A failed second step may leave the newly created target table in place,
  which is reported to the user. A structure-only copy is not a clone of
  runtime auto-increment state.
- MongoDB batch operations preflight collection metadata and reject capped,
  time-series, clustered and encrypted collections. Clearing preserves
  indexes. Dropping removes the collection. No implicit retry or claim of
  atomicity across collections.
- The result records completed objects, created tables and any failed or
  uncertain item. A submitted dialog cannot be blindly retried. On close,
  affected clean tabs and cached metadata are refreshed or invalidated.

## Acceptance and remaining scope

43 related unit tests and seven distinct Playwright scenarios passed on the
local development environment. The final SQL-mode adjustment passed the
22 focused cases (a subset of the preceding suite), TypeScript checks and
production build. Dedicated real MySQL/MongoDB integration tests are included
for the CI service environment; they have not been executed locally.

This is the first B2 implementation, not a claim of exhaustive Navicat
parity. Direct collection duplication, cross-database drag-to-copy, grouping
inside the resource tree, broader program-object batch maintenance and
engine-specific SQLite/ClickHouse maintenance remain outside the new batch
write path. Existing migration and native engine-specific tools remain
available. B3 continues native table designer refinement, B5 MongoDB-specific
management, and B9 advanced maintenance and backup/restore.
