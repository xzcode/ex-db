# B8 — Native account, role and privilege management

## First increment: MySQL / MariaDB account catalog and scoped privileges

- A dedicated user/privilege dialog on active MySQL and MariaDB connections and their resource context menu. Native account catalog search and 100-record pages use exact User/Host identity. Current-account grants remain available if access to the account catalog is denied.
- Account metadata exposes only user, host, authentication plugin, MySQL lock/expiry flags when available, MariaDB is_role and default role. MySQL account rows are not heuristically classified as roles by lock status. MariaDB lock/expiry are not yet exposed by this increment.
- Native SHOW GRANTS for the current or precisely selected account/role. Credential-bearing or unexpected statements are omitted before the main-to-renderer reply. Only the remaining safe grant text can be copied. No SHOW CREATE USER, authentication hash export, credential storage, or raw grant execution. MariaDB can include authentication clauses in SHOW GRANTS; the display may therefore be incomplete.
- Typed grant/revoke of explicitly selected privileges on a named existing database or table; no global scope, ALL PRIVILEGES, grant option, arbitrary SQL or full grant replacement. Names are quoted separately. Database-wide scopes containing underscore/percent are conservatively refused because native grant wildcard semantics vary; choose a concrete table instead. System schemas, built-in accounts, anonymous accounts and the current login are protected from these mutations.
- Main-owned confirmation previews the compiled statement. Re-read the account metadata and sanitized grant snapshot before a write, validate target existence, enforce session write access and explicit confirmation, and reject open transactions because native DCL may commit them. The snapshot guard is not an atomic server CAS or a complete effective-privilege calculation. MariaDB requires NO_AUTO_CREATE_USER for grants. Revoke may not remove inherited access; native partial-revoke semantics remain authoritative.
- Native write outcomes require refresh before another mutation; a declined confirmation retains the reviewed request. No automatic retries. SQLite does not register these server account actions.
- Remaining B8 work at the end of the first increment: user creation/password lifecycle and lock/drop controls, native role membership/default roles, MongoDB users/roles, Redis ACL and ClickHouse account administration. SQLite has no server-managed user catalog.

## Verification

- 22 focused and related tests passed; two opt-in engine cases skipped in that invocation.
- Real disposable MySQL 8.4.13 and MariaDB 11.4.13 tests each passed: account discovery, native table grants/revokes, write gating, stale grant snapshot rejection, explicit target scope, unchanged other table grants. The first MySQL fixture attempt connected during initialization and was corrected using TCP readiness. No user production accounts were changed.
- Two B8 Playwright cases passed: Host-distinct account selection, protected current account, read-only gating, reviewed grant, confirmation decline, refresh requirement and current-grants-only fallback. Existing B7 BSON preference/viewer regression passed after explicit row-number targeting and waiting for startup after reload. Initial rerun reached the reload but encountered a startup race.
- Typecheck and production build passed. Previous B7 final head passed 394 automated tests and macOS packaging; its sole full UI failure was the BSON viewer test. Final-head comprehensive CI remains required.
- References: https://dev.mysql.com/doc/refman/8.4/en/creating-accounts.html ; https://dev.mysql.com/doc/refman/8.4/en/show-grants.html ; https://dev.mysql.com/doc/refman/8.4/en/grant.html ; https://mariadb.com/docs/server/reference/system-tables/the-mysql-database-tables/mysql-user-table

## Second increment: MySQL / MariaDB account lifecycle

- Create a named User/Host account with a confirmed password and optional initial lock; change the selected account password; lock/unlock; delete only after typing the exact quoted identity. No default/global privileges are granted. Existing current-login/system/anonymous account protection remains enforced in the main process.
- Typed CREATE USER, ALTER USER and DROP USER. No direct writes to grant tables. Exact collision check for creation; existing mutations require a current grant/metadata revision, explicit write confirmation and no active transaction. The snapshot is not an atomic server CAS and does not detect all credential-only changes. MariaDB's first-increment catalog does not expose lock/expiry metadata.
- Password inputs are transient and double-entered. Preview and confirmation are redacted; no SQL history or application diagnostic includes the password. Password-bearing native errors are sanitized. Escape the literal using the physical session SQL mode. Native server-side audit/logging remains subject to the server configuration. Password changes are restricted to recognized password-based plugins and follow native IDENTIFIED BY semantics; the UI warns that authentication methods may change. MySQL accounts may also act as roles.
- Submitted or uncertain writes require a refreshed account list; declining the native confirmation retains the reviewed draft. Drop may affect dependent objects. Native restrictions and permissions remain authoritative.
- Reconstructed the pending Tokyo work from the exact GitHub parent because the development host was inaccessible. Added focused validation, real disposable MySQL/MariaDB authentication tests (existing environment gates), and Playwright lifecycle coverage. The reconstructed candidate has not completed fresh typecheck, build, or full CI; do not treat it as accepted or released.

Next increment after verification: native role membership and default-role management.

## Third increment: native role relationships and default roles

- MySQL authorization IDs remain user/host accounts, not heuristically classified roles. MariaDB uses native named roles. CREATE ROLE, direct grant/revoke without ADMIN OPTION, direct incoming/outgoing memberships, and explicit default-role selection (multiple MySQL; one MariaDB or NONE). No SET ROLE on the current connection, mandatory-role/global settings, or effective privilege expansion.
- Load direct relationships from MySQL role_edges/default_roles or MariaDB roles_mapping/default_role with exact identities. Show existing ADMIN OPTION without changing it. Refuse incomplete snapshots (over 500 relationships per direction) rather than allow unreviewed writes. Native permissions are required for system metadata reads.
- One native DCL statement per write, explicit session unlock/confirmation, refreshed snapshot, current/system/PUBLIC account protections, no open transaction, no grant-table writes. Direct role revocation requires clearing a corresponding default first. DROP ROLE requires a typed identity, zero direct members and no default-role references; MySQL additionally requires a locked authorization ID (not proof of role identity). MariaDB CREATE ROLE can natively grant the administrator membership. An explicit, typed role deletion may remove the sole current administrator edge (with ADMIN OPTION), provided no other member or default-role reference exists. Direct changes to protected current/system accounts remain disallowed. The snapshot is best-effort rather than atomic CAS. Native role inheritance can affect other accounts and is not a privilege calculator.
- Verify with unit/driver fixtures, native MySQL/MariaDB opt-in cases and desktop UI coverage. B8.2 exact-head integrated CI and macOS ad-hoc packaging succeeded; five specialized workflows were skipped. Fresh B8.3 CI and real-engine acceptance remain required.
- Native references: https://dev.mysql.com/doc/refman/8.4/en/roles.html ; https://dev.mysql.com/doc/refman/8.4/en/set-default-role.html ; https://mariadb.com/docs/server/reference/sql-statements/account-management-sql-statements/set-default-role ; https://mariadb.com/docs/server/reference/system-tables/the-mysql-database-tables/mysql-roles_mapping-table .

Next increment: MongoDB native user and role administration.

### MariaDB fixture integration

The existing MariaDB 10.11/11.4 disposable fixture now runs the three B8 real-engine account, lifecycle and role tests against its own loopback port. This closes the skipped opt-in coverage without adding a new database container or acceptance workflow. Verification pending on the final candidate.
