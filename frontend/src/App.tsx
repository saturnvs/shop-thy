import { useCallback, useEffect, useRef, useState } from 'react'
import { Me, api, tg } from './api'
import { Toast } from './ui'
import Shop from './pages/Shop'
import ProductPage from './pages/Product'
import Rewards from './pages/Rewards'
import Profile from './pages/Profile'

type Tab = 'shop' | 'rewards' | 'profile'
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'shop', label: 'Shop', icon: '🛍' },
  { id: 'rewards', label: 'Rewards', icon: '🎁' },
  { id: 'profile', label: 'Profile', icon: '👤' },
]

export default function App() {
  const [tab, setTab] = useState<Tab>('shop')
  const [productId, setProductId] = useState<number | null>(null)
  const [me, setMe] = useState<Me | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [toastText, setToastText] = useState<string | null>(null)
  const timer = useRef<number>()

  const toast = useCallback((t: string) => {
    setToastText(t)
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

  if (fatal) {
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <div className="neon-text font-display text-3xl font-bold">Shop - Thy</div>
          <p className="mt-3 text-ash">{fatal}</p>
          <button className="btn mt-5" onClick={() => location.reload()}>Try again</button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto flex h-full max-w-md flex-col">
      <Toast text={toastText} />
      <header className="flex items-center justify-between px-5 pb-2 pt-4">
        <h1 className="logo-on neon-text font-display text-2xl font-bold tracking-wide text-neon">{me?.shop_name ?? 'Shop - Thy'}</h1>
        <button className="btn-ghost" onClick={() => { setProductId(null); setTab('rewards') }} aria-label="Your points">
          ✦ {me ? me.points : '–'}
        </button>
      </header>

      <main className="flex-1 overflow-y-auto px-4 pb-28">
        <div key={`${tab}-${productId}`} className="view">
          {productId !== null ? (
            <ProductPage id={productId} toast={toast} onChanged={refreshMe} />
          ) : tab === 'shop' ? (
            <Shop onOpen={setProductId} toast={toast} />
          ) : tab === 'rewards' ? (
            <Rewards toast={toast} onChanged={refreshMe} />
          ) : (
            me && <Profile me={me} toast={toast} onOpen={(id) => { setProductId(id) }} />
          )}
        </div>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-md px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex rounded-full border border-neon/25 bg-black/80 p-1.5 shadow-glow-sm backdrop-blur-xl">
          {TABS.map((t) => {
            const on = tab === t.id && productId === null
            return (
              <button key={t.id} onClick={() => { setProductId(null); setTab(t.id) }} aria-current={on ? 'page' : undefined}
                className={`flex flex-1 flex-col items-center rounded-full py-2 font-display text-xs font-semibold transition ${on ? 'text-white shadow-glow-sm' : 'text-ash'}`}
                style={on ? { background: 'linear-gradient(135deg,#ff2340,#8a0f1a)' } : undefined}>
                <span className="text-lg leading-none">{t.icon}</span>
                {t.label}
              </button>
            )
          })}
        </div>
      </nav>
    </div>
  )
}
