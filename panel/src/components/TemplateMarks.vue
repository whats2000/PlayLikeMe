<script setup lang="ts">
// The author's marks on one template, under a match node's parameters and under a state's condition
// (IdentifyConditions): the same list wherever the template is used. A row: the marked box, its label (a menu), where it came from and when, and the
// live version's score with a dot for whether it does what the mark says at this node's bar. A
// click on a row shows the mark's own frame in the viewer above; again, or Esc, goes back. Archive
// leaves a mark out of the checks; the archived ones fold away under the list, to take back or to
// delete for good. Every part that comes and goes folds in its place rather than popping.
import Menu from 'primevue/menu'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { TemplateMark } from '../api/contract'
import { frameUrl } from '../api/client'
import { vTooltip } from '../directives/tooltip'
import { register } from '../domain/escStack'
import { holds, useTemplateMarks } from '../stores/templateMarks'
import LoadingSpin from './LoadingSpin.vue'

/** `bare`: with no heading, under a row that names the template and counts its marks */
const props = defineProps<{ template: string; bar: number | null; bare?: boolean }>()
const { t, locale } = useI18n()
const store = useTemplateMarks()

// read again each time a node on it opens: the agent may have changed them meanwhile
watch(() => props.template, (tp) => void store.load(tp), { immediate: true })
const all = computed(() => store.list(props.template))
const active = computed(() => (all.value ?? []).filter((m) => !m.archived))
const archived = computed(() => (all.value ?? []).filter((m) => m.archived))
const archOpen = ref(false)
// the archived group keeps its last count while it folds away with its last row
const archN = ref(0)
watch(() => archived.value.length, (n) => { if (n) archN.value = n }, { immediate: true })

// The list, the empty note and the archived group fold on the frame a row starts to move:
// TransitionGroup starts a row two frames after the change, so these wait two frames too. The
// first reading shows at once, with no motion.
const listOn = ref(false)
const groupOn = ref(false)
const later = (fn: () => void) => requestAnimationFrame(() => requestAnimationFrame(fn))
watch(all, (now, was) => {
  const set = () => {
    listOn.value = (all.value?.length ?? 0) > 0
    // the whole list folding takes the group with it: the group does not fold on its own as well
    groupOn.value = archived.value.length > 0 || !listOn.value
  }
  if (now && was) later(set)
  else set()
}, { immediate: true })

// ---- a row's words
const rtf = computed(() => new Intl.RelativeTimeFormat(locale.value, { numeric: 'auto', style: 'short' }))
function ago(iso: string): string {
  const h = (Date.now() - Date.parse(iso)) / 3600_000
  if (!Number.isFinite(h)) return ''
  if (h < 1) return rtf.value.format(-Math.max(1, Math.round(h * 60)), 'minute')
  if (h < 48) return rtf.value.format(-Math.round(h), 'hour')
  return rtf.value.format(-Math.round(h / 24), 'day')
}
function from(m: TemplateMark): string {
  if (m.from.kind === 'sent_back') return t('tm.fromSentBack', { n: m.from.draft ?? '?' })
  return t(`tm.from_${m.from.kind}`)
}
const fromAgo = (m: TemplateMark) => [from(m), ago(m.at)].filter(Boolean).join(' · ')
const labelWord = (l: TemplateMark['label']) => t(`tm.label_${l}`)
/** this node's bar, or the engine's when the node sets none */
const barOf = (m: TemplateMark) => props.bar ?? m.bar
const holding = (m: TemplateMark) => holds(m, barOf(m))
function scoreTip(m: TemplateMark): string {
  const h = holding(m)
  if (h === null) return t('tm.scoreNone')
  return t(h ? 'tm.scoreHolds' : 'tm.scoreFails')
}
const dotClass = (m: TemplateMark) => {
  const h = holding(m)
  return h === null ? 'c-not_reached' : h ? 'c-true' : 'tm-bad'
}

// ---- the picture: the box, cut by the engine and fitted into 48 x 30
const pic = (m: TemplateMark) => ({ backgroundImage: `url("${frameUrl(m.frame)}?box=${m.box.join(',')}&max=96")` })

