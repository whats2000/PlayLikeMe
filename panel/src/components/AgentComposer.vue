<script setup lang="ts">
// The title bar's agent icon and the composer it opens. The composer grows out of the icon with the
// focus in its text field; ×, Esc or a click outside fold it back into the icon and keep the words
// and judgements. Its header says where the author is (attached for them); 預覽 shows the exact
// text the agent receives; 交給 agent (or Ctrl+Enter) records the handoff with the daemon. Tab
// stays inside it: × → text → 預覽 → 交給 agent, round again.
import Button from 'primevue/button'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { numberRuns, TRANSITION } from '../domain/handoff'
import { register } from '../domain/escStack'
import { useAgent } from '../stores/agent'
import { useConnection } from '../stores/connection'
import { useRunStart } from '../stores/runStart'
import { useRunStatus } from '../composables/useRunStatus'

const { t } = useI18n()
const agent = useAgent()
const conn = useConnection()
const rs = useRunStart()
// the handoff's 執行狀態 is the title bar's status sentence (a stuck run says stuck, with why)
const { status } = useRunStatus()
watch(status, (s) => (agent.runStatus = s), { immediate: true })

const btn = ref<HTMLButtonElement | null>(null)
const box = ref<HTMLElement | null>(null)
const ta = ref<HTMLTextAreaElement | null>(null)
const pv = ref(false)

const n = computed(() => agent.judgements.length)
const btnTip = computed(() => (n.value ? t('ag.badgeTip', { n: n.value }, n.value) : t('ag.open')))
const sendTip = computed(() => (conn.offline ? t('ag.offlineTip') : !agent.hasSomething ? t('ag.emptyTip') : t('ag.sendTip')))
const runs = computed(() => numberRuns(agent.preview))
const asName = (as: string) => (as === TRANSITION ? t('judge.transition') : as)

// -- where it opens: under the icon, its right edge on the icon's, inside the window -------------
const pos = ref<Record<string, string>>({})
function place(): void {
  const b = btn.value?.getBoundingClientRect()
  if (!b) return
  const vw = window.innerWidth
  const w = Math.min(360, vw - 12)
  const left = Math.max(6, Math.min(vw - w - 6, b.right - w))
  pos.value = {
    top: `${b.bottom + 4}px`,
    left: `${left}px`,
    width: `${w}px`,
    maxHeight: `${Math.max(160, window.innerHeight - b.bottom - 50)}px`,
    transformOrigin: `${b.left + b.width / 2 - left}px -4px`,
  }
}

// the bar reflows while it is open (a control appears or goes): the box follows the icon
let ro: ResizeObserver | undefined
function watchBar(on: boolean): void {
  ro?.disconnect()
  ro = undefined
  const bar = btn.value?.parentElement
  if (!on || !bar || typeof ResizeObserver === 'undefined') return
  ro = new ResizeObserver(() => place())
  // a control that comes or goes resizes its neighbours (the bar's gap): any of them moves the icon
  for (const el of [bar, ...bar.children]) ro.observe(el)
}

function toggle(): void {
  agent.open = !agent.open
}
/** fold back into the icon; `focus`: the keyboard goes back to it (×, Esc) */
function close(focus: boolean): void {
  agent.open = false
  if (focus) btn.value?.focus({ preventScroll: true })
}

watch(
  () => agent.open,
  async (on) => {
    watchBar(on)
    if (!on) return
    // one floating box at a time: the run start box folds away (the versions list watches this too)
    if (rs.isOpen) rs.close()
    place()
    await nextTick()
    ta.value?.focus({ preventScroll: true })
  },
  { immediate: true },
)

const focusables = () =>
  [...(box.value?.querySelectorAll<HTMLElement>('button:not(:disabled), textarea') ?? [])].filter((x) => x.tabIndex >= 0)

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    close(true)
  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    e.stopPropagation()
    void agent.send()
  } else if (e.key === 'Tab') {
    const f = focusables()
    if (!f.length) return
    const i = f.indexOf(document.activeElement as HTMLElement)
    e.preventDefault()
    const next = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : i < 0 || i === f.length - 1 ? 0 : i + 1
    f[next].focus({ preventScroll: true })
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
    // typing moves the caret, never the step
    e.stopPropagation()
  }
}

