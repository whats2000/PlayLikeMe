// The run settings this computer may set above the scenario's (the engine's scenario/run_settings.py
// holds the same names and ranges). One added here gets its row in the start box and its line in a handoff.
import type { RunSettings } from '../api/contract'

export type RunSettingKey = keyof RunSettings

export interface RunSetting {
  key: RunSettingKey
  /** its name in the words (`start.more.<word>`) and in a handoff's `runtime` */
  word: 'pause' | 'stall' | 'grace'
  /** seconds: from 1 to this */
  max: number
  /** 0 is off: its row has a switch */
  off?: boolean
}

export const RUN_SETTINGS: readonly RunSetting[] = [
  { key: 'resume_after_idle_ms', word: 'pause', max: 120, off: true },
  { key: 'frame_stall_ms', word: 'stall', max: 60 },
  { key: 'unknown_grace_ms', word: 'grace', max: 60 },
]
