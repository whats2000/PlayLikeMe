// The author's marks of each template (docs/ui-data-contract.md, A template's marks): listed in
// every match node on the template and under a state's conditions, read again each time one opens. A change shows at once and is
// sent at once, with no save. Archive answers with a toast that takes it back; delete (only from the
// archive) hides the mark at once and is sent to the engine only when its toast has gone without
// its undo, so a panel closed before that deletes nothing. A change the engine refuses is put back
// and said in a toast. When the engine says a template's marks changed (a mark made, an archived
// box marked again, the agent's change), a list already read is read again.
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '../api/client'
import type { TemplateMark } from '../api/contract'
import { t } from '../i18n'
import { useConnection } from './connection'
import { useRun } from './run'
import { useToasts } from './toasts'

/** does the live version do what the mark says at `bar`: find a "should match" box, pass over a
 * look-alike; null when it cannot be told */
export function holds(m: TemplateMark, bar: number | null): boolean | null {
  if (m.score === null || bar === null) return null
  return m.label === 'should_match' ? m.score >= bar : m.score < bar
}

const keyOf = (scenario: string, template: string) => `${scenario}\n${template}`

export const useTemplateMarks = defineStore('templateMarks', () => {
  const run = useRun()
  const toasts = useToasts()
  /** the marks as last read, by scenario and template */
  const byKey = ref<Record<string, TemplateMark[]>>({})
  /** marks whose delete waits for its toast to go: hidden meanwhile (key + id) */
  const deleting = ref(new Set<string>())
  /** the mark whose frame the viewer shows */
  const picked = ref<{ template: string; id: string } | null>(null)
  const reads = new Map<string, number>()

  const sid = () => run.doc?.scenario.id ?? ''

  /** the marks of `template` in the open scenario (archived ones too), null until first read */
  function list(template: string): TemplateMark[] | null {
    const key = keyOf(sid(), template)
    const all = byKey.value[key]
    return all ? all.filter((m) => !deleting.value.has(`${key}\n${m.id}`)) : null
  }

  /** read the list again; what was read before shows meanwhile */
  async function load(template: string): Promise<void> {
    const id = sid()
    if (!id) return
    const key = keyOf(id, template)
    const n = (reads.get(key) ?? 0) + 1
    reads.set(key, n)
    try {
      const got = await api.marks(id, template)
      if (reads.get(key) === n) byKey.value = { ...byKey.value, [key]: got }
    } catch (e) {
      if (reads.get(key) !== n) return
      if (!byKey.value[key]) byKey.value = { ...byKey.value, [key]: [] }
      toasts.show(t('tm.failed', { e: e instanceof Error ? e.message : String(e) }))
    }
  }

  const find = (template: string, id: string) => list(template)?.find((m) => m.id === id) ?? null

  function patch(key: string, id: string, p: Partial<TemplateMark>): void {
    const all = byKey.value[key]
    if (all) byKey.value = { ...byKey.value, [key]: all.map((m) => (m.id === id ? { ...m, ...p } : m)) }
  }

  /** change at once, send it; put it back when the engine refuses */
  function change(template: string, id: string, p: Partial<TemplateMark>, body: { label?: TemplateMark['label']; archived?: boolean }): void {
    const scenario = sid()
    const key = keyOf(scenario, template)
    const was = byKey.value[key]?.find((m) => m.id === id)
    if (!was) return
    patch(key, id, p)
    api.changeMark(scenario, template, id, body).catch((e: unknown) => {
      patch(key, id, { label: was.label, archived: was.archived, archived_at: was.archived_at })
      toasts.show(t('tm.failed', { e: e instanceof Error ? e.message : String(e) }))
    })
  }

  function relabel(template: string, id: string, label: TemplateMark['label']): void {
    if (find(template, id)?.label === label) return
    change(template, id, { label }, { label })
  }

  function archive(template: string, id: string): void {
    if (!find(template, id) || find(template, id)!.archived) return
    if (picked.value?.template === template && picked.value.id === id) picked.value = null
    change(template, id, { archived: true, archived_at: new Date().toISOString() }, { archived: true })
    toasts.show(t('tm.archived'), { label: t('tm.undo'), undo: () => restore(template, id) })
  }

  function restore(template: string, id: string): void {
    if (!find(template, id)?.archived) return
    change(template, id, { archived: false, archived_at: null }, { archived: false })
  }

  /** delete an archived mark: gone from the list at once, deleted when its toast has gone */
  function remove(template: string, id: string): void {
    const scenario = sid()
    const key = keyOf(scenario, template)
    const one = `${key}\n${id}`
    if (!find(template, id)?.archived || deleting.value.has(one)) return
    const hide = (on: boolean) => {
      const s = new Set(deleting.value)
      if (on) s.add(one)
      else s.delete(one)
      deleting.value = s
    }
    hide(true)
    let undone = false
    toasts.show(t('tm.deleted'), {
      label: t('tm.undo'),
      undo: () => {
        undone = true
        hide(false)
      },
      gone: async () => {
        if (undone) return
        try {
          await api.deleteMark(scenario, template, id)
          const all = byKey.value[key]
          if (all) byKey.value = { ...byKey.value, [key]: all.filter((m) => m.id !== id) }
        } catch (e) {
          toasts.show(t('tm.failed', { e: e instanceof Error ? e.message : String(e) }))
        }
        hide(false)
      },
    })
  }

  // the engine changed this template's marks: a list already read is read again, so a mark made
  // or marked again shows (an archived box marked again comes back into the list by itself)
  useConnection().on('marks', (item) => {
    const scenario = item.scenario
    const template = item.template
    if (typeof template !== 'string' || scenario !== sid()) return
    if (byKey.value[keyOf(scenario, template)]) void load(template)
  })

  /** show a mark's frame in the viewer; the same one again, or null, goes back to the step */
  function pick(template: string, id: string | null): void {
    picked.value = id === null || (picked.value?.template === template && picked.value.id === id) ? null : { template, id }
  }

  return { byKey, deleting, picked, list, load, find, relabel, archive, restore, remove, pick }
})
