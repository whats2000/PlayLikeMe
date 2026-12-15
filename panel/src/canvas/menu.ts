// The canvas' right-click menu. This version only views: every editing item is listed (so the
// author learns where it will be), locked, and says why. Labels are i18n keys. Every view item
// carries an icon; editing items carry only their lock.
import type { MenuIcon } from '../components/menuIcons'

/** what was right-clicked: on level 1 a state, an any-time lane, a group or empty space; on
 * level 2 a pipeline node, an event group or empty space */
export type MenuTarget = 'state' | 'lane' | 'node' | 'group' | 'empty'

export interface MenuEntry {
  id: string
  /** i18n key */
  label: string
  /** drawn before the label (view items only) */
  icon?: MenuIcon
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
  /** level 1: the node right-clicked is collapsed into its title */
  collapsed?: boolean
  /** the group right-clicked is folded */
  folded?: boolean
  /** level 2: the node is evaluated at this step (its preview always shows) */
  evaluated?: boolean
  /** level 2: the node's preview is open */
  expanded?: boolean
  /** level 2: something on it was dragged from the automatic layout (its reset applies) */
  moved?: boolean
}

const edit = (id: string, key?: string): MenuEntry => ({ id, label: `menu.${id}`, key, edit: true, locked: true, tip: EDIT_TIP })
const SEP: MenuEntry = { id: 'sep', label: '', sep: true }

export function canvasMenu(c: MenuContext): MenuEntry[] {
  const fit: MenuEntry = { id: 'fit', label: 'menu.fit', key: '.', icon: 'fit' }
  const back: MenuEntry = { id: 'back', label: 'menu.back', key: 'Backspace', icon: 'back' }
  const mini: MenuEntry = { id: 'minimap', label: 'canvas.minimap', on: c.minimap, icon: 'map' }
  const fold: MenuEntry = { id: 'fold', label: c.folded ? 'canvas.unfold' : 'canvas.fold', icon: c.folded ? 'plus' : 'minus' }
  const reset: MenuEntry = { id: 'reset', label: 'canvas.resetLayout', icon: 'reset' }
  if (c.level === 1) {
    if (c.target === 'state' || c.target === 'lane')
      return [
        ...(c.target === 'state' ? [{ id: 'enter', label: 'menu.enter', key: 'Enter', icon: 'enter' as const }] : []),
        { id: 'collapse', label: c.collapsed ? 'menu.expand' : 'menu.collapse', icon: 'minus' },
        fit,
        SEP,
        edit('rename'),
        edit('params'),
        edit('copy', 'Ctrl+C'),
        edit('disable'),
        edit('delete', 'Del'),
      ]
    if (c.target === 'group') return [fold, fit, SEP, edit('addNode'), edit('addGroup'), edit('deleteGroup', 'Del')]
    return [
      edit('addNode'),
      edit('addGroup'),
      edit('paste', 'Ctrl+V'),
      SEP,
      fit,
      { id: 'foldAll', label: 'menu.foldAll', icon: 'minus' },
      { id: 'unfoldAll', label: 'menu.unfoldAll', icon: 'plus' },
      reset,
      mini,
    ]
  }
  if (c.target === 'node') {
    const preview: MenuEntry = c.evaluated
      ? { id: 'preview', label: 'menu.previewOff', disabled: true, tip: 'menu.previewMust', icon: 'minus' }
      : { id: 'preview', label: c.expanded ? 'menu.previewOff' : 'menu.previewOn', icon: c.expanded ? 'minus' : 'plus' }
    return [preview, fit, back, SEP, edit('params'), edit('bypass'), edit('copy', 'Ctrl+C'), edit('delete', 'Del')]
  }
  if (c.target === 'group')
    return [fold, fit, back, SEP, edit('moveUp'), edit('moveDown'), edit('addNode'), edit('disableEvent'), edit('deleteEvent', 'Del')]
  // level 2's reset puts back only this level, and never the script; greyed until something moved
  const reset2: MenuEntry = c.moved ? { ...reset, tip: 'canvas.resetL2Tip' } : { ...reset, disabled: true, tip: 'canvas.resetL2None' }
  return [edit('addNode'), edit('addEvent'), edit('paste', 'Ctrl+V'), SEP, fit, back, reset2, mini]
}
