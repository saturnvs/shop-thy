import { tg } from './api'

/* Theme colors live in index.css ([data-theme="…"] blocks). This list is the order shown in Settings. */
export const THEMES = ['neon', 'noel', 'cyber', 'toxic', 'gold', 'sakura', 'ultraviolet', 'sunset', 'lava', 'ocean', 'vapor', 'matrix', 'amber', 'forest', 'midnight', 'dracula', 'nord', 'rosegold', 'mono', 'arctic', 'paper', 'coffee', 'candy', 'lavender', 'mint'] as const
export type ThemeId = (typeof THEMES)[number]
export const DEFAULT_THEME: ThemeId = 'neon'
/** Light themes, shown in their own group in Settings. */
export const LIGHT_THEMES: readonly ThemeId[] = ['arctic', 'paper', 'coffee', 'candy', 'lavender', 'mint']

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