// a click outside folds it; the click still does what it does there (a node is selected)
function outside(e: PointerEvent): void {
  if (!agent.open) return
  const el = e.target as Element | null
  if (!el || box.value?.contains(el) || btn.value?.contains(el) || el.closest?.('.gc-toast')) return
  agent.open = false
}
const offEsc = register('popover', () => agent.open, () => close(true))
onMounted(() => {
  document.addEventListener('pointerdown', outside, true)
  window.addEventListener('resize', place)
})
onBeforeUnmount(() => {
  offEsc()
  ro?.disconnect()
  document.removeEventListener('pointerdown', outside, true)
  window.removeEventListener('resize', place)
})

function dropJudgement(seq: number): void {
  agent.drop(seq)
  ta.value?.focus({ preventScroll: true })
}
</script>

<template>
  <button
    ref="btn"
    v-tooltip.bottom="btnTip"
    type="button"
    class="ag-btn"
    data-agent
    aria-haspopup="dialog"
    :aria-expanded="agent.open"
    :aria-label="t('ag.aria')"
    @click="toggle"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 8V4H8" /><rect width="16" height="12" x="4" y="8" rx="2" /><path d="M2 14h2M20 14h2M15 13v2M9 13v2" />
    </svg>
    <span v-if="n" class="ag-n">{{ n }}</span>
  </button>
  <Teleport to="body">
    <Transition name="ag">
      <div v-if="agent.open" ref="box" class="ag" role="dialog" :aria-label="t('ag.aria')" :style="pos" @keydown="onKey">
        <div class="ag-h">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
          <span v-tooltip.bottom="t('ag.whereTip')" class="ag-where">{{ agent.where }}</span>
          <Button
            v-tooltip.bottom="t('ag.close')"
            class="ag-x"
            variant="text"
            severity="secondary"
            size="small"
            data-a="close"
            :aria-label="t('ag.close')"
            @click="close(true)"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </Button>
        </div>
        <textarea ref="ta" v-model="agent.text" :placeholder="t('ag.placeholder')" :aria-label="t('ag.textAria')" />
        <div v-if="agent.judgements.length" class="ag-j">
          <div v-for="j in agent.judgements" :key="j.seq" class="ag-jr">
            <span>{{ t('judge.line', { n: j.seq, s: asName(j.as) }) }}</span>
            <Button
              v-tooltip.bottom="t('judge.remove')"
              class="ag-jx"
              variant="text"
              severity="secondary"
              size="small"
              :aria-label="t('judge.remove')"
              @click="dropJudgement(j.seq)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </Button>
          </div>
        </div>
        <div class="ag-pv" :class="{ on: pv }">
          <div>
            <pre v-show="pv" data-preview><template v-for="(r, i) in runs" :key="i"><span v-if="r.num" class="nb">{{ r.text }}</span><template v-else>{{ r.text }}</template></template></pre>
          </div>
        </div>
        <div class="ag-acts">
          <Button v-tooltip.bottom="t('ag.previewTip')" class="ag-text" size="small" data-a="preview" :aria-pressed="pv" @click="pv = !pv">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
            <span>{{ t('ag.preview') }}</span>
          </Button>
          <span class="ag-sp" />
          <span v-tooltip.bottom="agent.canSend ? undefined : sendTip" class="ag-w">
            <Button
              v-tooltip.bottom="agent.canSend ? sendTip : undefined"
              class="ag-accent"
              size="small"
              data-a="send"
              :disabled="!agent.canSend"
              @click="agent.send()"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4z" /><path d="M22 2 11 13" /></svg>
              <span>{{ t('ag.send') }}</span>
            </Button>
          </span>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* the title bar's icon button: 28 x 28, as the inspector toggle beside it */
