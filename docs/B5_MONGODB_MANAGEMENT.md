# B5 — MongoDB native management, first increment

## Implemented

- Estimated native query plans for existing supported single-statement find and aggregate scripts. The main process reconstructs only an allowlisted find or aggregate command, retains exact BSON inputs, and requests MongoDB queryPlanner verbosity. It never requests executionStats or allPlansExecution, and rejects write operations, server-side JavaScript and prohibited nested pipeline stages using the existing policy.
- Visual native plan tree, including winning and rejected branches, index names, collection-scan and sort warnings, raw Extended JSON copy and export. The plan uses the same preview limit as the query; no result or draft is replaced. The native reply is bounded to 1 MiB and the tree to 300 nodes/32 levels. Unrecognized structures remain available in the original plan.
- Independent read-only index statistics dialog on the collection index panel, using the native $indexStats stage. Retains each server/node row, exact access counts and start time; unavailable values are not manufactured. Incomplete results are explicitly marked and not exported as complete.
- Existing collection design, BSON editing, index creation/drop and write guards are unchanged. New strings use English and Traditional Chinese translations, with existing English fallback in other locales.

## Verification (2026-12-11)

- Three focused unit cases and a real isolated MongoDB 8.0.15 integration case passed: exact Int64 filter, index scan, aggregation plan, native index statistics and rejected write stages; fixture documents remained unchanged.
- Application typecheck completed and production assets were generated. Two targeted Playwright B5 UI cases passed, preserving the query result and displaying exact per-node statistics in a read-only session.
- Full candidate CI and release packaging remain outstanding. No master merge or release.
- This is an initial B5 increment, not full MongoDB administration parity. Broader visual pipeline editing, advanced index option design, view administration, GridFS and other management capabilities remain separate work.
