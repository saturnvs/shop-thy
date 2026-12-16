import { useCallback, useEffect, useRef, useState } from 'react'
import { Me, api, tg } from './api'
import { setSound, sfx, useSound } from './audio'
import Background from './Background'
import { Key } from './i18n'
import { usePrefs } from './prefs'
import SettingsSheet from './Settings'
import { Icon, IconName, LogoMark, Toast } from './ui'
import Shop from './pages/Shop'
import ProductPage from './pages/Product'
import Profile from './pages/Profile'
import Wheel from './pages/Wheel'
import Promos from './pages/Promos'
import LoadingScreen from './LoadingScreen'

type Tab = 'shop' | 'wheel' | 'promos' | 'profile'
const TABS: { id: Tab; label: Key; icon: IconName }[] = [
  { id: 'shop', label: 'tab_shop', icon: 'bag' },
  { id: 'wheel', label: 'tab_wheel', icon: 'wheel' },
  { id: 'promos', label: 'tab_promos', icon: 'ticket' },
  { id: 'profile', label: 'tab_profile', icon: 'user' },
]

export default function App() {
  const { t, lang } = usePrefs()
  const snd = useSound()
  const anySound = snd.sfx || snd.music
  const [tab, setTab] = useState<Tab>('shop')
  const [productId, setProductId] = useState<number | null>(null)
  const [me, setMe] = useState<Me | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [toastText, setToastText] = useState<string | null>(null)
  const [settings, setSettings] = useState(false)
  const [loaderGone, setLoaderGone] = useState(false)
  const timer = useRef<number>()
  const firstRender = useRef(true)

  const toast = useCallback((text: string) => {
    setToastText(text)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToastText(null), 3200)
  }, [])

  const refreshMe = useCallback(() => api<Me>('/me').then(setMe).catch((e) => setFatal(e.message)), [])
  useEffect(() => { refreshMe() }, [refreshMe])

  // Loading screen: shown while /me has not answered, fades out afterwards
  const loading = me === null && !fatal
  useEffect(() => {
    if (loading) return
    const id = window.setTimeout(() => setLoaderGone(true), 700)
    return () => window.clearTimeout(id)
  }, [loading])

  // Telegram's native back button closes the product page; a soft sound marks open/close
  useEffect(() => {
    if (firstRender.current) firstRender.current = false
    else if (productId !== null) sfx.open(); else sfx.back()
    const bb = tg?.BackButton
    if (!bb) return
    const back = () => setProductId(null)
    if (productId !== null) { bb.show(); bb.onClick(back) } else bb.hide()
    return () => bb.offClick(back)
  }, [productId])

  const toggleSound = () => setSound(anySound ? { sfx: false, music: false } : { sfx: true, music: true })

  const settingsButton = (
    <button className="btn-ghost gap-1.5 !px-3" onClick={() => setSettings(true)} aria-label={t('prefs_button')}>
      <Icon name="palette" className="h-4 w-4" /> {lang.toUpperCase()}
    </button>
  )

  if (fatal) {
    return (
      <>
        <Background />
        {!loaderGone && <LoadingScreen hiding />}
        <div className="relative z-10 grid h-full place-items-center p-8 text-center">
          <div className="fixed right-4 top-4">{settingsButton}</div>
          <div>
            <div className="mx-auto w-fit"><LogoMark name="Shop - Thy" /></div>
            <p className="mt-3 text-ash">{fatal}</p>
            <button className="btn mt-5" onClick={() => location.reload()}>{t('try_again')}</button>
          </div>
          <SettingsSheet open={settings} onClose={() => setSettings(false)} />
        </div>
      </>
    )
  }

  const tabIndex = TABS.findIndex((x) => x.id === tab)
  return (
    <>
      <Background />
      {!loaderGone && <LoadingScreen hiding={!loading} />}
      <div className="relative z-10 mx-auto flex h-full max-w-md flex-col">
        <Toast text={toastText} />
        <header className="flex items-center gap-2 px-5 pb-2 pt-4">
          <h1 className="flex min-w-0 flex-1 items-center gap-2">
            <LogoMark name={me?.shop_name ?? 'Shop - Thy'} />
            <span className="live-dot" aria-hidden />
          </h1>
          <button className="icon-btn" onClick={toggleSound} aria-label={anySound ? t('mute_all') : t('unmute_all')} aria-pressed={anySound}>
            <Icon name={anySound ? 'sound' : 'mute'} />
          </button>
          {settingsButton}
        </header>

        <main className="flex-1 overflow-y-auto overflow-x-hidden px-4 pb-32">
          <div key={`${tab}-${productId}`} className="view">
            {productId !== null ? (
              <ProductPage id={productId} toast={toast} onChanged={refreshMe} />
            ) : tab === 'shop' ? (
              <Shop onOpen={setProductId} toast={toast} />
            ) : tab === 'wheel' ? (
              <Wheel toast={toast} onChanged={refreshMe} />
            ) : tab === 'promos' ? (
              <Promos toast={toast} />
            ) : (
              me && <Profile me={me} toast={toast} onOpen={(id) => { setProductId(id) }} onSettings={() => setSettings(true)} />
            )}
          </div>
        </main>

        <nav className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-md px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="nav-pill">
            <span className="nav-ind" style={{ width: `calc((100% - 0.75rem) / ${TABS.length})`, transform: `translateX(${tabIndex * 100}%)`, opacity: productId === null ? 1 : 0.4 }} />
            {TABS.map((x) => {
              const on = tab === x.id && productId === null
              return (
                <button key={x.id} onClick={() => { setProductId(null); setTab(x.id) }} aria-current={on ? 'page' : undefined}
                  className={`nav-btn ${on ? 'nav-btn-on' : ''}`}>
                  <Icon name={x.icon} className="nav-ico h-5 w-5" />
                  <span>{t(x.label)}</span>
                </button>
              )
            })}
          </div>
        </nav>

        <SettingsSheet open={settings} onClose={() => setSettings(false)} />
      </div>
    </>
  )
}
