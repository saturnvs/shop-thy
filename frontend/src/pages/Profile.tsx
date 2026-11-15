import { useEffect, useState } from 'react'
import { Me, OrderRow, Product, api, fmtDate, haptic, tg } from '../api'
import { Empty, ProductCard, Sheet } from '../ui'
import { Key } from '../i18n'
import { usePrefs } from '../prefs'

type View = 'orders' | 'favorites'
const STATUS: Record<string, Key> = { paid: 'st_paid', delivering: 'st_delivering', delivered: 'st_delivered', refunded: 'st_refunded', pending: 'st_pending' }
const VIEW_LABEL: Record<View, Key> = { orders: 'view_downloads', favorites: 'view_favorites' }

export default function Profile({ me, toast, onOpen, onSettings }: { me: Me; toast: (t: string) => void; onOpen: (id: number) => void; onSettings: () => void }) {
  const { t, lang } = usePrefs()
  const [view, setView] = useState<View>('orders')
  const [orders, setOrders] = useState<OrderRow[] | null>(null)
  const [favs, setFavs] = useState<Product[] | null>(null)
  const [help, setHelp] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    const err = (e: Error) => toast(e.message)
    if (view === 'orders') api<OrderRow[]>('/orders').then(setOrders).catch(err)
    if (view === 'favorites') api<Product[]>('/favorites').then(setFavs).catch(err)
  }, [view, toast])

  const resend = async (id: number) => {
    try { await api(`/orders/${id}/resend`, {}); haptic('success'); toast(t('sent_to_chat')) }
    catch (e) { haptic('error'); toast((e as Error).message) }
  }
  const sendHelp = async () => {
    try { await api('/support', { message: msg }); setMsg(''); setHelp(false); toast(t('msg_sent')) }
    catch (e) { toast((e as Error).message) }
  }
  const unfav = (p: Product) => {
    setFavs((xs) => xs && xs.filter((x) => x.id !== p.id))
    api(`/favorites/${p.id}`, {}).catch((e) => toast(e.message))
  }

  return (
    <div className="space-y-5">
      <section className="card flex items-center gap-4 p-4">
        <div className="avatar-glow grid h-14 w-14 shrink-0 place-items-center rounded-full font-display text-2xl font-bold text-onaccent shadow-glow">
          {(me.first_name ?? '?').slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-lg font-bold">{me.first_name ?? t('customer')}</div>
          <div className="truncate text-sm text-ash">{me.username ? `@${me.username} · ` : ''}ID {me.id}</div>
        </div>
        <div className="shrink-0 text-center">
          <div className="price text-xl">{me.downloads}</div>
          <div className="text-xs text-ash">{t('stat_downloads')}</div>
        </div>
      </section>

      <div className="flex gap-2">
        {(['orders', 'favorites'] as View[]).map((v) => (
          <button key={v} className={`chip flex-1 px-2 ${view === v ? 'chip-on' : ''}`} onClick={() => setView(v)}>{t(VIEW_LABEL[v])}</button>
        ))}
      </div>

      {view === 'orders' && (orders === null ? <div className="card h-24 animate-pulse" /> : orders.length === 0 ? (
        <Empty title={t('no_orders')} hint={t('no_orders_hint')} />
      ) : (
        <div className="space-y-3">
          {orders.map((o) => (
            <div key={o.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <button className="text-left font-bold" onClick={() => onOpen(o.product_id)}>{o.title}</button>
              </div>
              <div className="mt-1 flex items-center justify-between text-sm text-ash">
                <span>#{o.id} · {fmtDate(o.created_at)} · {STATUS[o.status] ? t(STATUS[o.status]) : o.status}</span>
                {['paid', 'delivered'].includes(o.status) && <button className="btn-ghost" onClick={() => resend(o.id)}>{t('download')}</button>}
              </div>
            </div>
          ))}
        </div>
      ))}

      {view === 'favorites' && (favs === null ? <div className="card h-24 animate-pulse" /> : favs.length === 0 ? (
        <Empty title={t('no_favs')} hint={t('no_favs_hint')} />
      ) : (
        <div className="grid grid-cols-2 gap-3">{favs.map((p) => <ProductCard key={p.id} p={p} onOpen={() => onOpen(p.id)} onFav={() => unfav(p)} />)}</div>
      ))}

      <button className="btn-ghost w-full justify-between" onClick={onSettings}>
        <span>🎨 {t('prefs_button')}</span><span className="text-ash">{lang.toUpperCase()}</span>
      </button>
      <button className="btn-ghost w-full" onClick={() => setHelp(true)}>{t('contact_support')}</button>
      {me.support_username && (
        <button className="w-full text-center text-sm text-ash underline" onClick={() => tg?.openTelegramLink(`https://t.me/${me.support_username}`)}>
          {t('or_message', { u: me.support_username })}
        </button>
      )}

      <Sheet open={help} onClose={() => setHelp(false)} title={t('contact_support')}>
        <textarea className="field h-32 resize-none" placeholder={t('support_ph')}
          value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={1500} />
        <button className="btn mt-3 w-full" disabled={msg.trim().length < 3} onClick={sendHelp}>{t('send_message')}</button>
      </Sheet>
    </div>
  )
}
