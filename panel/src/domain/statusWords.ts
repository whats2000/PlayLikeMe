// The status sentence in words: the bold kind and the grey reason, as the title bar says them. The
// agent's handoff says the same, so a stuck run reads stuck with its reason there too.
import type { Status } from './status'

type Tr = (key: string, args?: Record<string, unknown>) => string

export const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`
export const limitText = (ms: number) => (ms % 1000 === 0 ? `${ms / 1000}s` : `${(ms / 1000).toFixed(1)}s`)

/** the daemon's reason for a run it does not host and whose log shows no stop: another daemon runs it, or none (uidata.NOT_HERE) */
export const NOT_HERE = 'not running in this daemon'

const KNOWN: Record<string, string> = {
  'end of frames': 'status.reasonEnd',
  'stopped by the user': 'status.reasonUser',
  'stopped by the author': 'status.reasonUser',
  // the stop reason of a daemon restart (daemon/restart.py): the run carries on in the new process
  restart: 'status.reasonRestart',
  [NOT_HERE]: 'status.reasonNotHere',
}

/** pause kinds with their own words (the daemon's sentence goes to the tooltip) */
const PAUSE_KINDS: Record<string, string> = {
  unknown_state: 'status.kind.unknown_state',
  transition_timeout: 'status.kind.timeout',
  node_error: 'status.kind.error',
}
/** a logged reason as the sentence says it: a known one in panel words; the daemon's own English
 * sentence as "reason in the tip" (the tip, and the agent, get it whole); anything else as given */
function whyOf(reason: string, t: Tr): { t: string; raw: string } {
  if (!reason) return { t: '', raw: '' }
  const known = KNOWN[reason]
  if (known) return { t: t(known), raw: '' }
  if (/[A-Za-z]{3,}/.test(reason)) return { t: t('status.whyMore'), raw: reason }
  return { t: reason, raw: '' }
}

/** the grey reason (without the wait's seconds), and the raw sentence it stands for. `locale`: the
 * panel's language; a waiting run's sentence the daemon sent in it is the raw one (the tip), the
 * English `reason` otherwise */
export function reasonOf(s: Status, t: Tr, locale?: string): { t: string; raw: string } {
  const said = locale ? s.reasons?.[locale] : undefined
  if (said && (s.kind === 'held' || s.kind === 'paused')) {
    if (s.kind === 'paused' && s.pauseKind && PAUSE_KINDS[s.pauseKind]) return { t: t(PAUSE_KINDS[s.pauseKind]!), raw: said }
    return { t: t('status.whyMore'), raw: said }
  }
  if (s.pending) return { t: '', raw: '' }
  if (s.kind === 'failed' && s.wait) return { t: t('status.timeout'), raw: '' }
  if (s.outOfView) return { t: t('status.outOfView'), raw: said ?? s.reason }
  if (s.kind === 'running') return { t: s.reason ? t('status.in', { s: s.reason }) + (s.event ? ` · ${s.event}` : '') : t('status.unknownScreen'), raw: '' }
  if (s.kind === 'idle') return { t: t('status.noRun'), raw: '' }
  if (s.kind === 'starting') return { t: s.reason ? t('status.connecting', { t: s.reason }) : '', raw: '' }
  if (s.kind === 'waiting' || s.kind === 'loading') return { t: '', raw: '' }
  if (s.kind === 'unreadable') return { t: '', raw: s.reason }
  if (s.kind === 'paused' && s.pauseKind && PAUSE_KINDS[s.pauseKind]) return { t: t(PAUSE_KINDS[s.pauseKind]!), raw: s.reason }
  const w = whyOf(s.reason, t)
  if (w.t) return w
  if (s.kind === 'held') return { t: t(s.yielded ? 'status.yieldTip' : 'status.heldBy'), raw: '' }
  return { t: s.kind === 'paused' || s.kind === 'failed' ? t('status.noReason') : '', raw: '' }
}
export const reasonText = (s: Status, t: Tr, locale?: string): string => reasonOf(s, t, locale).t

/** why a step paused, for the inspector's alert: the sentence in the panel's language when the daemon
 * sent it (`reasons`), the English one in an English panel; else the pause kind in panel words (or
 * "reason in the tip") with the English sentence as the raw one, for the tooltip. Never a raw English
 * sentence inline in another language. `reason` stays the English sentence, which the agent gets. */
export function pauseWords(
  p: { kind?: string | null; reason: string; reasons?: Record<string, string> | null },
  t: Tr,
  locale: string,
): { t: string; raw: string } {
  if (locale === 'en') return { t: p.reasons?.en || p.reason, raw: '' }
  const said = p.reasons?.[locale]
  if (said) return { t: said, raw: '' }
  const kind = p.kind ? PAUSE_KINDS[p.kind] : undefined
  if (kind) return { t: t(kind), raw: p.reason }
  if (/[A-Za-z]{3,}/.test(p.reason)) return { t: t('status.whyMore'), raw: p.reason }
  return { t: p.reason, raw: '' }
}

/** what an incident was, short, for a tip: its kind in panel words (also in an English panel); a kind
 * with no words of its own is said as `pauseWords` says it */
export function incidentWords(p: { kind?: string | null; reason: string }, t: Tr, locale: string): string {
  const kind = p.kind ? PAUSE_KINDS[p.kind] : undefined
  return kind ? t(kind) : pauseWords(p, t, locale).t
}

/** the bold kind, the reason as the sentence shows it (a wait: elapsed / limit), and the raw
 * sentence a worded reason stands for */
export function statusWords(s: Status, t: Tr, locale?: string): { tx: string; why: string; raw: string } {
  // 暫停中… / 繼續中… / 停止中…: a pressed control, until the run's status answers
  if (s.pending) return { tx: t(`ctl.ing.${s.pending}`), why: '', raw: '' }
  // 開始中: a start of this panel, connecting to the tab it names
  const tx =
    s.kind === 'waiting' && s.wait
      ? `${t('status.waiting')} ${s.wait.state}`
      : s.kind === 'starting' && s.reason
        ? t('status.begin')
        : s.kind === 'held' && s.yielded
          ? t('status.yielded')
          : t(`status.${s.kind}`)
  const w = s.kind === 'waiting' ? s.wait : undefined
  if (w) return { tx, why: t('status.waitFull', { e: secs(w.elapsedMs), l: limitText(w.limitMs) }), raw: '' }
  const r = reasonOf(s, t, locale)
  return { tx, why: r.t, raw: r.raw }
}
