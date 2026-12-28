<script setup lang="ts">
// A scenario's own code over the canvas, to read only: its files as tabs, a node's lines selected.
// Lines are picked by selecting their text or on their numbers (click, drag, Shift+click; Shift+↑ ↓
// and Ctrl+A from the keyboard), and 問 AI under them marks them and asks. A mark on lines keeps its
// box here. Ctrl+F finds in the whole file (the browser's own search would miss the lines that are
// not drawn). Esc: the search, then lines picked by hand, then the reader.
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Tab from 'primevue/tab'
import TabList from 'primevue/tablist'
import Tabs from 'primevue/tabs'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { codeLines, codeMark, linesName } from '../domain/codeRef'
import { register } from '../domain/escStack'
import { takenHere } from '../domain/takenHere'
import { useCode } from '../stores/code'
import { useInbox } from '../stores/inbox'
import { useMarks } from '../stores/marks'
import { CodeView, type LineBox, type Lines } from './codeView'

const { t } = useI18n()
const code = useCode()
const marks = useMarks()

const root = ref<HTMLElement | null>(null)
const body = ref<HTMLElement | null>(null)
const file = computed(() => code.shown?.files.find((f) => f.path === code.shown?.file) ?? null)
/** the view drawn now; one that fades out keeps its own until it is gone */
let cv: CodeView | null = null
const views = new Map<Element, CodeView>()

// ---- the lines picked --------------------------------------------------------------------------
/** `given`: the lines it was opened at. Esc closes the reader over those, and only lets go of others. */
const picked = shallowRef<(Lines & { given?: boolean }) | null>(null)
/** the button waits for the end of the press */
const picking = ref(false)
function onPick(l: Lines | null, done: boolean): void {
  picking.value = !done
  if (l?.from !== picked.value?.from || l?.to !== picked.value?.to || picked.value?.given) picked.value = l
}
const target = (l: Lines) => {
  const x = { ref: code.shown?.ref ?? '', file: code.shown?.file ?? '', from: l.from, to: l.to }
  return { ref: codeMark(x), name: linesName(x) }
}
/** a box round every marked part of this file, and round what is picked (to be marked next) */
const boxes = computed<LineBox[]>(() => {
  const all = new Map<string, LineBox>()
  if (picked.value) all.set(target(picked.value).ref, { ...target(picked.value), from: picked.value.from, to: picked.value.to })
  for (const m of marks.marks) {
    const at = m.target.kind === 'dom' || m.target.kind === 'around' ? codeLines(m.target.ref) : null
    if (at && at.ref === code.shown?.ref && at.file === code.shown.file) all.set(codeMark(at), { ref: codeMark(at), name: linesName(at), from: at.from, to: at.to })
  }
  return [...all.values()]
})
function ask(): void {
  if (!picked.value) return
  // it is about the code, not why a draft goes back
  useInbox().dropReturn()
  marks.say({ kind: 'dom', ...target(picked.value) }, (tok) => `${tok} ${t('trust.askLines')}`)
}

// ---- the search --------------------------------------------------------------------------------
const finding = ref(false)
const q = ref('')
const field = ref<{ $el: HTMLInputElement } | null>(null)
const hits = shallowRef<{ from: number; to: number }[]>([])
const hit = ref(-1)
async function openFind(): Promise<void> {
  if (!cv || file.value?.text == null) return
  q.value = cv.selected() || q.value
  finding.value = true
  await nextTick()
  field.value?.$el.focus()
  field.value?.$el.select()
}
function closeFind(): void {
  finding.value = false
  cv?.focus()
}
function toHit(i: number): void {
  if (!hits.value.length) return
  hit.value = (i + hits.value.length) % hits.value.length
  cv?.reveal(hits.value[hit.value]!.from, 'center')
}
watch([finding, q, file], () => {
  hits.value = finding.value ? (cv?.find(q.value) ?? []) : []
  hit.value = -1
  toHit(0)
}, { flush: 'post' })

