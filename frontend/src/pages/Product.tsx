import { useEffect, useState } from 'react'
import { Product, api, haptic, tg } from '../api'
import { Badges, Media, PriceTag, Skeleton } from '../ui'
import { usePrefs } from '../prefs'

export default function ProductPage({ id, toast, onChanged }: { id: number; toast: (t: string) => void; onChanged: () => void }) {
  const { t } = usePrefs()
  const [p, setP] = useState<Product | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => api<Product>(`/products/${id}`).then(setP).catch((e) => toast(e.message))
  useEffect(() => { load() }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!p) return <Skeleton n={1} />

  // the order is confirmed by the bot a moment after Telegram reports "paid"
  const waitForConfirmation = async (orderId: number) => {
    for (let i = 0; i < 10; i++) {
      const o = await api<{ status: string }>(`/orders/${orderId}`).catch(() => null)
      if (o && o.status !== 'pending') return
      await new Promise((r) => setTimeout(r, 1000))
    }
  }

  const buy = async () => {
    if (!tg?.openInvoice) return toast(t('open_in_tg'))
    setBusy(true)
    try {
      const o = await api<{ order_id: number; invoice_link: string }>('/orders', { product_id: p.id })
      tg.openInvoice(o.invoice_link, async (status: string) => {
        if (status === 'paid') {
          haptic('success')
          toast(t('order_received'))
          await waitForConfirmation(o.order_id)
          await load(); onChanged()
        } else if (status === 'failed') { haptic('error'); toast(t('pay_failed')) }
        setBusy(false)
      })
    } catch (e) { haptic('error'); toast((e as Error).message); setBusy(false) }
  }

  const resend = async () => {
    setBusy(true)
    try {
      const orders = await api<{ id: number; product_id: number; status: string }[]>('/orders')
      const o = orders.find((x) => x.product_id === p.id && x.status === 'delivered')
      if (o) { await api(`/orders/${o.id}/resend`, {}); toast(t('sent_to_chat')) }
    } catch (e) { toast((e as Error).message) }
    setBusy(false)
  }

  const inProgress = p.order_status === 'paid' || p.order_status === 'delivering'
  return (
    <div className="space-y-4 pb-4">
      <div className="card relative overflow-hidden">
        <Media p={p} className="aspect-[4/3] w-full" />
        <div className="absolute left-3 top-3 right-3"><Badges p={p} /></div>
      </div>
      <div>
        <h2 className="font-display text-2xl font-bold leading-tight">{p.title}</h2>
        <div className="mt-2"><PriceTag big price={p.price} original={p.original_price} /></div>
      </div>
      {p.description && <p className="whitespace-pre-line text-[15px] leading-relaxed text-bone/85">{p.description}</p>}

      {p.price < 1 ? (
        <button className="btn w-full text-lg" disabled>{t('not_for_sale')}</button>
      ) : inProgress ? (
        <button className="btn w-full text-lg" disabled>{t('order_in_progress')}</button>
      ) : p.owned ? (
        p.deliverable
          ? <button className="btn w-full text-lg" disabled={busy} onClick={resend}>{busy ? t('sending') : t('send_again')}</button>
          : <button className="btn w-full text-lg" disabled>{t('st_delivered')}</button>
      ) : (
        <button className="btn w-full text-lg" disabled={busy} onClick={buy}>{busy ? t('sending') : t('buy', { price: p.price })}</button>
      )}
      <p className="text-center text-xs text-ash">{t('order_note')}</p>
    </div>
  )
}
