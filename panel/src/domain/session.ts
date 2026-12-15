// What this tab keeps across a reload (F5, a hot reload): the composer's words, judgements and
// marks until they are sent. sessionStorage under the `plm.` prefix, per tab; a corrupt or
// unexpected entry is ignored.
const PREFIX = 'plm.'

export function loadSession<T>(key: string, ok: (x: unknown) => x is T): T | null {
  try {
    const raw = sessionStorage.getItem(PREFIX + key)
    if (raw === null) return null
    const v: unknown = JSON.parse(raw)
    return ok(v) ? v : null
  } catch {
    return null
  }
}

export function saveSession(key: string, value: unknown): void {
  try {
    if (value === null) sessionStorage.removeItem(PREFIX + key)
    else sessionStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    /* full or unavailable: the composer still works, it just does not come back after a reload */
  }
}
