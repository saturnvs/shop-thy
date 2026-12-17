import { useEffect, useState } from 'react'
import '../loyalty.css'
import { PromoItem, api, fmtDate, haptic } from '../api'
import { usePrefs } from '../prefs'
import { Empty, Reveal, Skeleton } from '../ui'

type Tab = 'available' | 'upcoming' | 'used' | 'expired'
const TABS: { id: Tab; label: 'promos_available' | 'promos_upcoming' | 'promos_used' | 'promos_expired' }[] = [
  { id: 'available', label: 'promos_available' }, { id: 'upcoming', label: 'promos_upcoming' },
  { id: 'used', label: 'promos_used' }, { id: 'expired', label: 'promos_expired' },
]
const bucket = (p: PromoItem): Tab => (p.state === 'exhausted' ? 'expired' : p.state)

export default function Promos({ toast }: { toast: (t: string) => void }) {
  const { t } = usePrefs()
  const [items, setItems] = useState<PromoItem[] | null>(null)
  const [tab, setTab] = useState<Tab>('available')

  useEffect(() => { api<PromoItem[]>('/promos').then(setItems).catch((e) => toast(e.message)) }, [toast])
  if (!items) return <Skeleton n={3} />

  const shown = items.filter((p) => bucket(p) === tab)
  const copy = (code: string) => { navigator.clipboard?.writeText(code); haptic('success'); toast(t('promo_copied')) }

  return (
    <div className="space-y-4 pb-4">
      <Reveal>
        <h2 className="font-display text-xl font-extrabold">{t('promos_title')}</h2>
        <p className="mt-1 text-sm text-ash">{t('promo_tip')}</p>
      </Reveal>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {TABS.map((x) => (
          <button key={x.id} className={`chip ${tab === x.id ? 'chip-on' : ''}`} onClick={() => setTab(x.id)}>
            {t(x.label)} · {items.filter((p) => bucket(p) === x.id).length}
          </button>
        ))}
      </div>
      {shown.length === 0 ? <Empty title={t('promos_empty')} hint={t('promos_empty_hint')} /> : shown.map((p, i) => (
        <Reveal key={p.code} i={i}>
          <div className={`card promo-card ${tab === 'available' ? '' : 'promo-dim'}`}>
            <div className="promo-pct">-{p.percent}%</div>
            <div className="min-w-0 flex-1 space-y-1 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="code-chip truncate text-neon">{p.code}</span>
                {tab === 'available' && <button className="btn-ghost !px-3 !py-1.5 text-xs" onClick={() => copy(p.code)}>{t('promo_copy')}</button>}
              </div>
              <div className="space-y-0.5 text-xs text-ash">
                <div>{t('promo_off', { n: p.percent })}</div>
                {p.personal && <div>{t('promo_personal')}</div>}
                {p.product && <div>{t('promo_product', { title: p.product })}</div>}
                {p.starts_at && tab === 'upcoming' && <div>{t('promo_from', { date: fmtDate(p.starts_at) })}</div>}
                {p.ends_at && <div>{t('promo_until', { date: fmtDate(p.ends_at) })}</div>}
                {p.uses_left !== null && tab === 'available' && <div>{t('promo_uses_left', { n: p.uses_left })}</div>}
                {p.personal && p.per_user === 1 ? <div>{t('promo_single')}</div>
                  : p.per_user === 1 ? <div>{t('promo_once')}</div>
                  : p.per_user ? <div>{t('promo_per_user', { n: p.per_user })}</div> : null}
              </div>
            </div>
          </div>
        </Reveal>
      ))}
    </div>
  )
}
