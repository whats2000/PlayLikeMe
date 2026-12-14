<script setup lang="ts">
// The panel's settings: a gear at the right end of the title bar. Its menu, headed
// "語言 · Language", lists the panel's languages, each written in its own script, the current one
// checked. Picking one switches every panel word at once (no reload) and remembers it; the names
// the author wrote are never translated. The menu grows out of the gear and shrinks back on every
// close (pick, Esc, a click outside, the gear again); focus opens on the current language and comes
// back to the gear after a pick or Esc. Later panel-wide preferences go in this menu too.
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { register } from '../domain/escStack'
import { LANGUAGES, setLocale, type Locale } from '../i18n'

const { t, locale } = useI18n()

const btn = ref<{ $el: HTMLElement } | null>(null)
const menu = ref<InstanceType<typeof Menu> | null>(null)
const open = ref(false)
const tip = computed(() => t('settings.tip'))

interface LangItem {
  label: string
  lang: string
  checked: boolean
  command: () => void
}
const model = computed(() => [
  {
    label: t('settings.language'),
    items: LANGUAGES.map<LangItem>((l) => ({
      label: l.name,
      lang: l.lang,
      checked: l.id === locale.value,
      command: () => pick(l.id),
    })),
  },
])
// each option is one of a radio set, written in its own language
const pt = {
  item: ({ context }: { context: { item?: Partial<LangItem> } }) => ({
    role: 'menuitemradio',
    'aria-checked': String(!!context.item?.checked),
    lang: context.item?.lang,
  }),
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
  m.changeFocusedOptionIndex(Math.max(0, LANGUAGES.findIndex((l) => l.id === locale.value)))
}
// hidden by its own Esc: clear the flag after that Esc has finished (see InspectorPane)
function onHide() {
  setTimeout(() => (open.value = false), 0)
}
function pick(l: Locale) {
  open.value = false
  if (l !== locale.value) setLocale(l)
  void nextTick(() => gearEl()?.focus({ preventScroll: true }))
}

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
  <Menu ref="menu" class="lc-menu" :model="model" :pt="pt" :aria-label="t('settings.language')" popup @hide="onHide">
    <template #submenulabel="{ item }">
      <span class="lc-head">{{ item.label }}</span>
    </template>
    <template #item="{ item, props: p }">
      <a v-bind="p.action" class="lc-item">
        <span class="lc-label">{{ item.label }}</span>
        <span v-if="item.checked" class="lc-check" aria-hidden="true">✓</span>
      </a>
    </template>
  </Menu>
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
.lc-menu.p-menu {
  min-width: 148px;
  font-size: 13px;
}
.lc-menu .p-menu-submenu-label {
  padding: 4px 8px 2px;
}
.lc-menu .lc-head {
  font-size: 11px;
  font-weight: 400;
  color: var(--muted);
  white-space: nowrap;
}
.lc-menu .lc-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
}
.lc-menu .lc-label {
  flex: 1;
  white-space: nowrap;
}
.lc-menu [aria-checked='true'] .lc-label {
  font-weight: 600;
}
.lc-menu .lc-check {
  padding-left: 12px;
  color: var(--accent);
}
/* grows out of the gear and shrinks back into it, on the panel's motion (none when reduced) */
.lc-menu.p-anchored-overlay-enter-active {
  animation: lc-grow var(--motion) var(--ease);
}
.lc-menu.p-anchored-overlay-leave-active {
  animation: lc-shrink var(--motion) var(--ease) forwards;
  pointer-events: none;
}
/* its own ease-out, not the grow reversed: a reversed ease-out starts flat and the close lags */
@keyframes lc-shrink {
  to {
    opacity: 0;
    transform: scale(0.96) translateY(-4px);
  }
}
@keyframes lc-grow {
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
