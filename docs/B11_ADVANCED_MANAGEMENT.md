# B11 — Events, procedure invocation, data search and server activity

Date: 2026-12-15 (Asia/Shanghai). Development line: PR #29 / v1.2.6.

This is the next batch after B10, distinct from the historical M11 compatibility
milestone accepted in November. The implementation remains on the v1.2.6
development branch until the release process is completed.

## Implemented scope

| Feature | Engines | Native behavior |
| --- | --- | --- |
| Event management | MySQL, MariaDB | Paged catalog, original DDL, schedule/body preview, create/edit/enable/disable/drop, reviewed metadata revision and creation context |
| Procedure invocation | MySQL, MariaDB | IN/OUT/INOUT metadata, typed bound arguments, multiple result sets, output values, bounded preview and cancellation |
| Explicit data search | MySQL, MariaDB, SQLite, MongoDB, ClickHouse | User-selected objects and fields; exact, literal contains and NULL matching; bounded per-object results; progress, cancel, individual failures and opening the existing object view |
| Server activity | MySQL, MariaDB, MongoDB, Redis, ClickHouse | Native inspection, selected-target termination, current/system target protection, native permission enforcement and fresh identity review |

### Events and procedures

The events category and individual event nodes now open the event manager. Database
menus and the command palette expose event management and procedure invocation.
The existing designer remains the entry for editing procedure definitions.

New events start disabled. Enabling an event is a separate confirmed operation;
EX DB never enables the global scheduler. Unsupported replication-side statuses
remain inspection-only. Editing retains the original definer, SQL mode, time zone,
character set and collation context, and fails visibly when faithful editing is not
possible. A changed metadata snapshot must be reloaded.

Native compound interval values are normalized from the server's quoted metadata
and validated before editing. MariaDB can return an ambiguous account boundary in
`SHOW CREATE EVENT` when the flattened definer contains multiple `@` characters.
Those events remain view-only; EX DB does not guess the account or rewrite its
definer. This check uses the actual server version, including when a MySQL
connection profile is used to access MariaDB. Ordinary separate user/host
identities retain full event management.

Event writes and CALL run on fresh authenticated connections with the same verified
transport and TLS configuration. The current explorer connection keeps its default
database, session variables, SQL mode and transaction state. Operations are unavailable
while the explorer has an active transaction. A procedure's committed writes persist;
uncommitted work on its temporary connection is discarded when that connection closes.
Cancellation and timeout stop waiting and close the private invocation connection.
The server may continue executing until it detects the disconnect; this is not an
acknowledged native KILL operation. They do not promise to undo previously committed
effects and do not automatically retry a procedure.

Arguments are bound values. OUT and INOUT values use unique temporary session
variables on the private connection, then are read and cleared. Preview limits and
streaming result handling bound memory; ordinary excess rows are drained rather than
intentionally cutting off later procedure statements. Oversized data, cancellation or
timeout can still interrupt execution and produce an uncertain-outcome message.

### Data search

Opening the dialog reads only catalogs and metadata. No object or field is selected
by default. MongoDB top-level field names can be entered directly, or discovered by
an explicitly requested 20-document sample. That sample is not a complete schema.

Search accepts up to 100 objects and 50 selected fields per object, 1–500 returned
rows per object, and 1,000 rows / 4 MiB of total preview data. These are preview
budgets, not matching totals. Each object uses an isolated read connection. Errors
are retained per object and do not discard previous results. Stopping preserves
completed previews and stops the currently running isolated read.

Values are parameterized SQL or MongoDB literal expressions. Contains treats `%`,
`_`, backslashes and regular-expression punctuation literally. Matching is case and
trailing-space sensitive and uses each engine's scalar-to-text representation. NULL,
empty text and missing MongoDB fields remain distinct. Unsupported binary or compound
SQL types are excluded. SQLite mixed storage classes are checked per value.

Redis continues to use the existing SCAN-based key search; B11 does not introduce an
unbounded Redis value scan. The existing MySQL SQL policy's backslash-in-identifier
restriction remains visible as an individual-object error.

### Server activity

| Engine | Inspection | Termination scope |
| --- | --- | --- |
| MySQL / MariaDB | Native process list | One selected query or connection |
| MongoDB | Local `$currentOp`, permitted users or current-user fallback | One local active client operation with `killOp` |
| Redis | `CLIENT LIST TYPE NORMAL`, selected existing node | One normal client ID with `CLIENT KILL … SKIPME YES` |
| ClickHouse | `system.processes` | One reviewed initial query, identity predicates retained in native `KILL QUERY … ASYNC` |

