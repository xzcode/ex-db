# B1 — Connection management and resource navigation

## Reference and scope

The [Navicat 18 main-window manual](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/main_window.html)
describes navigation search, engine/active-object filters, starred connections,
flattened connection groups, locating the active object, collapse-all and
table elements. The [connection manual](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/connection.html)
and [keyboard guide](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/hot_keys.html)
inform the existing connection setup and keyboard workflows. B1 implements
the relevant local navigation interactions in EX DB, not a proprietary UI clone.

| Interaction | EX DB B1 implementation |
| --- | --- |
| Star/unstar saved connections | Context menu and connection manager; validated metadata in existing encrypted config, preserved in connection backups |
| Show starred connections | Independent toggle, combinable with text/engine/active filters |
| Engine filter | All six supported database engines |
| Active-object filter | Connected sessions; selected objects and open tabs with their ancestor paths |
| Navigation search | Connection name, host, engine and group; loaded object names, localized categories and loaded table-element metadata |
| Flatten connections | Toggle group presentation without changing membership; persisted locally |
| Group management | Existing create/move/exclude/drop-empty behavior plus nonempty/empty group rename; one encrypted store commit for saved connection members |
| Locate active object | Clear conflicting filters, expand its connection/group and actual catalog ancestor path, focus and scroll to the object |
| Collapse all | Collapse connection groups, sessions and object branches, without closing tabs or disconnecting |
| Table subtrees | Lazy native fields, indexes and foreign keys/constraints for eligible MySQL, MariaDB, SQLite and ClickHouse tables |
| Keyboard interaction | Arrow Up/Down, Home/End, Left/Right, Enter on elements, existing Shift+F10 context menus |

Table element arrows are distinct from opening the table's data tab.
Double-click or Enter on a field opens the existing native table designer
on the fields page with the selected field. Index and constraint entries
open their corresponding design page. The native structure and write
permission checks still apply. Redis and MongoDB do not get fictitious
relational fields or foreign-key folders.

Search operates only on catalog/structure metadata already retrieved by
explicit navigation; it never silently connects to servers, opens data
tabs, queries row contents or scans unloaded objects. Matching ancestor
paths auto-expand during filtering without overwriting ordinary expansion
state. Locate may load the necessary real catalog branches, never execute
the current query or alter its editor buffer. For an unsaved query it
locates the query folder rather than inventing a saved object.

Explicit connection-tree refresh refreshes roots and previously visible
expanded catalog branches. Cached table-element metadata is invalidated
on refresh and structure change; expand again to retrieve current details.
Group rename preserves connection identity and credentials; the app still
uses the existing profile storage and security boundary.

## Validation

- 30 related unit cases covering navigation paths, combined filters, native
  structure metadata, star backup round-trip, existing connection form,
  locale and workspace recovery.
- Six distinct targeted Playwright cases cover the two B1 workflows plus
  connection colors/groups, root context menu/manager, independent session
  expansion, and restored workspaces. A combined-filter edge case and
  initial designer-field binding were corrected during testing; startup
  readiness and the actual designer row were verified by the final tests.
- Typecheck and production build are required; fresh full CI and packaged
  application validation remain the release gates.
- Scope: navigation over loaded metadata, not a server-wide discovery or
  data search engine. Object-level virtual groups, multi-selection object
  operations, field-context DDL shortcuts and broader object management
  belong to B2/B3. This does not change existing per-engine table designer
  capabilities or execution/transaction restrictions.
