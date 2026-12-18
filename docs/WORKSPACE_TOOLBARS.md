# Grouped desktop toolbars — 2026-12-16

The database workspace had accumulated several rows of equally prominent text
buttons. Import, export, selection and database-management commands competed
with everyday record operations, and narrow windows pushed individual buttons
onto unrelated rows. This follow-up organizes those existing actions into
compact, consistent desktop toolbars.

## Visible changes

- The main workspace uses original SVG line icons above short captions, grouped
  into data tools, database management and workspace actions. Full names and
  shortcut hints remain available through accessible names and tooltips. The
  existing icon-only preference, macOS native controls and draggable title-bar
  regions remain supported.
- Object headings show their database type and context. View tabs, inspector
  controls, read-only/write state, SQL, aggregation and index toolbars share the
  same spacing and icon language.
- The data toolbar keeps locate, edit and filter directly accessible. Secondary
  commands are organized in the menus below; there is no standalone CSV row.
- The result grid groups field/column/search tools, clipboard actions and draft
  undo/redo. Selection actions move into a compact menu. Selection count, image
  display and current-page record navigation form a distinct status group.
- The bottom record toolbar retains direct add/delete/save/cancel/refresh
  controls and separate database pagination. Batch commands are grouped under
  record actions. Current-page record navigation and database pagination remain
  different controls.
- The DDL inspector uses matching copy/export icons and compact panel controls.
  Connection-row connect and menu buttons also use SVGs: the previous middle-dot
  glyphs could overflow a 20 px button under a CJK font and intercept an adjacent
  connect-button click.

## Command locations

| Menu | Existing actions |
| --- | --- |
| Browse | Return to prior filter, continuous browsing, browse configuration |
| Import | Streaming wizard, CSV/JSON or EJSON import, paste new records |
| Export | Streaming wizard, current-page JSON and CSV |
| Data tools | Profiling, generation, multi-table generation, masking, edit history |
| Selection actions | Export selected rows, copy with NULL markers, fill selection |
| Record actions | Duplicate record, bulk insert, change column, batch delete |
| Key tools | Memory analysis, topology, batch TTL, key archive import/export |

Availability continues to depend on the engine, view, selected data, write
permission, busy state and unsaved drafts. Read-only grids retain their existing
omission of write-only fill actions. Menu selection checks the current action
state again before calling the original handler. Database requests, confirmation
flows, transaction guards and clipboard value semantics are unchanged.

## Interaction and responsive layout

Menus support Arrow Up/Down, Home/End, initial-letter navigation, Escape and Tab.
Only one toolbar menu stays open. Escape restores the trigger; Tab continues
from its owner, including inside a modal. Empty or fully disabled menus retain
keyboard focus. Removing or disabling a focused item moves focus to a valid
entry or the menu container without stealing focus from another dialog.

Menus are positioned within the viewport and can open above their trigger.
Their keyboard events do not reach grid editing or workspace shortcuts.
Toolbars use the existing theme colors and compact-density setting. Container
queries progressively hide captions while preserving complete accessible names
and tooltips; the result-grid status group moves as a group on narrow workspaces.

New labels have explicit English and Traditional Chinese translations, with the
existing English fallback for other locales.

## Verification

Six focused browser scenarios passed without retries. They cover readonly gates,
actual export-bridge invocation, menu and main-toolbar keyboard navigation,
single-menu behavior, shortcut isolation, fully disabled menus, and layout at
1440, 1120 and 960 px with both the connection sidebar and DDL inspector open.
Classic light and dark Chinese layouts and an English light layout were checked;
actual rendered screenshots were reviewed.

The existing browser bridge fixture was extracted unchanged into
`tests/fixtures/workbench-bridge.ts`. Existing scenarios retain their functional
assertions and open the appropriate menu before selecting a moved action.
Full current-commit typecheck, build, regression and native-package acceptance
are recorded in [PR #29](https://github.com/xzcode/ex-db/pull/29).

Reference: Navicat's documented [main and object toolbars](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/main_window.html)
and [table data controls](https://www.navicat.com/manual/online_manual/en/navicat_18/win_manual/data_rdbms.html).
This change uses EX DB's own components and icons.