.ag-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
.ag-btn:hover {
  background: color-mix(in srgb, var(--fg) 7%, transparent);
  color: var(--fg);
}
.ag-btn[aria-expanded='true'] {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
  color: var(--fg);
}
.ag-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.ag-btn svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ag-n {
  position: absolute;
  right: -1px;
  top: 0;
  min-width: 15px;
  height: 15px;
  box-sizing: border-box;
  padding: 0 3px;
  border-radius: 8px;
  background: var(--review);
  color: #fff;
  font-size: 10px;
  line-height: 15px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
:root.dark .ag-n {
  color: #10131a;
}
</style>

<style>
/* teleported to <body>: not scoped */
.ag {
  position: fixed;
  z-index: 1100;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow: auto;
  padding: 8px;
  background: var(--card);
  color: var(--fg);
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.18);
  font-size: 12.5px;
}
.ag-enter-active,
.ag-leave-active {
  transition:
    transform var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.ag-leave-active {
  transition-timing-function: ease-in;
}
.ag-enter-from,
.ag-leave-to {
  opacity: 0;
  transform: scale(0.6);
}
.ag svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
/* the header row is the icon button's height: where you are, then × as the inspector's (28 x 28, 4 px from the edge) */
.ag-h {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  margin: -4px -4px 0 0;
  font-size: 11.5px;
  color: var(--muted);
}
.ag-h > svg {
  width: 13px;
  height: 13px;
  flex: none;
}
.ag-where {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ag .p-button.ag-x,
.ag .p-button.ag-jx {
  width: 28px;
  height: 28px;
  flex: none;
  padding: 0;
  color: var(--muted);
}
.ag .p-button.ag-x svg,
.ag .p-button.ag-jx svg {
  width: 16px;
  height: 16px;
  stroke-width: 1.5;
}
.ag textarea {
  width: 100%;
  min-height: 80px;
  box-sizing: border-box;
  resize: vertical;
  padding: 6px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--bg);
  color: var(--fg);
  font: inherit;
  font-size: 12.5px;
  outline: none;
}
.ag textarea:focus {
  border-color: var(--accent);
}
.ag-j {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ag-jr {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--accent);
}
.ag-jr span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ag .p-button.ag-jx {
  width: 22px;
  height: 22px;
}
.ag .p-button.ag-jx svg {
  width: 13px;
  height: 13px;
}
/* the preview unfolds in place */
.ag-pv {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows var(--motion) var(--ease);
}
.ag-pv.on {
  grid-template-rows: 1fr;
}
.ag-pv > div {
  overflow: hidden;
  min-height: 0;
}
/* wraps at spaces (and between CJK characters); a number is one run that never splits */
.ag-pv pre {
  margin: 0;
  max-height: 200px;
  overflow: auto;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 6px;
  font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: normal;
}
.ag-pv pre .nb {
  white-space: nowrap;
}
.ag-acts {
  display: flex;
  align-items: center;
  gap: 6px;
}
.ag-sp {
  flex: 1;
}
.ag-w {
  display: inline-flex;
}
.ag .p-button.ag-text,
.ag .p-button.ag-accent {
  height: 26px;
  gap: 6px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 12px;
  flex: none;
  white-space: nowrap;
}
.ag .p-button.ag-text svg,
.ag .p-button.ag-accent svg {
  width: 14px;
  height: 14px;
}
.ag .p-button.ag-text {
  border: 1px solid var(--border-strong);
  background: var(--card);
  color: var(--fg);
  font-weight: 400;
}
.ag .p-button.ag-text:not(:disabled):hover,
.ag .p-button.ag-text[aria-pressed='true'] {
  border-color: var(--border-strong);
  background: color-mix(in srgb, var(--fg) 10%, var(--card));
  color: var(--fg);
}
.ag .p-button.ag-accent {
  border: 1px solid var(--accent);
  background: var(--accent);
  color: var(--bg);
  font-weight: 600;
}
.ag .p-button.ag-accent:not(:disabled):hover {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--bg);
  filter: brightness(1.1);
}
.ag .p-button:disabled {
  opacity: 0.4;
}
</style>
