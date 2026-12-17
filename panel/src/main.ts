import Aura from '@primevue/themes/aura'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import ConfirmationService from 'primevue/confirmationservice'
import ToastService from 'primevue/toastservice'
import { createApp } from 'vue'
// first: it records the keys this page takes, before any of its code can take one
import './domain/takenHere'
import App from './App.vue'
import { initTheme } from './composables/useTheme'
import { currentLocale, i18n, setLocale } from './i18n'
import './styles/tokens.css'
import './styles/tip.css'

// Dark mode is the `.dark` class on <html>: the saved choice, else the OS preference, followed live
// (index.html sets it once more before the first paint, so a reload does not flash light)
initTheme()

// the page's language is the panel's (the saved choice, else the browser's)
setLocale(currentLocale(), false)

createApp(App)
  .use(createPinia())
  .use(i18n)
  .use(PrimeVue, { theme: { preset: Aura, options: { darkModeSelector: '.dark' } } })
  .use(ConfirmationService)
  .use(ToastService)
  .mount('#app')
