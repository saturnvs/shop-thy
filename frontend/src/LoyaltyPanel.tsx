import { useEffect, useState } from 'react'
import './loyalty.css'
import { PointsData, ReferralData, RewardsData, api, fmtDate, haptic, tg, uuid } from './api'
import { Key } from './i18n'
import { usePrefs } from './prefs'
import { CountUp, Reveal } from './ui'

const KINDS: Record<string, Key> = {
  order: 'led_order', order_refund: 'led_order_refund', wheel: 'led_wheel', spin_purchase: 'led_spin_purchase', reward: 'led_reward',
  referral_welcome: 'led_referral_welcome', referral_bonus: 'led_referral_bonus', loyalty_bonus: 'led_loyalty_bonus', checkin: 'led_checkin',
}

/** Profile section: points balance, rewards, referral link and statistics, points history. */
export default function LoyaltyPanel({ toast, shopName, onChanged }: { toast: (t: string) => void; shopName: string; onChanged?: () => void }) {
  const { t } = usePrefs()
  const [pts, setPts] = useState<PointsData | null>(null)
  const [rw, setRw] = useState<RewardsData | null>(null)
  const [ref, setRef] = useState<ReferralData | null>(null)
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = () => {
    api<PointsData>('/points').then(setPts).catch((e) => toast(e.message))
    api<RewardsData>('/rewards').then(setRw).catch(() => undefined)
    api<ReferralData>('/referral').then(setRef).catch(() => undefined)
  }
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const redeem = async (id: number) => {
    setBusy(true)
    try {
      const r = await api<{ code: string }>(`/rewards/${id}/redeem`, { request_id: uuid() })
      haptic('success'); toast(t('redeemed', { code: r.code })); load(); onChanged?.()
    } catch (e) { haptic('error'); toast((e as Error).message) }
    setBusy(false)
  }
  const copyLink = () => { if (ref) { navigator.clipboard?.writeText(ref.link); haptic('success'); toast(t('ref_copied')) } }
  const share = () => {
    if (!ref) return
    const url = `https://t.me/share/url?url=${encodeURIComponent(ref.link)}&text=${encodeURIComponent(t('ref_share_text', { shop: shopName }))}`
    if (tg?.openTelegramLink) tg.openTelegramLink(url); else copyLink()
  }
  const kindLabel = (k: string) => t(KINDS[k] ?? 'led_misc')

  return (
    <div className="space-y-5">
      <Reveal>
        <section className="card space-y-1 p-5 text-center">
          <div className="text-xs font-semibold text-ash">{t('points_title')} · {t('points_balance')}</div>
          <div className="neon-text font-display text-5xl font-black text-neon">{pts ? <CountUp value={pts.balance} /> : '–'}</div>
          {pts && <p className="text-xs text-ash">{t('points_earn', { x: pts.per_star, n: pts.bonus_spins })}</p>}
        </section>
      </Reveal>

      {rw && rw.rewards.length > 0 && (
        <Reveal i={1}>
          <h3 className="mb-2 font-display text-sm font-bold">{t('rewards_title')}</h3>
          <div className="space-y-2">
            {rw.rewards.map((r) => (
              <div key={r.id} className="card flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold">{r.name}</div>
                  <div className="price text-xs">{t('rw_cost', { n: r.cost })} → {t('promo_off', { n: r.percent })}</div>
                </div>
                <button className="btn-ghost !px-3 !py-2 text-xs" disabled={busy || rw.balance < r.cost} onClick={() => redeem(r.id)}>{t('redeem')}</button>
              </div>
            ))}
          </div>
        </Reveal>
      )}

      {ref && (
        <Reveal i={2}>
          <section className="card space-y-3 p-4">
            <h3 className="font-display text-sm font-bold">{t('ref_title')}</h3>
            <p className="text-xs text-ash">{t('ref_desc', { w: ref.welcome_points, r: ref.reward_points })}</p>
            <button className="field w-full truncate text-left text-xs" onClick={copyLink} aria-label={t('ref_copy')}>{ref.link}</button>
            <div className="flex gap-2">
              <button className="btn-ghost flex-1" onClick={copyLink}>{t('ref_copy')}</button>
              <button className="btn flex-1 !py-2.5 text-sm" onClick={share}>{t('ref_share')}</button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {([[t('ref_invited'), ref.invited], [t('ref_purchased'), ref.purchased], [t('ref_points'), ref.points]] as [string, number][]).map(([k, v]) => (
                <div key={k} className="stat-box"><div className="price text-lg"><CountUp value={v} /></div><div className="text-[10px] text-ash">{k}</div></div>
              ))}
            </div>
          </section>
        </Reveal>
      )}

      <Reveal i={3}>
        <h3 className="mb-2 font-display text-sm font-bold">{t('points_history')}</h3>
        {!pts || pts.history.length === 0 ? <p className="text-sm text-ash">{t('points_none')}</p> : (
          <div className="card">
            {(all ? pts.history : pts.history.slice(0, 8)).map((h, i) => (
              <div key={`${h.at}-${i}`} className="ledger-row text-sm">
                <div><div className="font-semibold">{kindLabel(h.kind)}</div><div className="text-xs text-ash">{fmtDate(h.at)}</div></div>
                <div className={`font-display font-bold ${h.delta >= 0 ? 'text-neon' : 'text-ash'}`}>{h.delta > 0 ? '+' : ''}{h.delta}</div>
              </div>
            ))}
            {pts.history.length > 8 && <button className="w-full border-t border-neon/10 py-2 text-xs text-ash" onClick={() => setAll(!all)}>{all ? '▲' : '▼'} {pts.history.length}</button>}
          </div>
        )}
      </Reveal>
    </div>
  )
}
