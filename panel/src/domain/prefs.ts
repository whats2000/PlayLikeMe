// Panel preferences (sizes, dock side, last target...) live in localStorage
// under `plm.`; they never go into the scenario. Anything unreadable or of the
// wrong shape is ignored and the caller's fallback is used.

const PREFIX = 'plm.'

export function load<T>(key: string, fallback: T, valid: (x: unknown) => x is T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    if (raw === null) return fallback
    const value: unknown = JSON.parse(raw)
    return valid(value) ? value : fallback
  } catch {
    return fallback
  }
}

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    // storage full or blocked: preferences are a convenience, not state
  }
}
