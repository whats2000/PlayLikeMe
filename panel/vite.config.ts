import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type ProxyOptions } from 'vite'

// The daemon `pnpm dev` talks to; PLM_DAEMON points it at another one. The daemon only
// answers its own host and origin with its token, and the page here never gets its token
// cookie (that hand-off happens on the daemon's own `/?token=`), so the proxy speaks as the
// daemon's page: its host and origin, and PLM_TOKEN as a bearer token.
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
const daemon = env.PLM_DAEMON ?? 'http://127.0.0.1:47690'
const token = env.PLM_TOKEN

type OutgoingReq = { getHeader(n: string): unknown; setHeader(n: string, v: string): void }
type Emitter = { on(event: 'proxyReq' | 'proxyReqWs', fn: (req: OutgoingReq) => void): void }

const asDaemon = (ws = false): ProxyOptions => ({
  target: daemon,
  ws,
  changeOrigin: true,
  headers: token ? { authorization: `Bearer ${token}` } : undefined,
  configure: (proxy) => {
    const own = (req: OutgoingReq) => {
      if (req.getHeader('origin')) req.setHeader('origin', daemon)
    }
    const p = proxy as unknown as Emitter
    p.on('proxyReq', own)
    p.on('proxyReqWs', own)
  },
})

export default defineConfig({
  base: './',
  plugins: [vue(), tailwindcss()],
  server: {
    // the e2e daemon renames folders in its workspace; a watcher holding them open on
    // Windows makes that fail while `pnpm dev` runs
    watch: { ignored: ['**/e2e/.ws/**', '**/test-results/**', '**/playwright-report/**'] },
    proxy: {
      '/api': asDaemon(),
      '/ws': asDaemon(true),
      '/frames': asDaemon(),
    },
  },
})
