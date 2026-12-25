// The panel's one WebSocket to the daemon (`/ws`): it reconnects on its own with a capped
// backoff, and at once when the browser says it is back online or the page is shown again.
// The session cookie authenticates it, so the url is the page's own host.
export const BACKOFF_MS = [500, 1000, 2000, 4000] as const

export interface SocketHandlers {
  onMessage(item: { type: string; [k: string]: unknown }): void
  onClose(): void
}

export interface SocketHandle {
  close(): void
}

export const wsUrl = (loc: Pick<Location, 'protocol' | 'host'> = location): string =>
  `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`

export function connectSocket(handlers: SocketHandlers): SocketHandle {
  let ws: WebSocket | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let attempt = 0
  let stopped = false

  const open = () => {
    timer = null
    const sock = new WebSocket(wsUrl())
    ws = sock
    sock.onmessage = (ev) => {
      let item: unknown
      try { item = JSON.parse(String(ev.data)) } catch { return }
      if (!item || typeof (item as { type?: unknown }).type !== 'string') return
      // A snapshot proves the link works: the next drop starts the backoff over.
      if ((item as { type: string }).type === 'snapshot') attempt = 0
      handlers.onMessage(item as { type: string })
    }
    sock.onclose = () => {
      if (stopped || ws !== sock) return
      ws = null
      handlers.onClose()
      const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]!
      attempt += 1
      timer = setTimeout(open, delay)
    }
    sock.onerror = () => { /* a failed connect is followed by close, which handles it */ }
  }
  open()

  // a retry is waiting: do not wait out the backoff once there is reason to think it would work
  const now = () => {
    if (stopped || !timer || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return
    clearTimeout(timer)
    open()
  }
  window.addEventListener('online', now)
  document.addEventListener('visibilitychange', now)

  return {
    close() {
      stopped = true
      window.removeEventListener('online', now)
      document.removeEventListener('visibilitychange', now)
      if (timer) clearTimeout(timer)
      const sock = ws
      ws = null
      sock?.close()
    },
  }
}
