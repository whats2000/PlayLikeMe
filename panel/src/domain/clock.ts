// Wall-clock times as the log and the timeline say them: today's without a day, yesterday's by name.
import { i18n } from '../i18n'

const two = (n: number) => String(n).padStart(2, '0')
const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0)

/** '' for today, "Yesterday", or 12/17 */
export function dayName(ms: number, now = Date.now()): string {
  const back = Math.round((midnight(now) - midnight(ms)) / 86_400_000)
  const d = new Date(ms)
  return back <= 0 ? '' : back === 1 ? i18n.global.t('timeline.yesterday') : `${d.getMonth() + 1}/${d.getDate()}`
}
export function clock(ms: number, seconds = true): string {
  const d = new Date(ms)
  return `${two(d.getHours())}:${two(d.getMinutes())}${seconds ? `:${two(d.getSeconds())}` : ''}`
}
export const dayClock = (ms: number, seconds = false): string => [dayName(ms), clock(ms, seconds)].filter(Boolean).join(' ')
