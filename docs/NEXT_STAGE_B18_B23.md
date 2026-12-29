# EX DB — B18–B23 improvement plan

Date: 2026-12-29. Baseline: v1.2.7 release candidate (B15–B17).
Status: planned, not implemented. Target the next minor release after the required
acceptance gates; version number is provisional (v1.3.0). Preserve EX DB's
original visual identity; benchmark Navicat workflows rather than copying assets.

## Priorities and deliverables

| Batch | Priority | Scope | Acceptance |
|---|---|---|---|
| B18 | P0 | Data/structure comparison and synchronization | Side-by-side review, differences by type, filters, explicit source→target, per-row/field decisions, SQL/plan preview; no stale plans, unreviewed deletion or lost precision. Test drift, changed targets, partial commits, cancellation, exact typed values and large datasets on supported native engines. |
| B19 | P0 | Backup, recovery and transfer reliability | Unified backup history and restore wizard; inspect format, scope, checksums, destination and conflicts; precise progress/cancel and failure guidance; verify restoration on disposable instances. Keep original files and database write gates; expose unsupported formats explicitly. |
| B20 | P1 | Administration and object management | Refine users/roles/grants, sessions, server activity, events, procedures, triggers and maintenance dialogs; capability-aware actions, grouped toolbar, explicit selected target, native confirmations and scoped asynchronous errors. Do not expose unsupported operations as enabled. |
| B21 | P1 | Responsiveness and large catalogs/results | Measure baseline cold start, catalog expansion, scrolling, filtering, tab switching and memory; lazy-load editors/features, virtualize visible rows where warranted, cancel obsolete reads and batch rendering. No arbitrary caps or loss of exact values; compare P50/P95 and peak RSS on controlled workloads (10k objects, 100k records, multi-tab). |
| B22 | P1 | Consistent desktop experience and deeper editing | Compact grouped controls, icon consistency, keyboard and context menus, resizable panes, settings/search, SQL error location, explain/result navigation and editor draft recovery. Review real screenshots at 1024×768 and normal desktop sizes across light/dark and English/Simplified/Traditional Chinese. |
| B23 | P1/P2 | Native-engine completeness and release readiness | Capability matrix for all 12 engines; focus PostgreSQL/Oracle/SQL Server object designers and administration only where real native fixtures prove support. Obtain authorized DM/GaussDB/YashanDB servers or clearly leave their real-server acceptance pending. Verify JDBC prerequisites, upgrade and three-platform builds. |

## Work method and non-negotiable boundaries

- B18 then B19 first: data integrity and recovery outrank cosmetic-only work.
- Audit existing behavior and compare against official competitor workflows; reproduce
  concrete defects, fix underlying logic, inspect actual screenshots, and run focused
  regressions before integrated CI. Record measurable findings and remaining gaps.
- Do not repeatedly run unchanged broad suites between tiny edits; run targeted
  tests for relevant changes and full integrated suites at milestone/release gates.
- Bind each task, preview, confirmation and poll to its exact connection, database,
  object and request; reject stale inputs. Preserve authorization, read-only default,
  native confirmation, exact values, optimistic conflict detection and rollback.
- Do not use users' production databases for validation. Native-engine support and
  destructive operations require isolated or explicitly authorized fixtures.
- Record supported features and unverified limits per engine. No unsupported
  capability, fake progress, or claim of 100% competitor parity.
- Each batch produces code, a handoff with before/after evidence and a list of
  unresolved items. Next release requires exact-commit native checks, real upgrade
  from the published predecessor, verified checksums and actual asset upload.