const isPicked = (m: TemplateMark) => store.picked?.template === props.template && store.picked.id === m.id
const offEsc = register('selection', () => store.picked?.template === props.template, () => store.pick(props.template, null))

// ---- the label menu: one Menu for every row, opened at the pressed label
const menu = ref<InstanceType<typeof Menu> | null>(null)
const menuFor = ref<string | null>(null)
const items = computed(() => {
  const m = menuFor.value ? store.find(props.template, menuFor.value) : null
  return (['should_match', 'look_alike'] as const).map((l) => ({
    label: labelWord(l),
    on: m?.label === l,
    command: () => m && store.relabel(props.template, m.id, l),
  }))
})
function openMenu(e: Event, m: TemplateMark): void {
  e.stopPropagation()
  if (menuFor.value === m.id) return menu.value?.hide()
  menuFor.value = m.id
  menu.value?.show(e)
}
// after the click that closed it, so that click does not open it again
const onHide = () => setTimeout(() => (menuFor.value = null), 0)
const offMenuEsc = register('popover', () => menuFor.value !== null, () => menu.value?.hide())

onBeforeUnmount(() => {
  offEsc()
  offMenuEsc()
  if (store.picked?.template === props.template) store.pick(props.template, null)
})
</script>

<template>
  <div class="tm" :data-template="template">
    <div v-if="!bare" v-tooltip.left="t('tm.headTip')" class="sec" tabindex="0">
      {{ t('tm.head', { t: template }) }} <span class="n" data-a="marks-n">{{ active.length }}</span>
    </div>
    <LoadingSpin v-if="!all" :word="t('status.loading')" :size="10" />
    <div v-else class="tm-swap">
      <div class="tm-fold tm-empty" :class="{ on: !listOn }" :inert="all.length > 0 || undefined">
        <div class="tm-fi"><p class="note">{{ t('tm.empty') }}</p></div>
      </div>
      <div class="tm-fold tm-full" :class="{ on: listOn }" :inert="!all.length || undefined">
        <div class="tm-grid">
          <TransitionGroup tag="div" name="tm-r" class="tm-list">
            <div
              v-for="m in active"
              :key="m.id"
              v-tooltip.left="{ value: `${fromAgo(m)}\n${t('tm.rowTip')}`, showDelay: 500 }"
              class="tm-row"
              :class="{ on: isPicked(m) }"
              role="button"
              tabindex="0"
              :aria-pressed="isPicked(m)"
              :data-mark-id="m.id"
              @click="store.pick(template, m.id)"
              @keydown.enter.self.prevent="store.pick(template, m.id)"
              @keydown.space.self.prevent="store.pick(template, m.id)"
            >
              <span class="tm-pic" :style="pic(m)" aria-hidden="true" />
              <button
                type="button"
                class="tm-lab"
                :class="m.label"
                aria-haspopup="menu"
                :aria-expanded="menuFor === m.id"
                :data-a="`label-${m.id}`"
                @click="openMenu($event, m)"
              >
                {{ labelWord(m.label) }}
              </button>
              <span class="tm-from">{{ fromAgo(m) }}</span>
              <span v-tooltip.top="scoreTip(m)" class="tm-score" tabindex="0" :data-holds="String(holding(m))">
                <span class="dot" :class="dotClass(m)" aria-hidden="true" />
                {{ m.score === null ? '—' : m.score.toFixed(2) }}
              </span>
              <button
                v-tooltip.top="t('tm.archiveTip')"
                type="button"
                class="tm-ic"
                :aria-label="t('tm.archive')"
                :data-a="`archive-${m.id}`"
                @click.stop="store.archive(template, m.id)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3.5h12v3H2z M3 6.5v6h10v-6 M6.5 9h3" /></svg>
              </button>
            </div>
          </TransitionGroup>

          <div class="tm-ag" :class="{ on: groupOn }" :inert="!archived.length || undefined">
            <div class="tm-agi">
              <button
                type="button"
                class="tm-arch"
                :class="{ open: archOpen }"
                :aria-expanded="archOpen"
                data-a="marks-archived"
                @click="archOpen = !archOpen"
              >
                <span class="tm-chv" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M6 4l4 4-4 4" /></svg></span>
                {{ t('tm.archivedHead') }} <span class="n">{{ archN }}</span>
              </button>
              <div class="tm-aw" :class="{ open: archOpen }">
                <TransitionGroup tag="div" name="tm-r" class="tm-ab" :inert="!archOpen || undefined">
                  <div v-for="m in archived" :key="m.id" v-tooltip.left="{ value: fromAgo(m), showDelay: 500 }" class="tm-row arch" :data-mark-id="m.id">
                    <span class="tm-pic" :style="pic(m)" aria-hidden="true" />
                    <span class="tm-lab static">{{ labelWord(m.label) }}</span>
                    <span class="tm-from">{{ fromAgo(m) }}</span>
                    <button
                      v-tooltip.top="t('tm.deleteTip')"
                      type="button"
                      class="tm-del"
                      :data-a="`delete-${m.id}`"
                      @click="store.remove(template, m.id)"
                    >
                      {{ t('tm.delete') }}
                    </button>
                    <button
                      v-tooltip.top="t('tm.restoreTip')"
                      type="button"
                      class="tm-ic"
                      :aria-label="t('tm.restore')"
                      :data-a="`restore-${m.id}`"
                      @click="store.restore(template, m.id)"
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.5-3.6M3 2.5v2.5h2.5" /></svg>
                    </button>
                  </div>
                </TransitionGroup>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <Menu ref="menu" class="jm tm-menu" :model="items" popup @hide="onHide">
      <template #item="{ item, props: p }">
        <a v-bind="p.action" class="jm-item">
          <span class="tm-tick" aria-hidden="true">{{ item.on ? '✓' : '' }}</span>
          <span class="jm-l">{{ item.label }}</span>
        </a>
      </template>
    </Menu>
  </div>
