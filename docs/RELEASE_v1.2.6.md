# EX DB v1.2.6 — macOS icon enclosure fix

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
- No changes to database operations, connections or user data.
  The macOS native output must pass CI and visual inspection before
  release. Windows and Linux artwork is unchanged.

Normal release and upgrade gates remain in force.
