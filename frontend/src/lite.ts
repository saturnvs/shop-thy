/* Lite mode for low-end phones: fewer particles, no glass blur, no heavy glow filters, no tilt/float animations.
   It turns on by itself on slow devices (few CPU cores, small memory, iPhone 5s/6-range GPU) and can be switched
   with the "Lite mode" switch in Settings. Saved on the device, and in Telegram CloudStorage like the other prefs. */

const KEY = 'thy.lite'

function autoLite(): boolean {
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true
    const nav = navigator as Navigator & { deviceMemory?: number; hardwareConcurrency?: number }
    const cores = nav.hardwareConcurrency ?? 8
    const mem = nav.deviceMemory ?? 8
    if (cores <= 4 || mem <= 2) return true
    // iPhone 5s / SE (1st gen) / 6 / 6s run WebKit 601.* or 602.* with a GLES3 GPU; the iPhone 7 (WebKit 603+) is fine.
    if (/AppleWebKit\/60[0-2]\./.test(navigator.userAgent)) return true
  } catch { /* old browser */ }
  return false
}

let manual: boolean | null = null
try {
  const v = localStorage.getItem(KEY)
  if (v === 'on') manual = true
  else if (v === 'off') manual = false
} catch { /* private mode */ }

const listeners = new Set<() => void>()
export const isLiteMode = () => manual ?? autoLite()

/** Turns lite mode on/off by hand. */
export function setLiteMode(on: boolean) {
  manual = on
  try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* private mode */ }
  document.documentElement.dataset.lite = on ? 'on' : ''
  listeners.forEach((f) => f())
  try {
    const tg = window.Telegram?.WebApp as unknown as { CloudStorage?: { setItem(k: string, v: string): void }; isVersionAtLeast?: (v: string) => boolean } | undefined
    if (tg?.CloudStorage && tg.isVersionAtLeast?.('6.9')) tg.CloudStorage.setItem('lite', on ? 'on' : 'off')
  } catch { /* ignore */ }
}
export function subscribeLite(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } }
export function applyLite() { document.documentElement.dataset.lite = isLiteMode() ? 'on' : '' }
