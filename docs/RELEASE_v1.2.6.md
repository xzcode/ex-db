# EX DB v1.2.6 — macOS icon and inline relational insert

- Preserve the approved EX Brand V2.4 artwork, all pinned platform exports,
  the legacy ICNS and the existing app identity.
- Generate an opaque, edge-to-edge Icon Composer square from the approved
  artwork rather than nesting a pre-rounded, inset PNG inside a second
  background tile. Maintain the aspect ratio and original center design.
- Validate the actual system-resolved macOS icon's artwork scale against
  the new full-bleed layer. The previously published v1.2.5 native evidence
  has a database disk approximately 44.8% of the tile width, versus 54.2%
  in the new reference (ratio 0.83). The acceptance gate rejects that
  inset geometry even when the image has valid color and code signing.
- MySQL and MariaDB table browsing now stages a new record directly in
  the grid, including empty tables. The existing bottom toolbar saves or
  cancels that new row. Tab navigates fields, Enter saves, and Escape cancels.
  No whole-record JSON editor is required for new SQL records.
- Omitted/default, explicit NULL, empty string and typed values remain
  distinct; automatic and generated fields are handled by the actual
  server metadata. BIGINT/DECIMAL remain exact strings, and temporal
  values are validated without a JavaScript Date conversion. Binary and
  geometry values requiring special handling can still be inserted in SQL.
- An explicit single-row insert may use all server defaults; bulk-import
  validation is unchanged. Native write confirmation and the bound SQL
  execution path are retained. Cancelled confirmation and rejected writes
  keep the draft. Recovery of older SQL insert drafts uses the new row.
  MongoDB retains its document editor; SQLite and ClickHouse insertion
  interfaces are unchanged.
- The macOS native output must pass CI and visual inspection before
  release. Windows and Linux artwork is unchanged.

Normal release and upgrade gates remain in force.
