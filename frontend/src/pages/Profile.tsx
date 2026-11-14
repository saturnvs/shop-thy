import { useEffect, useState } from 'react'
import { Me, OrderRow, Product, Tx, api, fmtDate, haptic, tg } from '../api'
import { Empty, ProductCard, Sheet } from '../ui'

type View = 'orders' | 'favorites' | 'transactions'
const STATUS: Record<string, string> = { paid: 'Paid', delivering: 'Sending', delivered: 'Delivered', refunded: 'Refunded', pending: 'Pending' }

export default function Profile({ me, toast, onOpen }: { me: Me; toast: (t: string) => void; onOpen: (id: number) => void }) {
  const [view, setView] = useState<View>('orders')
  const [orders, setOrders] = useState<OrderRow[] | null>(null)
  const [favs, setFavs] = useState<Product[] | null>(null)
  const [txs, setTxs] = useState<Tx[] | null>(null)
  const [help, setHelp] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    const err = (e: Error) => toast(e.message)
    if (view === 'orders') api<OrderRow[]>('/orders').then(setOrders).catch(err)
    if (view === 'favorites') api<Product[]>('/favorites').then(setFavs).catch(err)
    if (view === 'transactions') api<Tx[]>('/transactions').then(setTxs).catch(err)
  }, [view, toast])

  const resend = async (id: number) => {
    try { await api(`/orders/${id}/resend`, {}); haptic('success'); toast('Sent to your chat with the bot.') }
    catch (e) { haptic('error'); toast((e as Error).message) }
  }
  const sendHelp = async () => {
    try { await api('/support', { message: msg }); setMsg(''); setHelp(false); toast('Message sent. We will reply in the bot chat.') }
    catch (e) { toast((e as Error).message) }
  }
  const unfav = (p: Product) => {
    setFavs((xs) => xs && xs.filter((x) => x.id !== p.id))
    api(`/favorites/${p.id}`, {}).catch((e) => toast(e.message))
  }

  return (
    <div className="space-y-5">
      <section className="card flex items-center gap-4 p-4">
        <div className="grid h-14 w-14 place-items-center rounded-full font-display text-2xl font-bold text-white shadow-glow"
          style={{ background: 'linear-gradient(135deg,#ff2340,#5a0a12)' }}>
          {(me.first_name ?? '?').slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0">
          <div className="truncate font-display text-lg font-bold">{me.first_name ?? 'Customer'}</div>
          <div className="truncate text-sm text-ash">{me.username ? `@${me.username} · ` : ''}ID {me.id}</div>
        </div>
      </section>

      <section className="grid grid-cols-3 gap-3 text-center">
        {[['Orders', me.orders], ['Spent', `⭐ ${me.spent}`], ['Points', me.points]].map(([k, v]) => (
          <div key={k as string} className="card py-3">
            <div className="price text-xl">{v}</div><div className="text-xs text-ash">{k}</div>
          </div>
        ))}
      </section>

      <div className="flex gap-2">
        {(['orders', 'favorites', 'transactions'] as View[]).map((v) => (
          <button key={v} className={`chip flex-1 capitalize ${view === v ? 'chip-on' : ''}`} onClick={() => setView(v)}>{v}</button>
        ))}
      </div>

      {view === 'orders' && (orders === null ? <div className="card h-24 animate-pulse" /> : orders.length === 0 ? (
        <Empty title="No orders yet" hint="Your purchases and downloads will appear here." />
      ) : (
        <div className="space-y-3">
          {orders.map((o) => (
            <div key={o.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <button className="text-left font-bold" onClick={() => onOpen(o.product_id)}>{o.title}</button>
                <span className="price shrink-0">⭐ {o.price}</span>
              </div>
              <div className="mt-1 flex items-center justify-between text-sm text-ash">
                <span>#{o.id} · {fmtDate(o.created_at)} · {STATUS[o.status] ?? o.status}</span>
                {['paid', 'delivered'].includes(o.status) && <button className="btn-ghost" onClick={() => resend(o.id)}>Download</button>}
              </div>
            </div>
          ))}
        </div>
      ))}

      {view === 'favorites' && (favs === null ? <div className="card h-24 animate-pulse" /> : favs.length === 0 ? (
        <Empty title="No favorites yet" hint="Tap the heart on any product to save it here." />
      ) : (
        <div className="grid grid-cols-2 gap-3">{favs.map((p) => <ProductCard key={p.id} p={p} onOpen={() => onOpen(p.id)} onFav={() => unfav(p)} />)}</div>
      ))}

      {view === 'transactions' && (txs === null ? <div className="card h-24 animate-pulse" /> : txs.length === 0 ? (
        <Empty title="No transactions yet" />
      ) : (
        <div className="card divide-y divide-neon/10">
          {txs.map((t) => (
            <div key={t.id} className="flex items-center justify-between px-4 py-3 text-sm">
              <div><div>{t.kind === 'payment' ? 'Payment' : 'Refund'}{t.order_id ? ` · order #${t.order_id}` : ''}</div><div className="text-xs text-ash">{fmtDate(t.at)}</div></div>
              <div className={`font-display font-bold ${t.kind === 'payment' ? 'text-bone' : 'text-neon'}`}>{t.kind === 'payment' ? '-' : '+'}⭐ {t.amount}</div>
            </div>
          ))}
        </div>
      ))}

      <button className="btn-ghost w-full" onClick={() => setHelp(true)}>Contact support</button>
      {me.support_username && (
        <button className="w-full text-center text-sm text-ash underline" onClick={() => tg?.openTelegramLink(`https://t.me/${me.support_username}`)}>
          Or message @{me.support_username}
        </button>
      )}

      <Sheet open={help} onClose={() => setHelp(false)} title="Contact support">
        <textarea className="field h-32 resize-none" placeholder="Describe your issue. Include the order number if you have one."
          value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={1500} />
        <button className="btn mt-3 w-full" disabled={msg.trim().length < 3} onClick={sendHelp}>Send message</button>
      </Sheet>
    </div>
  )
}
