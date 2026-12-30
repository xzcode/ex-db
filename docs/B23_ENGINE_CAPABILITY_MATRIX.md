# EX DB — twelve-engine capability matrix

Date: 2026-12-30. Candidate: 1.3.0-dev.6. Published stable: v1.2.7.

This is an implementation/capability matrix, not a claim that every listed
feature has passed final native acceptance. Limited means engine-specific
object/permission/format restrictions remain. An absent or unverified
capability is not treated as a successful test.

| Engine | Native browser and query | Graphical object / record editing | Accounts / activity | Backup and recovery | Transfer and compare |
| --- | --- | --- | --- | --- | --- |
| MySQL | Database, tables, views, programs; SQL | Table/program designers; guarded key-based records | Users, roles, grants; activity; maintenance | mysqldump/mysql; reviewed history | Structure/data transfer, guarded comparison sync |
| MariaDB | Database, tables, views, programs; SQL | Table/program designers; ordinary tables; sequence/system-versioned limits | Users, roles, grants; activity; maintenance | mariadb-dump/mariadb; reviewed history | Supported structure/data transfer, guarded sync |
| SQLite | Local file, tables/views; SQL | Table designer; guarded key-based records | No server accounts/activity; file maintenance | New-file backup/restore; isolated integrity check | Structure/data transfer, guarded sync |
| MongoDB | Database, collections/views/GridFS; aggregation/find | Collection validation, indexes, views, BSON editor | Users/roles; activity; maintenance | mongodump/mongorestore; namespace review and dry-run | Document/file transfer; guarded comparison sync |
| Redis | Keyspace/node/console | Key-type editor; standalone mutation constraints | ACL/activity, node scoped | Standalone exact JSONL key archives | Key comparison and guarded sync; not SQL migration |
| ClickHouse | Database/table/dictionary; SQL | Limited native designer/administration; no generic relational row editor | Users/roles/activity | Server BACKUP/RESTORE | Supported data transfer; comparison review only |
| PostgreSQL | Schema/table/view; restricted SQL | Scalar table editing; B23 read-only index/constraint review; no graphical DDL writes | No dedicated account/activity panel | No dedicated adapter | Existing-target append; read-only comparison |
| Oracle | Service/SID/owner; restricted SQL | Verified scalar metadata; B23 detailed read-only review (native CI pending) | None | None | Existing-target append; read-only comparison |
| SQL Server | Fixed database/schema; restricted SQL | Scalar editing; B23 detailed read-only review (native CI pending) | None | None | Existing-target append; read-only comparison |
| DM | Native schema; restricted SQL | Verified ordinary scalar metadata; B23 basic review | None | None | Existing-target append; read-only comparison |
| GaussDB | Native database/schema; restricted SQL | Verified generated-column metadata; B23 basic review | None | None | Existing-target append; read-only comparison |
| YashanDB | Native JDBC/owner; restricted SQL | Verified generated-column metadata; B23 basic review | None | None | Existing-target append; read-only comparison |

See B14_DATABASE_ENGINES.md for driver installation, metadata limits,
query policy, network and precision boundaries. Previous B18–B22 handoffs
describe review, backup, management, performance and UI limitations.
Guarded sync never means every object or type can be updated. Full
originals, scope, backend validation, confirmation and transaction semantics
remain authoritative.

## Native acceptance

| Scope | Evidence / gate |
| --- | --- |
| MySQL/MariaDB/MongoDB/Redis/ClickHouse/SQLite | Existing M11/M12/M13, admin-create, object-design, dependency and main CI; final candidate required jobs pending |
| PostgreSQL | B23 actual PostgreSQL 17.7 disposable fixture passed; existing B14 CI also tests PostgreSQL 18; final exact head pending |
| Oracle / SQL Server | Existing B14 native containers cover prior supported behavior. B23 adds index/constraint assertions to the same matrix; new feature not yet claimed verified |
| DM | User-installed official dmdb driver per license; contract fixtures only, authorized server needed |
| GaussDB | Official driver; contract/catalog fixtures only, authorized GaussDB needed |
| YashanDB | Official pinned JDBC, Java 8 bridge, actual JVM protocol and Java runtime checks; not a real Yashan server |
| Installation and upgrade | Windows, macOS, Linux from published v1.2.7; candidate M11 upgrade enabled, results pending |

## Release checklist

1. Candidate PR #31 must pass the exact-head ten acceptance workflows
   (57 jobs, including the existing 15 compatibility/upgrade jobs). The
   B23 native review runs inside the existing three native SQL jobs.
2. Inspect failures, real package artifacts, hashes and upgrade preservation
   from v1.2.7. Do not count skipped/cancelled jobs as passed. Preserve
   independent macOS verification and dependency audit thresholds.
3. Document verified engines. DM/GaussDB/YashanDB real-server acceptance
   remains outstanding unless explicitly authorized fixtures are available.
4. For stable release: set 1.3.0 versions, merge an exact release commit,
   run all master gates, verify five native installers plus three SHA-256
   files, and publish using a version-specific gated publisher.
   This candidate creates no release/tag and no automatic publisher.
