// The nodes a scenario brings itself (`local.<name>`, written in its own `nodes/` folder) among what
// a state, an event or a node is made of. One may be a child in another node's settings.

/** every `local.*` node in `x`, each once, in the order they are met */
export function ownNodes(x: unknown): string[] {
  const out = new Set<string>()
  const look = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(look)
    if (typeof v !== 'object' || v === null) return
    for (const [k, y] of Object.entries(v)) {
      if (k !== 'node' || typeof y !== 'string') look(y)
      else if (y.startsWith('local.')) out.add(y)
    }
  }
  look(x)
  return [...out]
}

/** its name as the author wrote it */
export const shortNode = (node: string): string => node.replace(/^local\./, '')
