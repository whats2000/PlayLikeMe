// The event log's line icons (16 px grid, stroked with the current colour).
export type LogIcon = 'list' | 'bolt' | 'clock' | 'alert' | 'error' | 'info' | 'search' | 'x' | 'up' | 'down'

export const LOG_ICONS: Record<LogIcon, string[]> = {
  list: ['M5.5 4h8M5.5 8h8M5.5 12h8', 'M2.5 4h.01M2.5 8h.01M2.5 12h.01'],
  bolt: ['M8.7 1.5 3 9h4.5l-.7 5.5L12.5 7H8z'],
  clock: ['M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2z', 'M8 4.8V8l2.2 1.4'],
  alert: ['M8 2 1.6 13.2h12.8z', 'M8 6.4v3', 'M8 11.4h.01'],
  error: ['M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2z', 'M10 6 6 10M6 6l4 4'],
  info: ['M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2z', 'M8 11V7.6', 'M8 5.2h.01'],
  search: ['M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z', 'M13.5 13.5l-3.3-3.3'],
  x: ['M4 4l8 8M12 4l-8 8'],
  up: ['M4 10l4-4 4 4'],
  down: ['M4 6l4 4 4-4'],
}
