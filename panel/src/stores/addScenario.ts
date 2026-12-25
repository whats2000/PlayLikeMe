// Adding a scenario from the scenario list: a new empty one, or one cloned from a git address. The
// work belongs to this store, so it goes on when the list closes: `done` says what came of it and
// the list opens it, or offers it in a toast when it has been closed meanwhile. What is typed stays
// until it is used. The daemon has the last word on every name and address; what is judged here only
// saves the author a round trip.
import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef } from 'vue'
import { api, ApiError } from '../api/client'
import { useConnection } from './connection'

export type AddKind = 'new' | 'install'
/** why it was not added: a key under `runs.add.err` */
export interface AddRefusal {
  key: string
  args: Record<string, string>
}
/** the daemon's codes the panel has words for; any other failure reads as `failed` */
const WORDED = ['badName', 'taken', 'badAddr', 'not_found', 'no_scenario', 'installed', 'installing']
const NAME = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u

export const useAddScenario = defineStore('addScenario', () => {
  const conn = useConnection()
  /** the row that is a field now */
  const kind = ref<AddKind | null>(null)
  const texts = reactive<Record<AddKind, string>>({ new: '', install: '' })
  /** what is under way, and the address of an install */
  const busy = ref<AddKind | null>(null)
  let address = ''
  const refused = shallowRef<AddRefusal | null>(null)
  /** the last one added (a new object each time) */
  const done = shallowRef<{ id: string; kind: AddKind } | null>(null)
  /** counts the refusals, for the field to take the keyboard back */
  const failed = ref(0)

  /** what is wrong: the daemon's refusal, else a name that cannot be one, said as it is typed */
  const problem = computed<AddRefusal | null>(() => {
    if (refused.value) return refused.value
    const name = kind.value === 'new' ? texts.new.trim() : ''
    if (!name) return null
    if (!NAME.test(name)) return { key: 'badName', args: {} }
    const same = conn.status.find((e) => e.id.toLowerCase() === name.toLowerCase())
    return same ? { key: 'taken', args: { s: same.id } } : null
  })
  const canAdd = computed(() => !!kind.value && !busy.value && !conn.offline && !problem.value && !!texts[kind.value].trim())

  function open(k: AddKind): void {
    if (busy.value) return
    refused.value = null
    kind.value = k
  }
  /** the field becomes its row again; work under way keeps it */
  function close(): void {
    if (busy.value) return
    refused.value = null
    kind.value = null
  }
  /** the text changed: the last refusal was about another one */
  function typed(): void {
    refused.value = null
  }

  async function submit(): Promise<void> {
    const k = kind.value
    if (!k || !canAdd.value) return
    const text = texts[k].trim()
    busy.value = k
    address = text
    try {
      const { id } = k === 'new' ? await api.createScenario(text) : await api.installScenario(text)
      texts[k] = ''
      kind.value = null
      done.value = { id, kind: k }
    } catch (e) {
      const code = e instanceof ApiError ? e.code : null
      if (code === 'cancelled') return
      refused.value = { key: code && WORDED.includes(code) ? code : 'failed', args: { s: e instanceof ApiError ? (e.scenario ?? '') : '' } }
      failed.value++
    } finally {
      busy.value = null
    }
  }
  /** End the install under way: its own answer then says it was cancelled (or that it was done first). */
  async function cancel(): Promise<void> {
    if (busy.value !== 'install') return
    await api.cancelInstall(address).catch(() => {}) // not told: the install goes on, and still shows
  }

  /** A form asked for from outside the list (the empty canvas): the list opens on it. `from` is
   * what was pressed, so that press is not taken for a click outside the list. */
  const asked = shallowRef<{ kind: AddKind; from: HTMLElement } | null>(null)
  function ask(k: AddKind, from: HTMLElement): void {
    if (busy.value) return
    open(k)
    asked.value = { kind: k, from }
  }

  return { kind, texts, busy, problem, canAdd, done, failed, asked, open, ask, close, typed, submit, cancel }
})
