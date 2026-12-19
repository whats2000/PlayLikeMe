import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The daemon is up (webServer waited for it): hand its token to the workers. */
export default function globalSetup(): void {
  process.env.PLM_TOKEN = readFileSync(resolve(fileURLToPath(new URL('..', import.meta.url)), process.env.PLM_E2E_WS ?? 'e2e/.ws', 'token'), 'utf-8').trim()
}
