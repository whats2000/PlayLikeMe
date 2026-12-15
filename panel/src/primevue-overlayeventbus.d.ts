// PrimeVue's overlay event bus ships without types: its overlays (Popover, ConfirmPopup) tell each
// other through it that a click was their own.
declare module 'primevue/overlayeventbus' {
  const OverlayEventBus: {
    emit(type: string, evt?: unknown): void
    on(type: string, handler: (evt: unknown) => void): void
    off(type: string, handler: (evt: unknown) => void): void
  }
  export default OverlayEventBus
}
