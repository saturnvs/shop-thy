import { useEffect, useState } from 'react'
import { Product, api, haptic, tg } from '../api'
import { Badges, FreeTag, Media, Skeleton } from '../ui'
import { usePrefs } from '../prefs'

export default function ProductPage({ id, toast, onChanged }: { id: number; toast: (t: string) => void; onChanged: () => void }) {
  const { t } = usePrefs()
  const [p, setP] = useState<Product | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => api<Product>(`/products/${id}`).then(setP).catch((e) => toast(e.message))
  useEffect(() => { load() }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!p) return <Skeleton n={1} />

  // Everything is free: the server sends the file straight to the user's chat with the bot.
  const get = async () => {
    if (!tg?.initData) return toast(t('open_in_tg'))
    setBusy(true)
    try {
      await api(`/products/${p.id}/get`, {})
      haptic('success')
      toast(t('sent_to_chat'))
      await load(); onChanged()
    } catch (e) { haptic('error'); toast((e as Error).message) }
    setBusy(false)
  }

  return (
    <div className="space-y-4 pb-4">
      <div className="card relative overflow-hidden">
        <Media p={p} className="aspect-[4/3] w-full" />
        <div className="absolute left-3 top-3"><Badges p={p} /></div>
      </div>
      <div>
        <h2 className="font-display text-2xl font-bold leading-tight">{p.title}</h2>
        <div className="mt-2"><FreeTag /></div>
      </div>
      {p.description && <p className="whitespace-pre-line text-[15px] leading-relaxed text-bone/85">{p.description}</p>}

      <button className="btn w-full text-lg" disabled={busy} onClick={get}>
        {busy ? t('sending') : p.owned ? t('send_again') : t('get_free')}
      </button>
      <p className="text-center text-xs text-ash">{t('free_note')}</p>
    </div>
  )
}
