import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type ProxyOptions } from 'vite'

// The daemon `pnpm dev` talks to; PLM_DAEMON points it at another one. The daemon only
// answers its own host and origin with its token, and the page here never gets its token
// cookie (that hand-off happens on the daemon's own `/?token=`), so the proxy speaks as the
// daemon's page: its host and origin, and PLM_TOKEN as a bearer token.
const daemon = process.env.PLM_DAEMON ?? 'http://127.0.0.1:47690'
const token = process.env.PLM_TOKEN

const asDaemon = (ws = false): ProxyOptions => ({
  target: daemon,
  ws,
  changeOrigin: true,
  headers: token ? { authorization: `Bearer ${token}` } : undefined,
  configure: (proxy) => {
    const own = (req: { getHeader(n: string): unknown; setHeader(n: string, v: string): void }) => {
      if (req.getHeader('origin')) req.setHeader('origin', daemon)
    }
    proxy.on('proxyReq', own)
    proxy.on('proxyReqWs', own)
  },
})

export default defineConfig({
  base: './',
  plugins: [vue(), tailwindcss()],
  server: {
    proxy: {
      '/api': asDaemon(),
      '/ws': asDaemon(true),
      '/frames': asDaemon(),
    },
  },
})
