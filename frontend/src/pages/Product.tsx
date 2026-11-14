import { useEffect, useState } from 'react'
import { Product, api, haptic, tg } from '../api'
import { Badges, Media, PriceTag, Skeleton } from '../ui'

export default function ProductPage({ id, toast, onChanged }: { id: number; toast: (t: string) => void; onChanged: () => void }) {
  const [p, setP] = useState<Product | null>(null)
  const [code, setCode] = useState('')
  const [applied, setApplied] = useState<{ code: string; price: number; percent: number } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => api<Product>(`/products/${id}`).then(setP).catch((e) => toast(e.message))
  useEffect(() => { load() }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!p) return <Skeleton n={1} />

  const applyCode = async () => {
    try {
      const r = await api<{ percent: number; price: number }>('/promo/check', { product_id: p.id, code })
      setApplied({ code: code.trim().toUpperCase(), ...r })
      haptic('success')
    } catch (e) { setApplied(null); haptic('error'); toast((e as Error).message) }
  }

  const waitForDelivery = async (orderId: number) => {
    for (let i = 0; i < 12; i++) {
      const o = await api<{ status: string }>(`/orders/${orderId}`).catch(() => null)
      if (o?.status === 'delivered') return true
      await new Promise((r) => setTimeout(r, 1500))
    }
    return false
  }

  const buy = async () => {
    if (!tg?.openInvoice) return toast('Open this shop inside Telegram to pay with Stars.')
    setBusy(true)
    try {
      const o = await api<{ order_id: number; invoice_link: string }>('/orders', { product_id: p.id, promo_code: applied?.code ?? null })
      tg.openInvoice(o.invoice_link, async (status: string) => {
        if (status === 'paid') {
          haptic('success')
          toast('Payment confirmed. Sending your files…')
          const ok = await waitForDelivery(o.order_id)
          toast(ok ? 'Delivered. Check your chat with the bot.' : 'Paid. Delivery is on its way to your chat.')
          await load(); onChanged()
        } else if (status === 'failed') { haptic('error'); toast('Payment failed. You were not charged.') }
        setBusy(false)
      })
    } catch (e) { haptic('error'); toast((e as Error).message); setBusy(false) }
  }

  const download = async () => {
    setBusy(true)
    try {
      const orders = await api<{ id: number; product_id: number; status: string }[]>('/orders')
      const o = orders.find((x) => x.product_id === p.id && ['paid', 'delivered'].includes(x.status))
      if (o) { await api(`/orders/${o.id}/resend`, {}); toast('Sent to your chat with the bot.') }
    } catch (e) { toast((e as Error).message) }
    setBusy(false)
  }

  const price = applied ? applied.price : p.price
  return (
    <div className="space-y-4 pb-4">
      <div className="card relative overflow-hidden">
        <Media p={p} className="aspect-[4/3] w-full" />
        <div className="absolute left-3 top-3"><Badges p={p} /></div>
      </div>
      <div>
        <h2 className="font-display text-2xl font-bold leading-tight">{p.title}</h2>
        <div className="mt-2"><PriceTag big price={price} original={applied ? p.price : p.original_price} /></div>
        {applied && <p className="mt-1 text-sm text-ash">Code {applied.code} applied · -{applied.percent}%</p>}
      </div>
      {p.description && <p className="whitespace-pre-line text-[15px] leading-relaxed text-bone/85">{p.description}</p>}

      {p.owned ? (
        <button className="btn w-full" disabled={busy} onClick={download}>Send my files again</button>
      ) : (
        <>
          <div className="flex gap-2">
            <input className="field" placeholder="Promo code" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Promo code" />
            <button className="btn-ghost shrink-0" disabled={!code.trim()} onClick={applyCode}>Apply</button>
          </div>
          <button className="btn w-full text-lg" disabled={busy} onClick={buy}>
            {busy ? 'Processing…' : `Buy for ⭐ ${price}`}
          </button>
          <p className="text-center text-xs text-ash">Paid in Telegram Stars. Delivered instantly in your chat.</p>
        </>
      )}
    </div>
  )
}
