// One Esc, one action: the first active layer in this order handles it.
export const LAYERS = ['marking', 'popover', 'flyout', 'reader', 'review', 'selection', 'inspector'] as const
export type Layer = (typeof LAYERS)[number]

interface Entry {
  layer: Layer
  isActive: () => boolean
  run: () => void
}

const entries = new Set<Entry>()

/** Add a handler for `layer`; returns the function that removes it. */
export function register(layer: Layer, isActive: () => boolean, run: () => void): () => void {
  const e: Entry = { layer, isActive, run }
  entries.add(e)
  return () => entries.delete(e)
}

/** is any handler of `layer` active now (marking yields its Esc to a menu open over it) */
export function isOn(layer: Layer): boolean {
  for (const e of entries) if (e.layer === layer && e.isActive()) return true
  return false
}

function textFieldHasFocus(): boolean {
  const el = document.activeElement
  if (!(el instanceof HTMLElement)) return false
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable
}

/** Run the first active layer. False when nothing handled it, including when a
 * text field has focus: the field acts on its own Esc first. */
export function handleEscape(): boolean {
  if (textFieldHasFocus()) return false
  for (const layer of LAYERS)
    for (const e of entries)
      if (e.layer === layer && e.isActive()) {
        e.run()
        return true
      }
  return false
}
