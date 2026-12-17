// Whether something in this page took a key (called `preventDefault` on it).
//
// The panel's keys that answer from anywhere (Esc, F7, F8, ← →, Enter) yield to a field, a menu
// or a component that took the key first. They cannot go by `defaultPrevented`: VS Code's built-in
// browser, where the panel runs, marks the keys VS Code binds (Esc, F8) handled from outside the
// page, so those keys did nothing at all. Only a `preventDefault` made by this page's own code,
// third-party components included, counts here.

// one record per page, kept on the page itself, so a module loaded again (a dev reload) still reads it
const KEY = Symbol.for('plm.takenHere')
type Holder = { [KEY]?: WeakSet<Event> }

function install(): WeakSet<Event> {
  const taken = new WeakSet<Event>()
  const native = Event.prototype.preventDefault
  Event.prototype.preventDefault = function (this: Event): void {
    taken.add(this)
    native.call(this)
  }
  return taken
}

const taken = ((globalThis as Holder)[KEY] ??= install())

/** did code in this page take `e` (outside markers, such as VS Code's, do not count) */
export function takenHere(e: Event): boolean {
  return taken.has(e)
}
