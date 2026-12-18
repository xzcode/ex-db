/** Presentation-only commands. Database permissions remain with their owners. */
export interface UiToolMenuItem {
  id: string
  label: string
  icon?: string
  disabled?: boolean
  checked?: boolean
  separator?: boolean
  danger?: boolean
  shortcut?: string
  title?: string
}

let nextMenuId = 0
export function toolbarMenuId() { return `exdb-tool-menu-${++nextMenuId}` }
