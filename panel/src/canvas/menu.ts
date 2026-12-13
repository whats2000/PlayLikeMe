// The canvas' right-click menu. This version only views: every editing item is listed (so the
// author learns where it will be), locked, and says why. Labels are i18n keys.

/** what was right-clicked: on level 1 a state, an any-time lane, a group or empty space; on
 * level 2 a pipeline node, an event group or empty space */
export type MenuTarget = 'state' | 'lane' | 'node' | 'group' | 'empty'

export interface MenuEntry {
  id: string
  /** i18n key */
  label: string
  /** the shortcut shown at the right */
  key?: string
  /** an editing item: always locked in this version */
  edit?: boolean
  locked?: boolean
  /** a view item that does not apply here (with `tip` saying why) */
  disabled?: boolean
  /** i18n key of the tooltip */
  tip?: string
  /** a switch that is on */
  on?: boolean
  sep?: boolean
}

export const EDIT_TIP = 'menu.editLater'

export interface MenuContext {
  level: 1 | 2
  target: MenuTarget
  minimap: boolean
  /** the group right-clicked is folded */
  folded?: boolean
  /** level 2: the node is evaluated at this step (its preview always shows) */
  evaluated?: boolean
  /** level 2: the node's preview is open */
  expanded?: boolean
}

const edit = (id: string, key?: string): MenuEntry => ({ id, label: `menu.${id}`, key, edit: true, locked: true, tip: EDIT_TIP })
const SEP: MenuEntry = { id: 'sep', label: '', sep: true }

export function canvasMenu(c: MenuContext): MenuEntry[] {
  const fit: MenuEntry = { id: 'fit', label: 'menu.fit', key: '.' }
  const back: MenuEntry = { id: 'back', label: 'menu.back', key: 'Backspace' }
  const mini: MenuEntry = { id: 'minimap', label: 'canvas.minimap', on: c.minimap }
  const fold: MenuEntry = { id: 'fold', label: c.folded ? 'canvas.unfold' : 'canvas.fold' }
  if (c.level === 1) {
    if (c.target === 'state' || c.target === 'lane')
      return [
        ...(c.target === 'state' ? [{ id: 'enter', label: 'menu.enter', key: 'Enter' }] : []),
        fit,
        SEP,
        edit('rename'),
        edit('params'),
        edit('copy', 'Ctrl+C'),
        edit('disable'),
        edit('delete', 'Del'),
      ]
    if (c.target === 'group') return [fold, fit, SEP, edit('addNode'), edit('addGroup'), edit('deleteGroup', 'Del')]
    return [edit('addNode'), edit('addGroup'), edit('paste', 'Ctrl+V'), SEP, fit, { id: 'reset', label: 'canvas.resetLayout' }, mini]
  }
  if (c.target === 'node') {
    const preview: MenuEntry = c.evaluated
      ? { id: 'preview', label: 'menu.previewOff', disabled: true, tip: 'menu.previewMust' }
      : { id: 'preview', label: c.expanded ? 'menu.previewOff' : 'menu.previewOn' }
    return [preview, fit, back, SEP, edit('params'), edit('bypass'), edit('copy', 'Ctrl+C'), edit('delete', 'Del')]
  }
  if (c.target === 'group')
    return [fold, fit, back, SEP, edit('moveUp'), edit('moveDown'), edit('addNode'), edit('disableEvent'), edit('deleteEvent', 'Del')]
  return [edit('addNode'), edit('addEvent'), edit('paste', 'Ctrl+V'), SEP, fit, back, mini]
}
