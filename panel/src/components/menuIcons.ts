// The menu items' icons (16 px grid, stroked with the text colour): the same drawings as the
// canvas toolbar's, so an item reads like the button it stands for.
export type MenuIcon = 'fit' | 'enter' | 'back' | 'reset' | 'map' | 'minus' | 'plus' | 'pct'

export const MENU_ICONS: Record<MenuIcon, string[]> = {
  fit: ['M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10'],
  enter: ['M3.5 2.5V7a3.5 3.5 0 0 0 3.5 3.5h6', 'M10.5 8l2.5 2.5-2.5 2.5'],
  back: ['M12.5 13.5V9a3.5 3.5 0 0 0-3.5-3.5H3', 'M5.5 3L3 5.5 5.5 8'],
  reset: ['M3 8a5 5 0 1 0 1.5-3.6M3 2.5v2.5h2.5'],
  map: ['M2 3.5h12v9H2z', 'M7.5 7h4.5v3.5H7.5z'],
  minus: ['M3.5 8h9'],
  plus: ['M3.5 8h9M8 3.5v9'],
  pct: ['M3.5 12.5l9-9', 'M5 3.5a1.5 1.5 0 1 0 0 .01', 'M11 11a1.5 1.5 0 1 0 0 .01'],
}
