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
