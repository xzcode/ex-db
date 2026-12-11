# B6 — Redis native management

## First increment: Key browser and conditional batch TTL

- Native SCAN remains bounded, with explicit cursor and in-batch offset continuation. Process at most 500 candidate keys per request and display at most 100 matches. Replay oversized native batches instead of discarding unshown keys; skipped unsupported key encodings remain visible in the scan notice.
- Key type and expiration-state filters: all/six standard types; all/persistent/expiring. TTL zero means expiring, missing keys are not displayed. Continue/previous/first retain the applied pattern, filters and actual selected master, independently of unsubmitted filter changes.
- SCAN is live traversal, not a snapshot: concurrent mutations and topology changes can affect results or repeat keys, and an empty page may have a continuation. This is a per-node scan, not a merged all-cluster view.
- Conditional batch TTL acts on up to 100 explicitly selected keys. Apply to all, only persistent keys, or only expiring keys; positive seconds set expiration and -1 removes expiration. Reject zero, unsupported policies, invalid keys and oversized batches. Main-owned native confirmation reviews the exact key list and policy; existing read-only gating remains.
- One fixed internal single-key Lua script checks PTTL and updates expiration atomically per key, with normal cluster key routing. Never issue cross-slot multi-key mutations. On first failure stop the batch and report changed, unchanged, missing, uncertain and not-run keys separately. A connection timeout may still leave the entire operation outcome uncertain. No automatic retry or cross-key transaction.
- Existing key archive export is protected: with applied type/expiration filters, require explicit selected keys and disable pattern-based export rather than silently widening scope. Existing unfiltered archive behavior remains.
- English and Traditional Chinese labels with existing fallback for other locales.

## Verification

- 38 focused/related unit cases passed; one real-engine case intentionally skipped in the unit invocation.
- 16 cases passed with isolated Redis 7.4.12 and DB_EX_INTEGRATION enabled (new B6 tests and existing real Redis integration suite). Oversized 707-key mock SCAN, sparse/empty filtered pages, exact key validation, per-key partial outcome reporting, native 230-key fixture traversal, conditional TTL and unaffected values/unselected keys verified.
- Three targeted Playwright cases passed on final code: previous SCAN/String CAS, explicit archive pattern, B6 filtered continuation and conditional batch TTL plus selected-only archive protection. A test-only wrong close-button selector was corrected and the three-case suite passed.
- Final typecheck and production build succeeded. Comprehensive final-head CI and release remain outstanding. No master merge.
- Real Cluster/Sentinel integration of the new batch TTL behavior is not claimed; covered by per-key routing design and existing topology code. Future increments: native member editor refinements, memory analysis, command console and topology management.
