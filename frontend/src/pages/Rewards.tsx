import { useEffect, useState } from 'react'
import { RewardsData, api, fmtDate, haptic } from '../api'
import { Empty } from '../ui'

export default function Rewards({ toast, onChanged }: { toast: (t: string) => void; onChanged: () => void }) {
  const [d, setD] = useState<RewardsData | null>(null)
  const load = () => api<RewardsData>('/rewards').then(setD).catch((e) => toast(e.message))
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <div className="card h-40 animate-pulse" />

  const act = async (fn: () => Promise<string>) => {
    try { const msg = await fn(); haptic('success'); toast(msg); await load(); onChanged() }
    catch (e) { haptic('error'); toast((e as Error).message) }
  }

  return (
    <div className="space-y-5">
      <section className="card p-5 text-center" style={{ background: 'radial-gradient(90% 120% at 50% 0%, rgba(255,35,64,.28), #0d0709 70%)' }}>
        <div className="text-sm text-ash">Your points</div>
        <div className="neon-text font-display text-6xl font-bold text-neon">{d.points}</div>
        <p className="mt-1 text-sm text-ash">
          Earn {d.points_per_star} point per ⭐ spent · +{d.loyalty_bonus} bonus every {d.loyalty_every} orders
        </p>
        <button className="btn mt-4 w-full" disabled={!d.checkin_available}
          onClick={() => act(async () => { const r = await api<{ points: number }>('/checkin', {}); return `+${r.points} points claimed` })}>
          {d.checkin_available ? `Claim daily bonus +${d.checkin_points}` : 'Daily bonus claimed'}
        </button>
      </section>

      <section>
        <h3 className="mb-2 font-display text-lg font-bold">Exclusive offers</h3>
        {d.rewards.length === 0 ? <Empty title="No offers right now" hint="New rewards are added regularly." /> : (
          <div className="space-y-3">
            {d.rewards.map((r) => (
              <div key={r.id} className="card flex items-center gap-3 p-4">
                <div className="flex-1">
                  <div className="font-bold">{r.name}</div>
                  {r.description && <div className="text-sm text-ash">{r.description}</div>}
                  <div className="price mt-1 text-sm">✦ {r.cost} points</div>
                </div>
                <button className="btn-ghost" disabled={d.points < r.cost}
                  onClick={() => act(async () => { const x = await api<{ code: string }>(`/rewards/${r.id}/redeem`, {}); return `Your code: ${x.code}` })}>
                  Redeem
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {d.codes.length > 0 && (
        <section>
          <h3 className="mb-2 font-display text-lg font-bold">Your promo codes</h3>
          <div className="space-y-2">
            {d.codes.map((c) => (
              <button key={c.code} className="card flex w-full items-center justify-between p-4 text-left"
                onClick={() => { navigator.clipboard?.writeText(c.code); toast('Code copied') }}>
                <span className="font-display text-lg font-bold tracking-wider text-neon">{c.code}</span>
                <span className="text-sm text-ash">-{c.percent}% · until {fmtDate(c.expires)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-2 font-display text-lg font-bold">Points history</h3>
        {d.ledger.length === 0 ? <Empty title="No points yet" hint="Make a purchase or claim your daily bonus." /> : (
          <div className="card divide-y divide-neon/10">
            {d.ledger.map((l, i) => (
              <div key={i} className="flex items-center justify-between px-4 py-3 text-sm">
                <div><div>{l.reason}</div><div className="text-xs text-ash">{fmtDate(l.at)}</div></div>
                <div className={`font-display font-bold ${l.delta >= 0 ? 'text-neon' : 'text-ash'}`}>{l.delta > 0 ? '+' : ''}{l.delta}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
