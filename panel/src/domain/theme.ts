// The panel's colour theme: '' follows the system, 'light' / 'dark' override it. The choice is a
// panel preference (`plm.theme`, see prefs); anything else stored reads as ''.
export type Theme = '' | 'light' | 'dark'

export const THEMES: readonly Theme[] = ['', 'light', 'dark']

export const isTheme = (x: unknown): x is Theme => typeof x === 'string' && (THEMES as readonly string[]).includes(x)

/** Whether the page is dark: the chosen theme, else what the system prefers. */
export const resolveDark = (pref: Theme, systemDark: boolean): boolean => (pref === '' ? systemDark : pref === 'dark')
