<script setup lang="ts">
// The panel's settings: a gear at the right end of the title bar. Its menu has two groups.
// "主題" (theme) is a segmented control, System / Light / Dark: a pick applies at once and the menu
// stays open, so the change can be judged and undone. "語言 · Language" lists the panel's languages,
// each written in its own script, the current one checked: a pick switches every panel word at once
// (no reload), remembers it and closes; the names the author wrote are never translated. The menu
// grows out of the gear and shrinks back on every close (a language pick, Esc, a click outside, the
// gear again); focus opens on the current language and comes back to the gear after a language
// pick or Esc. Later panel-wide preferences go in this menu too. Below a line, 進階… opens Settings >
// Advanced (what is kept of the recorded frames) in a popover grown from the gear in the menu's
// place; the gear, Esc or a click outside closes it, and the gear then opens the menu again.
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import Popover from 'primevue/popover'
import AdvancedSettings from './AdvancedSettings.vue'
import SegThumb from './SegThumb.vue'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { setTheme, theme } from '../composables/useTheme'
import { vTooltip } from '../directives/tooltip'
import { register } from '../domain/escStack'
import { THEMES, type Theme } from '../domain/theme'
import { LANGUAGES, setLocale } from '../i18n'
import { useFrameKeep } from '../stores/frameKeep'

const { t, locale } = useI18n()

const btn = ref<{ $el: HTMLElement } | null>(null)
const menu = ref<InstanceType<typeof Menu> | null>(null)
const open = ref(false)
const tip = computed(() => t('settings.tip'))

// one row of the menu: an option of a radio set (`checked`, written in its own `lang`), or the
// theme control (`seg`), which is one row holding a button for each choice
interface Row {
  label: string
  lang?: string
  checked?: boolean
  seg?: boolean
  /** 進階…: opens a popover of its own */
  adv?: boolean
  command?: () => void
}
const THEME_ROWS: readonly { id: Theme; key: string; icon: string[] }[] = [
  { id: '', key: 'settings.themeSystem', icon: ['M2 3h20v14H2z', 'M8 21h8', 'M12 17v4'] },
  {
    id: 'light',
    key: 'settings.themeLight',
    icon: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 2v2', 'M12 20v2', 'm4.93 4.93 1.41 1.41', 'm17.66 17.66 1.41 1.41', 'M2 12h2', 'M20 12h2', 'm6.34 17.66-1.41 1.41', 'm19.07 4.93-1.41 1.41'],
  },
  { id: 'dark', key: 'settings.themeDark', icon: ['M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z'] },
]
const model = computed(() => [
  { label: t('settings.theme'), items: [{ label: t('settings.theme'), seg: true } satisfies Row] },
  {
    label: t('settings.language'),
    items: LANGUAGES.map<Row>((l) => ({
      label: l.name,
      lang: l.lang,
      checked: l.id === locale.value,
      command: () => pick(() => l.id !== locale.value && setLocale(l.id)),
    })),
  },
  { separator: true },
  { label: t('adv.open'), adv: true, command: () => openAdv() } satisfies Row,
])
// a language is one of a radio set, written in its own language; the theme row is a labelled group
const pt = {
  item: ({ context }: { context: { item?: Partial<Row> } }) =>
    context.item?.seg
      ? { role: 'group', 'aria-label': t('settings.theme') }
      : context.item?.adv
      ? { role: 'menuitem', 'aria-haspopup': 'dialog' }
      : { role: 'menuitemradio', 'aria-checked': String(!!context.item?.checked), lang: context.item?.lang },
}

// PrimeVue's Menu keeps these on its instance; the gear needs them to open on the current option
// and to sit the menu under its own right edge
type MenuInternals = {
  overlayVisible: boolean
  container: HTMLElement | null
  list: HTMLElement | null
  changeFocusedOptionIndex: (i: number) => void
}
const internals = () => menu.value as unknown as MenuInternals | null

const gearEl = () => btn.value?.$el ?? null
// what is on screen, not the flag: the flag outlives an Esc the menu handled itself (see onHide)
const shown = () => !!internals()?.overlayVisible

