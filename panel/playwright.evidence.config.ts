import base from './playwright.config'

// The shipping evidence alone: each ticket's key view at every checked width, light and dark.
export default { ...base, grepInvert: undefined, grep: /@evidence/ }
