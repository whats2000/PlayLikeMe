// The engines the e2e runs on, one a worker: the tests of one worker never wait for another's reads,
// nor see what they changed. Read by playwright.config.ts, global-setup.ts and helpers.ts alike.

/** How many tests run side by side, each on its own engine (PLM_E2E_WORKERS sets another number). */
export const WORKERS = Math.max(1, Number(process.env.PLM_E2E_WORKERS ?? 3) || 1)

// Two runs in one checkout need a port, a workspace and a build each: PLM_E2E_PORT, PLM_E2E_WS and
// PLM_E2E_DIST (folders, from panel/) set a second run's; runstart-port.spec's is PLM_PORT_WS.
const FIRST = Number(process.env.PLM_E2E_PORT ?? 47690)
const WS = process.env.PLM_E2E_WS ?? 'e2e/.ws'

/** engine `i`'s port: the first's, then 11, 12, ... above it (47691 to 47700 are used by others) */
export const portOf = (i: number) => (i === 0 ? FIRST : FIRST + 10 + i)
/** engine `i`'s workspace, a folder from panel/ (fixture.py names them the same way) */
export const workspaceOf = (i: number) => (i === 0 ? WS : `${WS}-${i}`)
export const ENGINES = Array.from({ length: WORKERS }, (_, i) => i)
/** the engine of the worker this runs in (with more workers than engines, some share one) */
export const mine = () => Number(process.env.TEST_PARALLEL_INDEX ?? 0) % WORKERS

/** The suite in blocks, one a part of the panel: `pnpm e2e --project=composer` runs one. A spec in
 * no block is in `shell`, so none is ever left out. */
export const BLOCKS: Record<string, string[]> = {
  canvas: ['canvas', 'canvas-panes', 'canvas-slow', 'collapse', 'fold', 'incident-node', 'keys', 'l2drag', 'l2follow', 'l2step', 'level2', 'outline', 'own-code', 'selection', 'shiftsnap', 'step-action'],
  inspector: ['evidence', 'f8', 'incident-flyout', 'inspector', 'inspector-bottom', 'inspector-parity', 'template-marks'],
  run: ['log', 'long', 'runstart', 'runstart-launch', 'runstart-more', 'runstart-port', 'status', 'timeline'],
  composer: ['agent', 'composer-resize', 'dismiss', 'inbox', 'marks', 'vscode-keys'],
  scenarios: ['add-scenario', 'draft-archive', 'frame-keep', 'manage-scenarios', 'scenarios', 'trust', 'versions'],
  checklist: ['checklist', 'checklist-motion', 'checklist-parity'],
}
