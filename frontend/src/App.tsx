import { useCallback, useEffect, useRef, useState } from 'react'
import { Me, api, tg } from './api'
import { Key } from './i18n'
import { usePrefs } from './prefs'
import SettingsSheet from './Settings'
import { Toast } from './ui'
import Shop from './pages/Shop'
import ProductPage from './pages/Product'
import Profile from './pages/Profile'

type Tab = 'shop' | 'profile'
const TABS: { id: Tab; label: Key; icon: string }[] = [
  { id: 'shop', label: 'tab_shop', icon: '🛍' },
  { id: 'profile', label: 'tab_profile', icon: '👤' },
]

export default function App() {
  const { t, lang } = usePrefs()
  const [tab, setTab] = useState<Tab>('shop')
  const [productId, setProductId] = useState<number | null>(null)
  const [me, setMe] = useState<Me | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [toastText, setToastText] = useState<string | null>(null)
  const [settings, setSettings] = useState(false)
  const timer = useRef<number>()

  const toast = useCallback((text: string) => {
    setToastText(text)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToastText(null), 3200)
  }, [])

  const refreshMe = useCallback(() => api<Me>('/me').then(setMe).catch((e) => setFatal(e.message)), [])
  useEffect(() => { refreshMe() }, [refreshMe])

  // Telegram's native back button closes the product page
  useEffect(() => {
    const bb = tg?.BackButton
    if (!bb) return
    const back = () => setProductId(null)
    if (productId !== null) { bb.show(); bb.onClick(back) } else bb.hide()
    return () => bb.offClick(back)
  }, [productId])

  const settingsButton = (
    <button className="btn-ghost px-3" onClick={() => setSettings(true)} aria-label={t('prefs_button')}>
      🎨 {lang.toUpperCase()}
    </button>
  )

  if (fatal) {
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div className="fixed right-4 top-4">{settingsButton}</div>
        <div>
          <div className="neon-text font-display text-3xl font-bold">Shop - Thy</div>
          <p className="mt-3 text-ash">{fatal}</p>
          <button className="btn mt-5" onClick={() => location.reload()}>{t('try_again')}</button>
        </div>
        <SettingsSheet open={settings} onClose={() => setSettings(false)} />
      </div>
    )
  }

  return (
    <div className="mx-auto flex h-full max-w-md flex-col">
      <Toast text={toastText} />
      <header className="flex items-center justify-between gap-2 px-5 pb-2 pt-4">
        <h1 className="logo-on neon-text min-w-0 break-words font-display leading-tight text-2xl font-bold tracking-wide text-neon">{me?.shop_name ?? 'Shop - Thy'}</h1>
        <div className="flex shrink-0 gap-2">
          {settingsButton}
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 pb-28">
        <div key={`${tab}-${productId}`} className="view">
          {productId !== null ? (
            <ProductPage id={productId} toast={toast} onChanged={refreshMe} />
          ) : tab === 'shop' ? (
            <Shop onOpen={setProductId} toast={toast} />
          ) : (
            me && <Profile me={me} toast={toast} onOpen={(id) => { setProductId(id) }} onSettings={() => setSettings(true)} />
          )}
        </div>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-md px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex rounded-full border border-neon/25 bg-void/80 p-1.5 shadow-glow-sm backdrop-blur-xl">
          {TABS.map((x) => {
            const on = tab === x.id && productId === null
            return (
              <button key={x.id} onClick={() => { setProductId(null); setTab(x.id) }} aria-current={on ? 'page' : undefined}
                className={`flex flex-1 flex-col items-center rounded-full py-2 font-display text-xs font-semibold transition ${on ? 'tab-on' : 'text-ash'}`}>
                <span className="text-lg leading-none">{x.icon}</span>
                {t(x.label)}
              </button>
            )
          })}
        </div>
      </nav>

      <SettingsSheet open={settings} onClose={() => setSettings(false)} />
    </div>
  )
}
