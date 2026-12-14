# B7 — Data editor refinements

## First increment: explicit record selection and guarded batch deletion

- Data browser row checkboxes and page selection for records that have a complete original and unique identity. The selection is limited to 100 records on the current page and does not select hidden pages or all records matching a filter. No mutation is performed when selecting or opening the review.
- The review identifies SQL primary keys or MongoDB canonical EJSON _id values. Main-owned confirmation also displays the actual identities. Existing write-access and confirmation gates apply. Existing unsubmitted edits prevent batch deletion.
- MySQL/MariaDB use native primary-key/full-original comparison and transaction or savepoint protection for InnoDB. SQLite uses a native savepoint, including inside an existing transaction. Other supported nontransactional tables stop at the first failure; MongoDB uses complete-document comparison and stops at the first failure. A review does not imply a database snapshot or permission to delete related rows; native triggers, foreign-key constraints and cascades still apply.
- Report confirmed deletions, the conflicting or uncertain record, and unattempted records independently when the server returns a partial result. An unconfirmed operation is not treated as a success or guaranteed rollback. Caller-owned transactions remain pending until explicitly committed. Retire the reviewed page after a write attempt; close the report to refresh from the first page, never automatically retry the batch.
- Only full safe scalar SQL originals and supported complete BSON documents are selectable. SQL rows without complete lossless originals (including binary fields that cannot be represented by the scalar original) remain excluded. MongoDB projected results, views, special buckets and unsupported collection types are excluded from batch delete. Batches are bounded to 100 records and 2 MiB of originals.
- Redis remains a distinct native Key editor. Header check-all respects the existing selection limit.
- B6 regression correction: a selected Cluster observer may still be an existing lazy ioredis pool member. Initialize that existing member and wait within a bounded readiness window; never open an arbitrary advertised endpoint. Existing read-only topology access is retained.

## Verification

- 29 focused/related tests passed, including real local SQLite savepoint rollback, pending outer transaction semantics, row-selection preparation, partial-report mapping, and Redis lazy observer regression. Three opt-in server integration cases were skipped.
- Four targeted Playwright cases passed: B7 MySQL reviewed deletion and MongoDB partial conflict (mock bridge), B6 Key filtering and topology.
- Application typecheck and production build passed.
- New MySQL, MariaDB and MongoDB real-server batch deletion cases are present but have not run locally: the remote combined fixture-start command was blocked. MySQL/MongoDB cases are gated by the existing DB_EX_INTEGRATION CI setting; MariaDB is separately opt-in. Full candidate CI, native server checks and Redis Cluster re-verification remain outstanding.
- Next B7 increment: native row duplication and multi-row insertion drafts.

## Completion increment: record duplication, multi-row drafts, clipboard, field editor and validation

- SQL-family record duplication into the existing native single-row inline draft for MySQL/MariaDB, preserving exact scalar/NULL/binary values and resetting primary keys, automatic and generated fields. MongoDB duplication retains its native canonical document and omits _id. Incomplete originals are refused.
- Multi-row draft editor for MySQL/MariaDB, SQLite and MongoDB: add blank rows, duplicate draft, remove draft, choose each field's explicit value/NULL/DEFAULT (omit for BSON), validate and preview the whole batch. MongoDB retains BSON type selectors and arbitrary field addition. SQL batch insert supports mixed scalar/binary/default-only rows in one InnoDB transaction or savepoint; SQLite supports scalar/default-only rows in a savepoint. MongoDB uses existing ordered insertMany, which may partially succeed. Native confirmation decline preserves the reviewed draft; other unconfirmed writes require refresh and are not automatically retried. Limit is 100 rows/2 MiB per submission, not a database capacity limit.
- Clipboard range preview rejects ragged rectangles, out-of-page cells, duplicate targets and excessive draft sizes; optional explicit NULL marker \N with escaped literal backslashes. Plain keyboard paste retains literal-text semantics. Marker-aware scalar copy distinguishes empty strings and NULL; missing or unsupported BSON/binary values are not silently converted. Typed fill supports explicit NULL and empty string, with native field eligibility checks. All combined staged edits are validated before applying them.
- Transient page-scoped undo/redo for staged cell edits (including paste/fill); branch edits discard redo. Save/refresh/explicit discard-all retires old history, so undo cannot replay committed operations. Existing selected/all-save and conflict protections remain.
- Large-field editor adds exact UTF-8 text/JSON import and export, editable Base64 alongside hex, byte counts and unsaved-field close protection. Explicit SQL NULL view is distinct from the empty string; editing a non-NULL value or staging NULL requires an explicit choice. Preview-only fields cannot be exported as if complete. Existing file size and exact byte restrictions apply.
- Exact integer width/signedness and DECIMAL precision/scale validation using decimal text/BigInt rather than rounding, plus CHAR/VARCHAR character counts. ENUM/SET, date/time, BSON, binary and default validation continue using the native helpers; server-specific constraints, collations and SQL modes remain authoritative.
- English and Traditional Chinese labels use existing fallback. New optional tools complement existing inline row edit, rather than replacing it with a mandatory document dialog.

### Verification and scope boundary

- Previous first-increment CI passed 387 tests with zero failures, including actual MySQL and MongoDB deletion and Redis Cluster/Sentinel regression; its old UI row-number locator became ambiguous after adding the checkbox. Corrected the row-number and copy-submenu locators and verified those workflows.
- 44 focused/related tests passed (four opt-in real-server cases skipped), including real SQLite insert/savepoint and deletion, exact binary/decimal draft preparation, marked clipboard, journal, BSON types and native numeric bounds.
- 12 distinct targeted UI cases passed across initial and corrected-selector reruns, including existing inline inserts and range edit, SQL duplicate/multi-row insert, confirmation decline preserving reviewed drafts, NULL-aware paste/undo/redo, native field file import/export and SQL NULL-to-empty conversion.
- The final candidate has a new opt-in real MySQL insertBatch fixture for CI. New batch insertion has not yet received fresh native MySQL/MariaDB verification; previous MariaDB deletion fixture remained opt-in and skipped. Full final-head CI and installers remain outstanding.
- This completes the six planned B7 feature groups within the supported engines and existing safety boundaries. SQLite binary writes and SQL rows without exact originals are not enabled by this work; SQL row duplication is for MySQL/MariaDB, not SQLite. Undo/redo is local draft history, not a rollback of committed writes or persistent cross-session history. Next: B8 user/role and privilege management.

### BSON row-header regression follow-up

- The full CI run on `f5208e0` passed 160 of 161 UI cases; the intermittent BSON viewer test failed after a row-number double-click, before inspecting BSON content. The Tokyo focused baseline rerun passed three times after restoring browser library paths, so the layout hypothesis is not a confirmed root cause.
- Keep the selection-count toolbar slot at a fixed width, assign a distinct record-number cell, route its double-click directly to the existing open action, and stop batch-checkbox double-click propagation. Extend the regression suite to check record opening and selection layout at a narrower viewport.
- Fresh GitHub CI is required. No BSON conversion, document-write or selection eligibility rules change.