// ---- opening and closing -----------------------------------------------------------------------
/** what had the focus when it opened: it goes back there */
let opener: Element | null = null
watch(
  () => !!code.shown,
  (on) => void (on && (opener = document.activeElement)),
  { flush: 'sync' },
)
watch(
  [body, () => code.shown],
  ([el, r], [was]) => {
    if (!el || !r) {
      cv = null
      return
    }
    const fresh = el !== was
    if (fresh) {
      cv = new CodeView(el, { label: t('trust.codeOf', { s: r.id }), onPick, onAsk: ask, lineMark: (n) => target({ from: n, to: n }) })
      views.set(root.value!, cv)
      finding.value = false
    }
    const text = file.value?.text?.replace(/\n$/, '') ?? ''
    cv!.show(text, r.file.endsWith('.py'))
    const last = cv!.lines
    picking.value = false
    picked.value = r.from && r.from <= last ? { from: r.from, to: Math.min(r.to ?? r.from, last), given: true } : null
    draw()
    if (r.from) cv!.toLine(r.from)
    root.value?.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    // a tab keeps the focus while the files are looked through
    if (fresh || !root.value?.contains(document.activeElement)) cv!.focus()
  },
  { flush: 'post' },
)
const draw = () =>
  cv?.look({
    picked: picked.value,
    ask: picked.value && !picking.value ? t('trust.askLinesGo') : null,
    boxes: boxes.value,
    hits: hits.value,
    hit: hit.value,
  })
watch([picked, picking, boxes, hits, hit, () => t('trust.askLinesGo')], draw, { flush: 'post' })

/** closed: the focus that was in it goes back to what opened it, else to the canvas */
watch(
  () => !!code.shown,
  async (on) => {
    if (on || !(root.value?.contains(document.activeElement) || document.activeElement === document.body)) return
    const to = opener instanceof HTMLElement && opener !== document.body && opener.isConnected ? opener : null
    await nextTick()
    const el = to?.isConnected ? to : document.querySelector<HTMLElement>('[data-region="canvas"] canvas[tabindex]')
    el?.focus({ preventScroll: true })
  },
  { flush: 'pre' },
)
function gone(el: Element): void {
  views.get(el)?.destroy()
  views.delete(el)
}

const offEsc = register(
  'reader',
  () => !!code.shown,
  () => {
    if (finding.value) closeFind()
    else if (picked.value && !picked.value.given) picked.value = null
    else code.close()
  },
)
onBeforeUnmount(() => {
  offEsc()
  for (const el of [...views.keys()]) gone(el)
})

function onKey(e: KeyboardEvent): void {
  if (takenHere(e)) return
  const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey
  if (ctrl && e.code === 'KeyF') void openFind()
  else if (!(e.target as Element | null)?.closest?.('.cm-content') || !file.value?.text) return
  else if (ctrl && e.code === 'KeyA') onPick({ from: 1, to: cv!.lines }, true)
  else if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) cv!.stretch(e.key === 'ArrowDown' ? 1 : -1, picked.value)
  else return
  e.preventDefault()
}
function onFindKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') closeFind()
  else if (e.key === 'Enter') toHit(hit.value + (e.shiftKey ? -1 : 1))
  else return
  e.preventDefault()
  e.stopPropagation()
}
</script>

