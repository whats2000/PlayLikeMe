/** A keydown that something outside the page has marked handled, as VS Code's built-in browser
 * does to the keys VS Code binds (Esc, F8): `defaultPrevented` is true, yet nothing in the page
 * called `preventDefault`. */
export function outsideTaken(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  Object.defineProperty(e, 'defaultPrevented', { get: () => true })
  return e
}
