// The status sentence in words: the bold kind and the grey reason, as the title bar says them. The
// agent's handoff says the same, so a stuck run reads stuck with its reason there too.
import type { Status } from './status'

type Tr = (key: string, args?: Record<string, unknown>) => string

export const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`
export const limitText = (ms: number) => (ms % 1000 === 0 ? `${ms / 1000}s` : `${(ms / 1000).toFixed(1)}s`)

const KNOWN: Record<string, string> = {
  'end of frames': 'status.reasonEnd',
  'stopped by the user': 'status.reasonUser',
  'stopped by the author': 'status.reasonUser',
  // the daemon's word for a run another daemon (or none) is running (uidata.NOT_HERE)
  'not running in this daemon': 'status.reasonNotHere',
}

/** the grey reason (without the wait's seconds) */
export function reasonText(s: Status, t: Tr): string {
  if (s.kind === 'failed' && s.wait) return t('status.timeout')
  if (s.kind === 'running') return s.reason ? t('status.in', { s: s.reason }) : t('status.unknownScreen')
  if (s.kind === 'idle') return t('status.noRun')
  if (s.kind === 'starting') return s.reason ? t('status.connecting', { t: s.reason }) : ''
  if (s.kind === 'waiting') return ''
  const known = KNOWN[s.reason]
  if (known) return t(known)
  if (s.reason) return s.reason
  return s.kind === 'paused' || s.kind === 'failed' ? t('status.noReason') : ''
}

/** the bold kind, and the reason as the sentence shows it (a wait: elapsed / limit) */
export function statusWords(s: Status, t: Tr): { tx: string; why: string } {
  // 開始中: a start of this panel, connecting to the tab it names
  const tx =
    s.kind === 'waiting' && s.wait
      ? `${t('status.waiting')} ${s.wait.state}`
      : s.kind === 'starting' && s.reason
        ? t('status.begin')
        : t(`status.${s.kind}`)
  const w = s.kind === 'waiting' ? s.wait : undefined
  return { tx, why: w ? t('status.waitFull', { e: secs(w.elapsedMs), l: limitText(w.limitMs) }) : reasonText(s, t) }
}