function toggle(e: Event) {
  const g = gearEl()
  if (!g) return
  // Advanced is open: the gear closes it and opens the menu in its place (the popover counts its
  // own anchor as inside, so it does not close itself on this click)
  if (advShown.value) adv.value?.hide()
  open.value = !shown()
  menu.value?.toggle(e, g)
  if (open.value) void nextTick(placed)
}
function onGearKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowDown' || shown()) return
  e.preventDefault()
  toggle(e)
}
// once the menu is on the page (PrimeVue's own enter hook has placed and focused it)
function placed() {
  const m = internals()
  const c = m?.container
  const g = gearEl()
  if (c && g) {
    // the menu hangs under the gear, flush with its right edge, and grows from that corner
    const r = g.getBoundingClientRect()
    const x = Math.max(8, r.right - c.offsetWidth) + window.scrollX
    c.style.insetInlineStart = `${x}px`
    c.style.transformOrigin = c.style.transformOrigin === 'bottom' ? 'bottom right' : 'top right'
  }
  if (!m?.list) return
  if (document.activeElement !== m.list) m.list.focus({ preventScroll: true })
  const rows = c ? [...c.querySelectorAll('li[data-pc-section="item"]')] : []
  m.changeFocusedOptionIndex(Math.max(0, rows.findIndex((r) => r.getAttribute('aria-checked') === 'true')))
}
// hidden by its own Esc: clear the flag after that Esc has finished (see InspectorPane)
// (not when it was opened again meanwhile)
function onHide() {
  setTimeout(() => {
    if (!shown()) open.value = false
  }, 0)
}
// a choice: apply it, then close and hand focus back to the gear - unless it is one to judge and
// undo in place (`stay`)
function pick(apply: () => unknown, stay = false) {
  apply()
  if (stay) return
  open.value = false
  void nextTick(() => gearEl()?.focus({ preventScroll: true }))
}
const choose = (id: Theme) => pick(() => setTheme(id), true)

// the list keeps the focus (the active row is aria-activedescendant), so with the theme row active
// ← → step the choice and Enter / Space leave it be (PrimeVue would hand focus to the gear)
function onListKey(e: KeyboardEvent) {
  const list = internals()?.list
  const row = list?.querySelector<HTMLElement>('li[role="group"]')
  if (!list || !row || list.getAttribute('aria-activedescendant') !== row.id) return
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    e.stopPropagation()
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const to = THEMES.indexOf(theme.value) + (e.key === 'ArrowRight' ? 1 : -1)
    if (to >= 0 && to < THEMES.length) choose(THEMES[to])
    e.preventDefault()
  }
}

// 進階…: the menu goes, and Advanced grows from the gear where the menu was
const keep = useFrameKeep()
const adv = ref<InstanceType<typeof Popover> | null>(null)
const advShown = ref(false)
function openAdv(): void {
  open.value = false
  menu.value?.hide()
  void nextTick(() =>
    setTimeout(() => {
      const g = gearEl()
      if (g) adv.value?.show({ currentTarget: g } as unknown as Event, g)
    }, 0),
  )
}
// asked for from elsewhere (the disk row's 整理)
watch(() => keep.openAsked, () => openAdv())
const offAdv = register('popover', () => advShown.value, () => {
  adv.value?.hide()
  gearEl()?.focus({ preventScroll: true })
})
onBeforeUnmount(offAdv)

const offEsc = register(
  'popover',
  () => open.value,
  () => {
    menu.value?.hide()
    open.value = false
    gearEl()?.focus({ preventScroll: true })
  },
)
onBeforeUnmount(offEsc)
defineExpose({ isOpen: () => open.value })
</script>

<template>
  <Button
    ref="btn"
    v-tooltip.bottom="open ? null : tip"
    class="tb-set"
    variant="text"
    severity="secondary"
    size="small"
    :aria-label="tip"
    aria-haspopup="menu"
    :aria-expanded="open"
    @click="toggle"
    @keydown="onGearKey"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
      />
      <circle cx="12" cy="12" r="3" />
    </svg>
  </Button>
  <Menu ref="menu" class="sm-menu" :model="model" :pt="pt" :aria-label="tip" popup @hide="onHide" @keydown.capture="onListKey">
    <template #submenulabel="{ item }">
      <span class="sm-head">{{ item.label }}</span>
    </template>
    <template #item="{ item, props: p }">
      <!-- the track is not a pick: a click anywhere on it, between the buttons too, keeps the menu open -->
      <div v-if="item.seg" class="sm-seg" @click.stop>
        <SegThumb :index="THEME_ROWS.findIndex((o) => o.id === theme)" />
        <button
          v-for="o in THEME_ROWS"
          :key="o.id"
          type="button"
          class="sm-seg-btn"
          data-seg-item
          :aria-pressed="theme === o.id"
          @click="choose(o.id)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path v-for="d in o.icon" :key="d" :d="d" /></svg>
          {{ t(o.key) }}
        </button>
      </div>
      <a v-else v-bind="p.action" class="sm-item">
        <span class="sm-label">{{ item.label }}</span>
        <span v-if="item.checked" class="sm-check" aria-hidden="true">✓</span>
        <svg v-if="item.adv" class="sm-go" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
      </a>
    </template>
  </Menu>
  <Popover ref="adv" class="sm-adv" :close-on-escape="false" @show="advShown = true" @hide="advShown = false">
    <AdvancedSettings />
  </Popover>
