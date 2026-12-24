import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ENGINES, portOf, workspaceOf } from './engines'

/** Every engine is up (webServer waited for the last): hand their tokens to the workers. */
export default async function globalSetup(): Promise<void> {
  const panel = fileURLToPath(new URL('..', import.meta.url))
  for (const i of ENGINES) {
    const until = Date.now() + 60_000
    while (!(await fetch(`http://127.0.0.1:${portOf(i)}/api/ping`).then(() => true, () => false))) {
      if (Date.now() > until) throw new Error(`engine ${i} did not start`)
      await new Promise((r) => setTimeout(r, 200))
    }
  }
  process.env.PLM_TOKENS = ENGINES.map((i) => readFileSync(resolve(panel, workspaceOf(i), 'token'), 'utf-8').trim()).join(',')
}
