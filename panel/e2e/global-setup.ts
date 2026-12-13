import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The daemon is up (webServer waited for it): hand its token to the workers. */
export default function globalSetup(): void {
  process.env.PLM_TOKEN = readFileSync(fileURLToPath(new URL('./.ws/token', import.meta.url)), 'utf-8').trim()
}
