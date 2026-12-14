import { definePreset } from '@primevue/themes'
import Aura from '@primevue/themes/aura'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { createApp } from 'vue'
import App from './App.vue'
import { i18n } from './i18n'
import './styles/tokens.css'
import './styles/tip.css'

// Dark mode follows the `.dark` class on <html>, set from the OS preference.
const dark = window.matchMedia('(prefers-color-scheme: dark)')
const apply = () => document.documentElement.classList.toggle('dark', dark.matches)
apply()
dark.addEventListener('change', apply)

// The tooltip's place and size (its look is in tip.css): 6 px from what it describes, at most 320 px wide.
const Panel = definePreset(Aura, {
  components: { tooltip: { root: { maxWidth: 'min(320px, calc(100vw - 16px))', gutter: '6px', shadow: 'none', padding: '4px 8px', borderRadius: '5px' } } },
})

createApp(App)
  .use(createPinia())
  .use(i18n)
  .use(PrimeVue, { theme: { preset: Panel, options: { darkModeSelector: '.dark' } } })
  .mount('#app')