</template>

<style scoped>
.tb-set {
  width: 28px;
  height: 28px;
  padding: 0;
  flex: none;
}
/* open: pressed, as the inspector toggle is when on; also under the pointer (PrimeVue's hover
   would otherwise win) */
.tb-set[aria-expanded='true'],
.tb-set[aria-expanded='true']:not(:disabled):hover {
  color: var(--fg);
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
.tb-set svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>

<style>
.sm-menu.p-menu {
  min-width: 148px;
  font-size: 13px;
}
.sm-menu .p-menu-submenu-label {
  padding: 4px 8px 2px;
}
.sm-menu .sm-head {
  font-size: 11px;
  font-weight: 400;
  color: var(--muted);
  white-space: nowrap;
}
/* a second group is set off from the first */
.sm-menu .p-menu-submenu-label:not(:first-child) {
  margin-top: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
}
/* the theme control: a track of three buttons, the chosen one raised (the review board's segmented
   control, on the panel's own tokens) */
.sm-menu .p-menu-item[role='group'] > .p-menu-item-content,
.sm-menu .p-menu-item[role='group'] > .p-menu-item-content:hover {
  background: transparent;
}
.sm-menu .sm-seg {
  position: relative;
  display: flex;
  --seg-thumb-radius: 6px;
  --seg-thumb-bg: var(--bg);
  --seg-thumb-shadow: 0 1px 2px rgb(0 0 0 / 0.1);
  gap: 2px;
  padding: 3px;
  margin: 2px 4px 4px;
  background: var(--track);
  border-radius: 9px;
}
/* the row is the active descendant: the track shows it, as a ring */
.sm-menu .p-menu-item[data-p-focused='true'][role='group'] .sm-seg {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.sm-menu .sm-seg-btn {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 12.5px;
  white-space: nowrap;
  cursor: pointer;
  position: relative;
  transition: color 180ms ease;
}
.sm-menu .sm-seg-btn:hover {
  color: var(--fg);
}
.sm-menu .sm-seg-btn[aria-pressed='true'] {
  color: var(--fg);
}
@media (prefers-reduced-motion: reduce) {
  .sm-menu .sm-seg-btn {
    transition: none;
  }
}
.sm-menu .sm-seg-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.sm-menu .sm-seg-btn svg {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.sm-menu .sm-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
}
.sm-menu .sm-label {
  flex: 1;
  white-space: nowrap;
}
.sm-menu [aria-checked='true'] .sm-label {
  font-weight: 600;
}
.sm-menu .sm-check {
  padding-left: 12px;
  color: var(--accent);
}
.sm-menu .sm-go {
  width: 14px;
  height: 14px;
  margin-left: 12px;
  fill: none;
  stroke: var(--muted);
  stroke-width: 2;
}
/* Advanced grows out of the gear and shrinks back into it, as the menu does */
.sm-adv.p-anchored-overlay-enter-active {
  animation: sm-grow var(--motion) var(--ease);
  transform-origin: top right;
}
.sm-adv.p-anchored-overlay-leave-active {
  animation: sm-shrink var(--motion) var(--ease) forwards;
  transform-origin: top right;
  pointer-events: none;
}
/* grows out of the gear and shrinks back into it, on the panel's motion (none when reduced) */
.sm-menu.p-anchored-overlay-enter-active {
  animation: sm-grow var(--motion) var(--ease);
}
.sm-menu.p-anchored-overlay-leave-active {
  animation: sm-shrink var(--motion) var(--ease) forwards;
  pointer-events: none;
}
/* its own ease-out, not the grow reversed: a reversed ease-out starts flat and the close lags */
@keyframes sm-shrink {
  to {
    opacity: 0;
    transform: scale(0.96) translateY(-4px);
  }
}
@keyframes sm-grow {
  from {
    opacity: 0;
    transform: scale(0.96) translateY(-4px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
