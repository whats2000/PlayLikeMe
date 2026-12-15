// Every test starts with an empty tab session: the composer restores its words and marks from it.
// Every mount has PrimeVue's confirm and toast services, as the app does (main.ts).
import { config } from '@vue/test-utils'
import ConfirmationService from 'primevue/confirmationservice'
import ToastService from 'primevue/toastservice'
import { beforeEach } from 'vitest'

config.global.plugins = [...(config.global.plugins ?? []), ConfirmationService, ToastService]

beforeEach(() => {
  sessionStorage.clear()
})

// jsdom has no layout: a Range has no rects of its own (the prompt field's editor asks for them to
// scroll its caret into view)
if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0)
}