<template>
  <Transition name="cr" @after-leave="gone">
    <div v-if="code.shown" ref="root" class="cr" role="region" :aria-label="t('trust.codeOf', { s: code.shown.id })" data-testid="code-reader" @keydown="onKey">
      <div class="cr-h">
        <Tabs class="cr-tabs" :value="code.shown.file" select-on-focus @update:value="code.turn(String($event))">
          <TabList :show-navigators="false" :pt="{ activeBar: { style: 'display:none' } }">
            <Tab v-for="f in code.shown.files" :key="f.path" :value="f.path" class="cr-tab" :data-file="f.path">{{ f.path.replace(/^nodes\//, '') }}</Tab>
          </TabList>
        </Tabs>
        <Button v-tooltip.bottom="t('trust.close')" class="cr-x" variant="text" severity="secondary" data-a="close" :aria-label="t('trust.closeAria')" @click="code.close()">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </Button>
      </div>
      <p v-if="file && file.text === null" class="cr-no">{{ t('trust.notText') }}</p>
      <div v-show="!file || file.text !== null" ref="body" class="cr-b" />
      <div v-if="finding" class="cr-find" data-mark-skip>
        <InputText ref="field" v-model="q" size="small" :aria-label="t('trust.find')" :placeholder="t('trust.find')" @keydown="onFindKey" />
        <span class="cr-n" role="status">{{ q ? (hits.length ? `${hit + 1}/${hits.length}` : t('trust.findNone')) : '' }}</span>
        <Button v-tooltip.bottom="t('trust.findPrev')" class="cr-x" variant="text" severity="secondary" data-a="find-prev" :disabled="!hits.length" :aria-label="t('trust.findPrev').split(' · ')[0]" @click="toHit(hit - 1)">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 10 8 5.5l4.5 4.5" /></svg>
        </Button>
        <Button v-tooltip.bottom="t('trust.findNext')" class="cr-x" variant="text" severity="secondary" data-a="find-next" :disabled="!hits.length" :aria-label="t('trust.findNext').split(' · ')[0]" @click="toHit(hit + 1)">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 6 8 10.5 12.5 6" /></svg>
        </Button>
        <Button v-tooltip.bottom="t('trust.close')" class="cr-x" variant="text" severity="secondary" data-a="find-close" :aria-label="t('trust.closeAria')" @click="closeFind">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </Button>
      </div>
    </div>
  </Transition>
</template>

<style>
/* (what CodeMirror draws has no scope of Vue's) */
.cr {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--fg);
}
.cr-enter-active,
.cr-leave-active {
  transition: opacity var(--motion) var(--ease);
}
.cr-leave-active {
  pointer-events: none;
}
.cr-enter-from,
.cr-leave-to {
  opacity: 0;
}
.cr-h {
  flex: none;
  box-sizing: border-box;
  height: 36px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-right: 4px;
  border-bottom: 1px solid var(--border);
  background: var(--side);
}
.cr .cr-tabs {
  flex: 1;
  min-width: 0;
  height: 100%;
}
.cr .p-tablist,
.cr .p-tablist-content {
  height: 100%;
}
.cr .p-tablist-tab-list {
  width: max-content;
  height: 100%;
  border: 0;
  background: none;
}
.cr .cr-tab.p-tab {
  flex: none;
  height: 100%;
  margin: 0;
  padding: 0 12px;
  border: 0;
  border-right: 1px solid var(--border);
  border-radius: 0;
  background: transparent;
  color: var(--muted);
  font-size: 12px;
  font-weight: 400;
  transition: none;
}
.cr .cr-tab.p-tab:hover {
  color: var(--fg);
}
.cr .cr-tab.p-tab[aria-selected='true'] {
  background: var(--bg);
  color: var(--fg);
  box-shadow: inset 0 2px 0 var(--accent);
}
.cr .p-button.cr-x {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 7px;
  border-radius: 6px;
  color: var(--fg);
}
.cr .p-button.cr-x:hover {
  background: color-mix(in srgb, var(--fg) 7%, transparent);
}
.cr svg {
  display: block;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.cr :is(button, .p-tab):focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.cr-no {
  margin: 0;
  padding: 16px;
  color: var(--muted);
  font-size: 12.5px;
}
.cr-b {
  flex: 1;
  min-height: 0;
}
.cr .cm-editor {
  height: 100%;
  background: none;
  color: var(--fg);
  outline: none;
}
.cr .cm-editor .cm-scroller {
  overflow-x: hidden;
  font: 12px/20px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.cr .cm-editor .cm-content {
  padding: 8px 0 220px;
}
.cr .cm-editor .cm-line {
  padding: 0 12px 0 0;
}
.cr .cm-editor .cm-gutters {
  border: 0;
  background: none;
  color: var(--muted);
}
.cr .cm-editor .cm-lineNumbers .cm-gutterElement {
  box-sizing: border-box;
  min-width: 44px;
  padding: 0 12px 0 0;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.cr .cm-editor .cm-lineNumbers .cm-gutterElement:hover,
.cr .cm-editor .cm-lineNumbers .cm-gutterElement.cr-on {
  color: var(--fg);
}
.cr .cm-editor .cr-on {
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}
.cr .cm-editor .cm-line {
  position: relative;
}
.cr-hit {
  border-radius: 2px;
  background: color-mix(in srgb, var(--warn) 30%, transparent);
}
.cr-hit-on {
  outline: 1px solid var(--warn);
}
.cr .cr-boxes {
  pointer-events: none;
}
.cr-ask {
  position: absolute;
  top: calc(100% + 2px);
  right: 12px;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  font: 12px system-ui, sans-serif;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  animation: cr-in 120ms var(--ease);
}
.cr-ask:hover {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
}
@keyframes cr-in {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
}
.cr-find {
  position: absolute;
  top: 40px;
  right: 12px;
  z-index: 1;
  max-width: calc(100% - 24px);
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
}
.cr-find .p-inputtext {
  flex: 0 1 180px;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  font-size: 12px;
}
.cr-n {
  min-width: 48px;
  padding: 0 4px;
  color: var(--muted);
  font-size: 11.5px;
  text-align: center;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
@media (prefers-reduced-motion: reduce) {
  .cr-ask {
    animation: none;
  }
}
</style>
