import { tg } from './api'

/* Theme colors live in index.css ([data-theme="…"] blocks). This list is the order shown in Settings. */
export const THEMES = ['neon', 'noel', 'cyber', 'toxic', 'gold', 'sakura', 'ultraviolet', 'sunset', 'lava', 'ocean', 'vapor', 'matrix', 'amber', 'forest', 'midnight', 'dracula', 'nord', 'rosegold', 'mono', 'arctic', 'paper', 'coffee', 'candy', 'lavender', 'mint'] as const
export type ThemeId = (typeof THEMES)[number]
export const DEFAULT_THEME: ThemeId = 'neon'
/** Light themes, shown in their own group in Settings. */
export const LIGHT_THEMES: readonly ThemeId[] = ['arctic', 'paper', 'coffee', 'candy', 'lavender', 'mint']

/* Seasonal themes are shown only until their end date. After that they disappear from Settings
   and anyone who had one selected falls back to DEFAULT_THEME. Remove the entry (or set a new
   date) to bring a seasonal theme back. */
const SEASONAL_END: Partial<Record<ThemeId, string>> = { noel: '2027-01-15' }
const seasonalOpen = (id: ThemeId) => {
  const end = SEASONAL_END[id]
  if (!end) return true
  return Date.now() <= new Date(end + 'T23:59:59').getTime()
}
/** Themes currently selectable in Settings (THEMES minus expired seasonal ones). */
export const AVAILABLE_THEMES: readonly ThemeId[] = THEMES.filter(seasonalOpen)

const toHex = (triplet: string) => {
  const parts = triplet.trim().split(/\s+/).map(Number)
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null
  return '#' + parts.map((n) => n.toString(16).padStart(2, '0')).join('')
}

/** Switch the whole app to a theme and paint Telegram's header/background to match. */
export function applyTheme(id: ThemeId) {
  const root = document.documentElement
  root.dataset.theme = id
  const hex = toHex(getComputedStyle(root).getPropertyValue('--c-void'))
  if (!hex) return
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', hex)
  try {
    tg?.setHeaderColor?.(hex)
    tg?.setBackgroundColor?.(hex)
  } catch { /* older clients */ }
}
