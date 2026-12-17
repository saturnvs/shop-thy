import { useEffect } from 'react'
import { haptic } from './api'
import { FONTS, loadAllFonts } from './fonts'
import { LANGS } from './i18n'
import { usePrefs } from './prefs'
import { LIGHT_THEMES, THEMES, ThemeId } from './themes'
import { Sheet } from './ui'

const DARK = THEMES.filter((id) => !LIGHT_THEMES.includes(id))
const LIGHT = THEMES.filter((id) => LIGHT_THEMES.includes(id))

export default function SettingsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { lang, setLang, theme, setTheme, font, setFont, t } = usePrefs()
  useEffect(() => { if (open) loadAllFonts() }, [open])

  const swatches = (ids: readonly ThemeId[]) => (
    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('theme')}>
      {ids.map((id) => {
        const on = theme === id
        return (
          // data-theme makes the swatch paint itself with that theme's own colors
          <button key={id} data-theme={id} role="radio" aria-checked={on} onClick={() => { haptic(); setTheme(id) }}
            className={`theme-swatch ${on ? 'theme-swatch-on' : ''}`}>
            <div className="flex items-center gap-1.5">
              <span className="h-5 w-5 rounded-full bg-neon shadow-glow-sm" />
              <span className="h-5 w-5 rounded-full bg-ember" />
              <span className="h-5 w-5 rounded-full border border-neon/20 bg-coal" />
              {on && <span className="ml-auto font-display text-base font-bold text-neon">✓</span>}
            </div>
            <div className="mt-2.5 font-display text-sm font-bold text-bone">{t(`theme_${id}`)}</div>
            <div className="accent-bar mt-2 h-1.5 rounded-full" />
          </button>
        )
      })}
    </div>
  )

  return (
    <Sheet open={open} onClose={onClose} title={t('settings')}>
      <div className="space-y-6">
        <section>
          <h4 className="section-label">{t('language')}</h4>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t('language')}>
            {LANGS.map((l) => {
              const on = lang === l.id
              return (
                <button key={l.id} role="radio" aria-checked={on} onClick={() => { haptic(); setLang(l.id) }}
                  className={`chip flex flex-col items-center gap-0.5 rounded-2xl px-2 py-2.5 ${on ? 'chip-on' : ''}`}>
                  <span className="text-base font-bold">{l.code}</span>
                  <span className="text-xs font-medium">{l.name}</span>
                </button>
              )
            })}
          </div>
        </section>

        <section>
          <h4 className="section-label">{t('font')}</h4>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('font')}>
            {FONTS.map((f) => {
              const on = font === f.id
              return (
                // data-font makes each option show itself in its own font
                <button key={f.id} data-font={f.id} role="radio" aria-checked={on} onClick={() => { haptic(); setFont(f.id) }}
                  className={`font-option ${on ? 'font-option-on' : ''}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-display text-[15px] font-bold text-bone">{f.name}</span>
                    {on && <span className="font-display text-sm font-bold text-neon">✓</span>}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-ash">{t('font_sample')}</div>
                </button>
              )
            })}
          </div>
        </section>

        <section>
          <h4 className="section-label">{t('themes_dark')}</h4>
          {swatches(DARK)}
        </section>
        <section>
          <h4 className="section-label">{t('themes_light')}</h4>
          {swatches(LIGHT)}
        </section>
      </div>
    </Sheet>
  )
}
