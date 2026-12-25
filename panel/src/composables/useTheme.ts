import { ref } from 'vue'
import { load, save } from '../domain/prefs'
import { isTheme, resolveDark, type Theme } from '../domain/theme'

// The page is dark when `html.dark` is set (tokens.css, PrimeVue's darkModeSelector and the canvas
// palette all read it; GraphCanvas repaints when the class changes). `theme` is the choice: '' follows
// the system live, 'light' / 'dark' stay put.
const KEY = 'theme'
const QUERY = '(prefers-color-scheme: dark)'

export const theme = ref<Theme>('')

const systemDark = () => typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches

function apply(): void {
  document.documentElement.classList.toggle('dark', resolveDark(theme.value, systemDark()))
}

/** Read the saved choice, apply it and follow the system; returns the function that stops following. */
export function initTheme(): () => void {
  theme.value = load<Theme>(KEY, '', isTheme)
  apply()
  if (typeof window.matchMedia !== 'function') return () => {}
  const mq = window.matchMedia(QUERY)
  mq.addEventListener('change', apply)
  return () => mq.removeEventListener('change', apply)
}

/** Switch at once (no reload) and remember it. */
export function setTheme(t: Theme): void {
  theme.value = t
  save(KEY, t)
  apply()
}
