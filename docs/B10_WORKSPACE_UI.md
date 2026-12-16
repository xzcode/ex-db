# B10 — Workspace UI and interaction consistency

B9 candidate d8a66f8 passed integrated CI, all 172 UI cases, native MongoDB dry-run/remapping and three-platform packaging, plus macOS ad-hoc validation. Five release-only jobs skipped on the PR; no release.

## B10.1 Configurable keyboard commands
Portable physical-key chords, platform Primary modifier, a single registry for workspace and query-editor commands. Preference capture, explicit disable/reset, reserved basic edit/system chords, duplicate conflict checks, validated persisted settings and backward-compatible defaults. Query editor run/current/stop/select and saved-query save/save-as use the registry; existing result Alt+number remains separate. Global actions are blocked in visible dialogs and respect active workspace, busy state and draft-close guards. Global refresh F5 replaces the sidebar-local Ctrl/Cmd+R shortcut; Ctrl/Cmd+R remains a query-editor alternate execution shortcut. Native OS window commands are not overridden. No arbitrary commands or auto execution. First command palette entry is added; search and navigation refinements follow. Fresh cumulative CI required.

Remaining at the B10.1 checkpoint: searchable command palette and toolbar, object-tab controls/pin/order and restoration, layout density/sidebar preferences and dialog/menu interaction consistency, final verification.

## B10.2 Searchable commands and context navigation

Searchable keyboard-first command palette includes workspace commands, open objects and connected sessions; disabled actions remain unavailable, no arbitrary SQL or background catalog search. Real command handlers and shortcut labels are shared; add migration, comparison, maintenance and catalog actions. Database and tab menus support Arrow/Home/End/Escape keyboard navigation.

## B10.3 Object tab organization

Pin/unpin, stable pinned-first order, same-group drag and explicit movement, close current/other/left/right/all unpinned tabs. Existing draft-close prompts are collected before removing tabs; canceled batches leave tabs present, though explicitly saved drafts remain saved. Workspace snapshots retain pinned flags and order when recovery is enabled; no extra auto execution or write unlock. The existing twelve-tab resource cap is retained. Refresh retains dirty tabs for databases no longer visible. Fresh CI required.

## B10.4 Appearance and layout

Independent application chrome font, size, standard/compact density, icon-only toolbar option, persistent sidebar visibility and keyboard access. Existing dark, black, gray, light, soft-light, classic-light and system theme tokens remain unchanged. Preserve editor and record-grid font/row preferences, native macOS title controls and horizontal overflow for long localized toolbars. Sidebar search and locate reveal a hidden sidebar; no closing/reconnecting to hide it.

## B10.5 Interaction consistency

Unified top toolbar dispatches the same typed commands as the palette and shortcuts. Shared status strip exposes the active session, read-only/write-enabled state, open transaction, selected database/object and count of busy sessions without issuing queries. Arrow/Home/End/Escape movement on connection, database and object-tab menus, Tab containment in visible ARIA modals, safe initial focus on core confirmation/preferences dialogs and guarded focus restoration. Existing database write confirmation, native confirmation windows and per-dialog close guards remain authoritative. No global Enter-to-confirm or Escape override on arbitrary dialogs. Existing object-tab resource limit remains.

## B10.6 Acceptance scope

All B10 UI implementation groups are present. Added targeted shortcut migration/conflict tests, tab ordering/closure tests, command palette/keyboard preference/appearance UI tests. New UI labels have explicit English and Traditional Chinese translations; other locales retain the existing English fallback. B10.1/2/3 intermediate typecheck passed on 6d10980; final cumulative CI required. No master merge or release. B11 implementation is tracked in [B11 scope and verification](B11_ADVANCED_MANAGEMENT.md); B12–B13 remain separate proposed work.

## B10.7 Follow-up during B11 integration (2026-12-15)

The following corrections accompany the cumulative development candidate:

- **Focus resolver typing:** `PreferencesDialog.vue` converts an absent
  `querySelector` result from `null` to `undefined`, matching the shared
  `useDialogFocus` callback contract and allowing its existing fallback to handle
  a missing active preference tab.
- **Toolbar regression assertions:** desktop smoke and browser UI checks replace
  the obsolete total of four toolbar children with assertions for the named
  sidebar, command-palette, preferences and migration/comparison controls.
  The checks continue to verify the required controls, settings persistence,
  native macOS title-bar regions and layout.
- **Pinned-tab fixture setup:** the B10 command-palette/tab test explicitly enables
  its two-collection MongoDB fixture (`users` and `audit`) and enters the
  collections category before opening those objects. This corrects test setup;
  the pin/unpin and batch-close product behavior and its assertions are preserved.

The earlier B9 acceptance and B10 intermediate typecheck references above remain
historical checkpoints. These corrections do not by themselves establish a new
acceptance result. Current worktree verification is recorded in
[B11 verification](B11_ADVANCED_MANAGEMENT.md); cumulative CI and native-package
acceptance are recorded against the resulting commit in
[PR #29](https://github.com/xzcode/ex-db/pull/29).

## B10.8 Grouped desktop toolbars (2026-12-16)

Main workspace tools, object operations, result-grid selection actions and the
DDL inspector now use consistent SVG icons and grouped desktop controls.
Secondary import/export/data/record/key actions use keyboard-accessible menus;
frequent record controls remain direct. Responsive layouts retain all actions
with both side panels open, and CJK-font overflow in the connection-row menu
button is fixed. Existing write permissions and confirmations remain in force.
See [command locations, interaction and verification](WORKSPACE_TOOLBARS.md).
