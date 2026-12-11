# B4 — SQL query workspace refinement

## References

- [Navicat 18 query results](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/query_results.html): run selection/current statement, result names, pinned results, profiling and continuation on error.
- [Navicat 18 shortcuts](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/hot_keys.html): query run, select current statement, stop and result selection.
- [MySQL 8.4 EXPLAIN](https://dev.mysql.com/doc/refman/8.4/en/explain.html) and [output format](https://dev.mysql.com/doc/refman/8.4/en/explain-output.html).

B4 extends the Q1–Q5 query workspace; the existing connection targeting,
read-only execution, typed parameter editor, encrypted history, editor split,
write-script confirmation, and exact result editing protections remain.

## Implemented scope

| Workflow | B4 behavior |
| --- | --- |
| Explain | Analyze one selected/current SELECT or supported WITH statement using MySQL/MariaDB EXPLAIN FORMAT=JSON or SQLite EXPLAIN QUERY PLAN. Bound parameters must match the chosen statement. The original query result and pins are retained. |
| Visual plan | Bounded hierarchy of native plan objects/SQLite parent nodes, scan and sorting hints, native text/JSON, copy and export. Estimated counts and costs are not runtime measurements; unsafe numeric estimates are labeled approximate. |
| Function hints | Dialect/version-aware SQL function argument hints, including nested calls, quoted literals and comments. Signatures are reference guidance, not a full SQL parser. |
| SQL formatting | Format an explicit selection without replacing the rest of the editor; selection edit participates in Monaco undo. Existing whole-buffer formatting remains. |
| Query shortcuts | Ctrl/Cmd+R or Ctrl/Cmd+Enter runs selection/all; Ctrl/Cmd+Shift+R runs current statement; Ctrl/Cmd+E selects current statement; Ctrl/Cmd+T stops an active query; Alt/Option+digit selects result/batch tabs. |
| Result naming | Leading -- NAME: or /*NAME: ...*/ comments label SQL result tabs and batch results. Double-click a current or pinned tab to rename it locally. |
| Pins | Up to ten immutable snapshots, with a total 32 MiB serialized preview budget; source, query and execution time remain visible in tab tooltips. |
| Result profiling | Analyze exact loaded fields in current or pinned query results using the existing local profiler. No extra query or table scan. |
| Read batch continuation | Explicit opt-in; recognized statement-local database failures are retained separately with original ordinal and SQL, while successful result tabs retain their ordinals. History marks a batch containing failures as failed. |

## Safety and limits

The explain action only constructs an estimated native EXPLAIN statement;
the original SQL policy remains authoritative. No EXPLAIN ANALYZE, write
confirmation bypass or execution of the original DML is added. Query
plan parsing is bounded to 300 visual nodes, 32 nesting levels and a 1 MiB
native-text budget. Incomplete/unsupported plans expose the available native
output with a warning. ClickHouse's native SQL editor remains available,
but it does not yet have the new visual plan adapter.

Read batches still preflight every statement and all parameters before
execution. Each read uses the existing independent execution path. At most
100 statements per batch and the existing 32 MiB result budget apply.
Continue only on recognized statement-level errors; policy, cancellation,
timeout, transport and unknown errors stop. Mixed read/write scripts
cannot opt into continuation and retain their partial-write reporting.
The error list is transient; execution history retains status and counts
without persisting driver diagnostics.

Custom labels and pins are in-memory UI state. Query result profiling
is over the loaded preview only, not the whole source table; incomplete
values remain unknown. The visual plan is an estimated native hierarchy,
not a cost-based layout or an execution trace. Broader SQL semantic
diagnostics, plan comparison and ClickHouse visualization remain future work.

## Acceptance

Local typecheck, production build, 40 focused unit cases (including real
SQLite native EXPLAIN and read-batch policy tests), and seven distinct
Playwright scenarios are the targeted B4 checks. The initial two new UI
cases required test-input corrections for the existing single-line Monaco
helper and automatic bracket behavior; final targeted rerun passed.
The initial locale coverage and read-policy assertion failures were
corrected and the 40-case suite passed. 
On 2026-12-11, disposable loopback-only Docker fixtures on MySQL 8.4.13
and MariaDB 11.4.13 passed the actual SessionManager query path: parameter
binding, native JSON, PRIMARY index recognition, exact BIGINT values,
and unchanged data. The B4 focused test file also passed all five cases.
The shared native plan assertions are now wired into the existing MySQL
integration and MariaDB fixture entry points. The updated full CI and
package checks, including MariaDB 10.11, remain release gates.
