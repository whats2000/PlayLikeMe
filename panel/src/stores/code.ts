// A scenario's own code (the files in its `nodes/` folder), to read only. The canvas marks what runs
// it, and the reader shows it over the canvas (CodeReader). It is read in the version the canvas
// shows, so the lines are those the step ran; a draft's is read while that draft is reviewed.
// An engine from before scenarios had code says nothing of it, and then nothing is marked.
import { defineStore } from 'pinia'
import { computed, shallowRef, watch } from 'vue'
import { api } from '../api/client'
import type { CodeFile, CodeNode, ScenarioCode } from '../api/contract'
import type { CodeLines } from '../domain/codeRef'
import { ownNodes } from '../domain/ownNodes'
import { t } from '../i18n'
import { useConnection } from './connection'
import { useInspector } from './inspector'
import { useLayout } from './layout'
import { useReview } from './review'
import { useRun } from './run'
import { useToasts } from './toasts'

export interface Reading {
  id: string
  /** the version read: `v3`, `live` or `draft/2` */
  ref: string
  files: CodeFile[]
  /** the file open, by its path */
  file: string
  /** the lines it was opened at */
  from?: number
  to?: number
}
const isDraft = (ref: string) => ref.startsWith('draft/')

export const useCode = defineStore('code', () => {
  const conn = useConnection()
  const run = useRun()
  const scn = computed(() => run.doc?.scenario ?? null)
  /** the version the canvas shows */
  const ref_ = computed(() => {
    const s = scn.value
    if (!s) return 'live'
    const n = s.version ?? conn.live[s.id]?.live
    return n == null ? 'live' : `v${n}`
  })
  /** whether what runs its own code is marked as such */
  const marked = computed(() => !!scn.value && typeof conn.status.find((e) => e.id === scn.value!.id)?.code === 'boolean' && ownNodes(scn.value).length > 0)

  // ---- reading ---------------------------------------------------------------------------------
  /** what was read, by scenario and version: a version never changes, a draft does and is not kept */
  const kept = shallowRef<Record<string, ScenarioCode>>({})
  const keyOf = (id: string, ref: string) => `${id} ${ref}`
  const going = new Map<string, Promise<ScenarioCode>>()
  function load(id: string, ref: string): Promise<ScenarioCode> {
    const key = keyOf(id, ref)
    const had = kept.value[key]
    if (had) return Promise.resolve(had)
    const now = going.get(key)
    if (now) return now
    const p = api
      .scenarioCode(id, ref)
      .then((code) => {
        // only the scenario on screen's: another's is read again when it is looked at
        if (/^v\d+$/.test(ref)) kept.value = { ...Object.fromEntries(Object.entries(kept.value).filter(([k]) => k.startsWith(`${scn.value?.id} `))), [key]: code }
        return code
      })
      .finally(() => going.delete(key))
    going.set(key, p)
    return p
  }
  watch(
    () => (marked.value ? ([scn.value!.id, ref_.value] as const) : null),
    // read ahead, so it opens at once; when that fails, opening it says why
    (at) => void (at && load(...at).catch(() => {})),
    { immediate: true },
  )
  /** where a node is written, once the version on the canvas is read */
  const where = (node: string): CodeNode | null => kept.value[keyOf(scn.value?.id ?? '', ref_.value)]?.nodes.find((n) => n.node === node) ?? null

  // ---- the reader ------------------------------------------------------------------------------
  const reading = shallowRef<Reading | null>(null)
  /** what the reader shows: nothing while another scenario is on screen, and it is there again after */
  const shown = computed(() => (reading.value && reading.value.id === scn.value?.id ? reading.value : null))
  /** the last one asked for is the one that opens */
  let asked = 0
  async function show(ref: string, pick: (code: ScenarioCode) => Pick<Reading, 'file' | 'from' | 'to'> | null): Promise<boolean> {
    const id = scn.value?.id
    if (!id) return false
    const n = ++asked
    let code: ScenarioCode
    try {
      code = await load(id, ref)
    } catch (e) {
      if (n === asked) useToasts().show(t('trust.readFailed', { e: e instanceof Error ? e.message : String(e) }))
      return false
    }
    const at = n === asked ? pick(code) : null
    if (!at) return false
    // it lies over the canvas: nothing else may cover that
    useLayout().maximised = false
    useInspector().flyOpen = false
    reading.value = { id, ref, files: code.files, ...at }
    return true
  }
  /** the file that does the work first, not the one that lists it */
  function first(code: ScenarioCode): Pick<Reading, 'file'> | null {
    const f = code.files.find((x) => x.path.endsWith('.py') && !x.path.endsWith('__init__.py')) ?? code.files[0]
    return f ? { file: f.path } : null
  }
  const open = () => show(ref_.value, first)
  /** the lines of one of its nodes */
  const openNode = (node: string) =>
    show(ref_.value, (code) => {
      const at = code.nodes.find((n) => n.node === node)
      return at ? { file: at.file, from: at.from, to: at.to } : first(code)
    })
  /** lines a mark names, in the version they were read in; false: they are not there any more */
  const openLines = (x: CodeLines) => show(x.ref, (code) => (code.files.some((f) => f.path === x.file) ? { file: x.file, from: x.from, to: x.to } : null))
  /** one file of a version, as a draft's review names it */
  const openFile = (ref: string, file: string) => show(ref, (code) => (code.files.some((f) => f.path === file) ? { file } : first(code)))
  /** a tab: another file of what is open */
  function turn(file: string): void {
    const r = reading.value
    if (r && r.file !== file) reading.value = { id: r.id, ref: r.ref, files: r.files, file }
  }
  function close(): void {
    asked++ // and nothing still being read opens after it
    reading.value = null
  }

  // the canvas went to another version (another run, or a draft gone live): the same file there
  watch(
    () => [scn.value?.id, ref_.value] as const,
    ([id, ref]) => {
      const r = reading.value
      if (r && r.id === id && r.ref !== ref && !isDraft(r.ref)) void openFile(ref, r.file)
    },
  )
  // a draft's code belongs to its review, and to the change it was opened from: the next one is on
  // the canvas, which it would hide
  const review = useReview()
  watch(
    () => [review.number, review.at] as const,
    (_n, [was]) => void (was !== null && reading.value?.ref === `draft/${was}` && close()),
  )
  watch(
    () => conn.status,
    (all) => void (reading.value && !all.some((e) => e.id === reading.value!.id) && close()),
  )

  return { ref: ref_, marked, where, shown, open, openNode, openLines, openFile, turn, close }
})