Lists are bounded and manually refreshed. They are not stored in preferences,
history or diagnostic logs. SQL previews redact literals and comments; MongoDB
command bodies and Redis command arguments are not returned. The original current
observer and system/internal targets are protected where the native API exposes them.

Termination requires write access, a typed exact target ID, acknowledgement of the
operation's effects, and the main process's native confirmation. The backend
revalidates engine, server/node scope and target identity. After submission or an
uncertain error, a fresh snapshot is required before another action.

Native query termination is not transaction rollback. In particular MySQL/MariaDB
KILL uses a connection ID, so the running statement can change between identity
revalidation and native execution. The UI states this remaining native race. Redis
management is node-local and excludes replication/PubSub/internal clients. MongoDB
shard-qualified IDs are not offered as locally terminable IDs. Replica-set connections
require a fixed direct endpoint for termination; automatically routed connections
remain inspection-only. ClickHouse acknowledgement
is reported as a submitted request, not proof that all work has stopped.

## Workspace integration and B10 fixes

- New commands participate in the existing configurable shortcut registry. Existing
  saved bindings migrate with new actions unbound.
- Database/category/object menus expose relevant actions only; search and activity
  are also available in the workspace toolbar.
- Busy state blocks conflicting work on the same connection. Metadata reload waits
  until event writes finish. New dialogs retain modal keyboard/focus behavior.
- English and Traditional Chinese catalogs accompany the Chinese source keys;
  existing fallback behavior for other locales is unchanged.
- Corrected the nullable focus resolver in PreferencesDialog.
- Desktop smoke and UI checks now assert the named toolbar controls added by B10
  instead of the obsolete total of four child controls.
- SQLite explicitly excludes server-only activity and advanced MySQL actions even
  though its relational IPC adapter shares other MySQL action names.

## Verification

Development-candidate verification on 2026-12-15:

- Frontend/main TypeScript checks and the production build passed.
- All 52 focused tests passed: events/procedures, activity, data search, adapter
  boundaries and internationalization. SQLite search uses a real local database.
- All 15 distinct targeted UI cases passed: ten B11 workflows and five B10/title/
  toolbar regressions. The event test's SQL-preview locator was corrected from
  button to its actual tab role, then that single failed case passed on rerun;
  the other fourteen passed together. Existing assertions were retained.
- Native event/procedure acceptance passed on MySQL 8.4.13 and MariaDB 11.4.13,
  including actual cancellation and 30-second timeout, precise numeric/binary/NULL
  parameters, multiple results and OUT/INOUT, creation context, external definers,
  snapshot checks, committed effects, rollback of uncommitted work and unchanged
  explorer connection state. MariaDB's ambiguous-definer case is verified as
  inspection-only through both MariaDB and MySQL connection profiles, with save,
  status changes and deletion refused and the stored definition unchanged.
- Native activity acceptance passed on MySQL 8.4.13, MariaDB 11.4.13, MongoDB
  8.3.13, Redis 7 and ClickHouse 25.8.7.3, including actual target termination
  and observer connection checks.
- Native data-search acceptance passed on MySQL 8.4.13, MariaDB 11.4.13,
  MongoDB 8.3.13 and ClickHouse 25.8.7.3. MongoDB coverage includes fixed-collation
  collections/views and literal top-level names; SQL coverage includes literal
  matching and result limits.

The isolated harness is `scripts/test-b11-docker.sh`. It creates separate temporary
loopback containers, runs the engine-specific event/procedure, search and activity
fixtures, and removes its own containers. It does not use saved app connections.
`DB_EX_B11_ENGINES` and `DB_EX_B11_SUITE` can select a focused native run; CI runs
the complete suite. Its Docker lifecycle finishes before browser UI checks.

The cumulative CI also runs the full existing automated/integration suite, native
backup/recovery and topology fixtures, browser UI, and Windows/macOS/Linux packages
with real packaged Electron smoke. Commit-specific CI and package acceptance are
recorded in [PR #29](https://github.com/xzcode/ex-db/pull/29); historical checkpoint
results do not substitute for verification of the current commit.
