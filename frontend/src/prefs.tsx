import { ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { DEFAULT_LANG, Key, LANG_IDS, Lang, setCurrentLang, translate } from './i18n'
import { THEMES, ThemeId, applyTheme, defaultTheme } from './themes'
import { DEFAULT_FONT, FONT_IDS, FontId, applyFont } from './fonts'
import { tg } from './api'
import { isLiteMode, setLiteMode, subscribeLite } from './lite'

/* Language, theme and font preferences, saved on the device and (when available) in Telegram CloudStorage
   so they follow the user to their other devices. */

const KEYS = { lang: 'thy.lang', theme: 'thy.theme', font: 'thy.font' } as const
const CLOUD = { lang: 'lang', theme: 'theme', font: 'font' } as const

function readLocal<T extends string>(key: string, valid: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v && (valid as readonly string[]).includes(v) ? (v as T) : fallback
  } catch { return fallback }
}
function cloud() {
  try { return tg?.CloudStorage && tg.isVersionAtLeast?.('6.9') ? tg.CloudStorage : null } catch { return null }
}
function save(local: string, cloudKey: string, value: string) {
  try { localStorage.setItem(local, value) } catch { /* private mode */ }
  try { cloud()?.setItem(cloudKey, value) } catch { /* ignore */ }
}
const isOneOf = <T extends string>(valid: readonly T[], v: unknown): v is T => (valid as readonly unknown[]).includes(v)

interface Prefs {
  lang: Lang; setLang: (l: Lang) => void
  theme: ThemeId; setTheme: (t: ThemeId) => void
  font: FontId; setFont: (f: FontId) => void
  lite: boolean; setLite: (on: boolean) => void
  t: (key: Key, vars?: Record<string, string | number>) => string
}
const Ctx = createContext<Prefs | null>(null)

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => readLocal(KEYS.lang, LANG_IDS, DEFAULT_LANG))
  const [theme, setThemeState] = useState<ThemeId>(() => readLocal(KEYS.theme, THEMES, defaultTheme()))
  const [font, setFontState] = useState<FontId>(() => readLocal(KEYS.font, FONT_IDS, DEFAULT_FONT))
  const [lite, setLiteState] = useState<boolean>(() => isLiteMode())
  useEffect(() => subscribeLite(() => setLiteState(isLiteMode())), [])
  setCurrentLang(lang)

  useEffect(() => { document.documentElement.lang = lang }, [lang])
  useEffect(() => { applyTheme(theme) }, [theme])
  useEffect(() => { applyFont(font) }, [font])

  // Pick up choices made on another device.
  useEffect(() => {
    try {
      cloud()?.getItems([CLOUD.lang, CLOUD.theme, CLOUD.font], (err: unknown, v: Record<string, string> | undefined) => {
        if (err || !v) return
        if (isOneOf(LANG_IDS, v[CLOUD.lang])) setLangState(v[CLOUD.lang] as Lang)
        if (isOneOf(THEMES, v[CLOUD.theme])) setThemeState(v[CLOUD.theme] as ThemeId)
        if (isOneOf(FONT_IDS, v[CLOUD.font])) setFontState(v[CLOUD.font] as FontId)
      })
    } catch { /* ignore */ }
  }, [])

  const setLang = useCallback((l: Lang) => { setLangState(l); save(KEYS.lang, CLOUD.lang, l) }, [])
  const setTheme = useCallback((x: ThemeId) => { setThemeState(x); save(KEYS.theme, CLOUD.theme, x) }, [])
  const setFont = useCallback((x: FontId) => { setFontState(x); save(KEYS.font, CLOUD.font, x) }, [])
  const setLite = useCallback((on: boolean) => { setLiteMode(on); setLiteState(on) }, [])
  const value = useMemo<Prefs>(() => ({
    lang, setLang, theme, setTheme, font, setFont, lite, setLite,
    t: (key, vars) => translate(lang, key, vars),
  }), [lang, theme, font, lite, setLang, setTheme, setFont, setLite])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function usePrefs(): Prefs {
  const v = useContext(Ctx)
  if (!v) throw new Error('usePrefs must be used inside <PrefsProvider>')
  return v
}
