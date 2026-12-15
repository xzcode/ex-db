# B10 — Workspace UI and interaction consistency

B9 candidate d8a66f8 passed integrated CI, all 172 UI cases, native MongoDB dry-run/remapping and three-platform packaging, plus macOS ad-hoc validation. Five release-only jobs skipped on the PR; no release.

## B10.1 Configurable keyboard commands
Portable physical-key chords, platform Primary modifier, a single registry for workspace and query-editor commands. Preference capture, explicit disable/reset, reserved basic edit/system chords, duplicate conflict checks, validated persisted settings and backward-compatible defaults. Query editor run/current/stop/select and saved-query save/save-as use the registry; existing result Alt+number remains separate. Global actions are blocked in visible dialogs and respect active workspace, busy state and draft-close guards. Global refresh F5 replaces the sidebar-local Ctrl/Cmd+R shortcut; Ctrl/Cmd+R remains a query-editor alternate execution shortcut. Native OS window commands are not overridden. No arbitrary commands or auto execution. First command palette entry is added; search and navigation refinements follow. Fresh cumulative CI required.

Remaining B10: searchable command palette and toolbar, object-tab controls/pin/order and restoration, layout density/sidebar preferences and dialog/menu interaction consistency, final verification.