</template>

<style scoped>
.tm {
  container-type: inline-size;
}
/* one set of columns for both lists, so labels, times and scores line up row to row */
.tm-grid {
  display: grid;
  grid-template-columns: 48px max-content minmax(0, 1fr) max-content 24px;
  column-gap: 8px;
}
.tm-list,
.tm-ab {
  position: relative;
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  /* the 2 px between rows is each row's own margin, so it folds away with a leaving row */
  margin-bottom: -2px;
}
/* the empty note and the list share one place: one fades in as the other folds */
.tm-swap {
  display: grid;
}
.tm-swap > .tm-fold {
  grid-area: 1 / 1;
  align-self: start;
}
/* the note only fades: it takes its height at once and gives it back once the list has grown */
.tm-swap > .tm-empty {
  transition:
    opacity var(--motion) var(--ease),
    grid-template-rows var(--motion) var(--ease) var(--motion);
}
.tm-swap > .tm-empty.on {
  transition:
    opacity var(--motion) var(--ease),
    grid-template-rows 0s;
}
/* a part that comes and goes whole stays in the page and folds its height as it fades */
.tm-fold,
.tm-ag {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.tm-fold.on,
.tm-ag.on {
  grid-template-rows: 1fr;
  opacity: 1;
}
.tm-fold > *,
.tm-agi {
  min-height: 0;
  overflow: clip;
  overflow-clip-margin: 4px;
}
.tm-fi {
  display: flow-root;
}
.tm-ag,
.tm-agi {
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}
.tm-agi {
  display: grid;
}
.tm-row {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  align-items: center;
  column-gap: 8px;
  min-height: 36px;
  padding: 3px 6px;
  border-radius: 5px;
  margin-bottom: 2px;
  font-size: 11.5px;
  cursor: pointer;
  transition: background-color var(--motion) var(--ease);
}
.tm-row:hover {
  background: color-mix(in srgb, var(--muted) 10%, transparent);
}
.tm-row.on {
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  box-shadow: inset 2px 0 0 var(--accent);
}
.tm-row:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 60%, transparent);
  outline-offset: -2px;
}
.tm-row.arch {
  cursor: default;
}
.tm-row.arch:hover {
  background: none;
}
.tm-row.arch .tm-pic,
.tm-row.arch .tm-lab,
.tm-row.arch .tm-from {
  opacity: 0.6;
}
.tm-pic {
  width: 48px;
  height: 30px;
  border-radius: 3px;
  border: 1px solid var(--border);
  box-sizing: border-box;
  background-color: var(--track);
  background-repeat: no-repeat;
  background-position: center;
  background-size: contain;
}
.tm-lab {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--card);
  color: var(--fg);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.tm-lab:not(.static)::after {
  content: '▾';
  opacity: 0.55;
}
.tm-lab.should_match {
  border-color: color-mix(in srgb, var(--ok) 55%, transparent);
}
.tm-lab.look_alike {
  border-style: dashed;
  border-color: var(--border-strong);
}
.tm-lab.static {
  border-color: transparent;
  background: none;
  cursor: default;
}
.tm-lab:not(.static):hover,
.tm-lab[aria-expanded='true'] {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
}
.tm-lab:focus-visible,
.tm-ic:focus-visible,
.tm-del:focus-visible,
.tm-arch:focus-visible,
.tm-score:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.tm-from {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted);
}
.tm-score {
  justify-self: end;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
/* the live version does not do what the mark says: the colour that asks for attention */
.dot.tm-bad {
  background: var(--warn);
}
.tm-ic {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: none;
  color: var(--muted);
  cursor: pointer;
}
.tm-ic:hover {
  background: color-mix(in srgb, var(--fg) 9%, transparent);
  color: var(--fg);
}
.tm-ic svg,
.tm-chv svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
/* deletes for good: a word, set apart from the view buttons */
.tm-del {
  justify-self: end;
  height: 24px;
  padding: 0 7px;
  border: 1px solid color-mix(in srgb, var(--danger) 45%, transparent);
  border-radius: 5px;
  background: none;
  color: var(--danger);
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}
.tm-del:hover {
  background: color-mix(in srgb, var(--danger) 10%, transparent);
}
.tm-arch {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  min-height: 26px;
  margin-top: 4px;
  padding: 0 6px 0 2px;
  border: 0;
  border-radius: 5px;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.tm-arch:hover {
  background: color-mix(in srgb, var(--muted) 10%, transparent);
}
.tm-arch .n {
  font-weight: 400;
}
.tm-chv {
  display: grid;
  place-items: center;
  width: 16px;
  transition: transform var(--motion) var(--ease);
}
.tm-arch.open .tm-chv {
  transform: rotate(90deg);
}
.tm-aw {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.tm-aw.open {
  grid-template-rows: 1fr;
  opacity: 1;
}
.tm-ab {
  min-height: 0;
  overflow: hidden;
}
/* a row comes and goes in its place: it keeps the grid (no absolute position while it leaves) and
   folds from its own height, so the rows around it move as one */
.tm-r-enter-active,
.tm-r-leave-active {
  overflow: hidden;
  max-height: 36px;
  transition:
    opacity var(--motion) var(--ease),
    transform var(--motion) var(--ease),
    max-height var(--motion) var(--ease),
    min-height var(--motion) var(--ease),
    padding var(--motion) var(--ease),
    margin var(--motion) var(--ease);
}
.tm-r-enter-from,
.tm-r-leave-to {
  opacity: 0;
  transform: translateX(8px);
  max-height: 0;
  min-height: 0;
  padding-top: 0;
  padding-bottom: 0;
  margin-bottom: 0;
}
.tm-r-move {
  transition: transform var(--motion) var(--ease);
}
/* a narrow inspector: where from and when go into the row's tooltip; the picture stays */
@container (max-width: 300px) {
  .tm-grid {
    grid-template-columns: 48px minmax(0, 1fr) max-content 24px;
  }
  .tm-from {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .tm-r-enter-active,
  .tm-r-leave-active,
  .tm-r-move,
  .tm-aw,
  .tm-fold,
  .tm-ag,
  .tm-chv {
    transition: none;
  }
}
</style>

<style>
.tm-menu .tm-tick {
  width: 12px;
  color: var(--accent);
}
</style>
