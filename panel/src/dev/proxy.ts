// The `pnpm dev` proxy speaks to the daemon as the daemon's own page: its origin and
// PLM_TOKEN as a bearer token. It does that only for the dev server's own page. Any
// other origin passes through as it came, with no token, so the daemon refuses it; a
// page on another site must not borrow the token through this proxy.

type Outgoing = { getHeader(n: string): unknown; setHeader(n: string, v: string): void }
type Incoming = { headers: Record<string, string | string[] | undefined> }

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v
}

/** The request came from the dev server's own page. A browser sends no Origin on a
 * same-origin GET, so there it is the Sec-Fetch-Site header that says so. */
export function fromOwnPage(req: Incoming): boolean {
  const host = one(req.headers.host)?.toLowerCase()
  if (!host) return false
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]
  if (!LOOPBACK.has(name)) return false
  const origin = one(req.headers.origin)?.toLowerCase()
  if (origin === undefined) return one(req.headers['sec-fetch-site']) === 'same-origin'
  return origin === `http://${host}`
}

export function speakAsDaemon(daemon: string, token: string | undefined) {
  return (out: Outgoing, req: Incoming): void => {
    if (!fromOwnPage(req)) return
    if (out.getHeader('origin')) out.setHeader('origin', daemon)
    if (token) out.setHeader('authorization', `Bearer ${token}`)
  }
}
