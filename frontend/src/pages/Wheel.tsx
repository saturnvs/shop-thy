import { useEffect, useRef, useState } from 'react'
import '../loyalty.css'
import { SpinResult, WheelState, api, fmtDate, haptic, uuid } from '../api'
import { sfx } from '../audio'
import { usePrefs } from '../prefs'
import { Empty, Reveal, Skeleton, burst } from '../ui'

const C = 150, R = 138
const pt = (t: number, r = R) => [C + r * Math.sin(t), C - r * Math.cos(t)]
function segPath(i: number, n: number) {
  const a = (2 * Math.PI) / n
  const [x1, y1] = pt(i * a); const [x2, y2] = pt((i + 1) * a)
  return `M${C},${C} L${x1},${y1} A${R},${R} 0 0 1 ${x2},${y2} Z`
}

export default function Wheel({ toast, onChanged }: { toast: (t: string) => void; onChanged: () => void }) {
  const { t } = usePrefs()
  const [st, setSt] = useState<WheelState | null>(null)
  const [rot, setRot] = useState(0)
  const [spinning, setSpinning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SpinResult | null>(null)
  const timers = useRef<number[]>([])

  const load = () => api<WheelState>('/wheel').then(setSt).catch((e) => toast(e.message))
  useEffect(() => { load(); return () => timers.current.forEach(clearTimeout) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const label = (p: { kind: string; value: number }) =>
    p.kind === 'discount' ? t('prize_discount', { n: p.value }) : t('prize_points', { n: p.value })

  const spin = async () => {
    if (!st || busy) return
    setBusy(true); setResult(null)
    let r: SpinResult
    try {
      // the prize is drawn by the server; the client only animates to the segment the server returns
      r = await api<SpinResult>('/wheel/spin', { request_id: uuid() })
    } catch (e) { haptic('error'); toast((e as Error).message); setBusy(false); load(); return }
    const n = st.prizes.length; const seg = 360 / n
    const cur = ((rot % 360) + 360) % 360
    const jitter = (Math.random() - 0.5) * seg * 0.6
    setSpinning(true)
    setRot(rot + 360 * 6 + ((360 - cur - (r.index + 0.5) * seg + jitter + 720) % 360))
    const T = 5200; const N = 42
    for (let k = 1; k <= N; k++) timers.current.push(window.setTimeout(() => sfx.tap(), T * (1 - Math.pow(1 - k / N, 2))))
    timers.current.push(window.setTimeout(() => {
      setResult(r); setBusy(false)
      haptic('success'); burst()
      setSt((s) => s && ({ ...s, free_available: r.free_available, extra_spins: r.extra_spins, balance: r.balance,
        history: [{ kind: r.prize.kind, value: r.prize.value, at: new Date().toISOString() }, ...s.history].slice(0, 10) }))
      onChanged()
    }, T + 150))
  }

  const buy = async () => {
    if (!st || busy) return
    setBusy(true)
    try {
      const r = await api<{ balance: number; extra_spins: number }>('/wheel/buy-spin', { request_id: uuid() })
      setSt({ ...st, balance: r.balance, extra_spins: r.extra_spins })
      haptic('success'); toast(t('wheel_bought')); onChanged()
    } catch (e) { haptic('error'); toast((e as Error).message) }
    setBusy(false)
  }

  if (!st) return <Skeleton n={2} />
  if (st.prizes.length === 0) return <Empty title={t('wheel_title')} hint={t('wheel_none')} />
  const n = st.prizes.length
  const canSpin = st.free_available || st.extra_spins > 0

  return (
    <div className="space-y-5 pb-4">
      <Reveal>
        <h2 className="font-display text-xl font-extrabold">{t('wheel_title')}</h2>
        <p className="mt-1 text-sm text-ash">{t('wheel_sub')}</p>
      </Reveal>

      <Reveal i={1}>
        <div className="wheel-wrap">
          <div className="wheel-glow" aria-hidden />
          <div className="wheel-pointer" aria-hidden />
          <div className={`wheel-disc ${spinning ? 'spinning' : ''}`} style={{ transform: `rotate(${rot}deg)` }}>
            <svg viewBox="0 0 300 300" className="h-full w-full" role="img" aria-label={t('wheel_title')}>
              {st.prizes.map((p, i) => {
                const mid = ((i + 0.5) / n) * 2 * Math.PI
                const [x, y] = pt(mid, R * 0.68)
                const fill = p.kind === 'discount' ? 'rgb(var(--c-neon))' : 'rgb(var(--c-ember))'
                return (
                  <g key={p.id}>
                    <path d={segPath(i, n)} style={{ fill, opacity: i % 2 ? 0.78 : 1 }} stroke="rgb(var(--c-void))" strokeWidth="2" />
                    <text className="wheel-seg-text" x={x} y={y} transform={`rotate(${(mid * 180) / Math.PI} ${x} ${y})`}>{label(p)}</text>
                  </g>
                )
              })}
              <circle cx={C} cy={C} r={R + 4} className="wheel-ring" />
              <circle cx={C} cy={C} r={R - 6} className="wheel-ring2" />
              {Array.from({ length: 24 }).map((_, i) => { const [bx, by] = pt((i / 24) * 2 * Math.PI, R + 4); return <circle key={i} className="wheel-bulb" cx={bx} cy={by} r="2.6" /> })}
            </svg>
          </div>
          <div className="wheel-hub"><span>{t('wheel_title').split(' ')[0].slice(0, 5).toUpperCase()}</span></div>
        </div>
      </Reveal>

      <Reveal i={2}>
        <div className="card space-y-3 p-4 text-center">
          <p className={`text-sm font-semibold ${st.free_available ? 'text-neon' : 'text-ash'}`}>{st.free_available ? t('wheel_free') : t('wheel_next')}</p>
          <div className="flex justify-center gap-2 text-xs font-bold">
            <span className="chip">{t('wheel_extra', { n: st.extra_spins })}</span>
            <span className="chip">{t('wheel_balance', { n: st.balance })}</span>
          </div>
          <button className="btn w-full text-lg" disabled={!canSpin || busy} onClick={spin}>
            {busy ? t('wheel_spinning') : canSpin ? t('wheel_spin') : t('wheel_nospins')}
          </button>
          <button className="btn-ghost w-full" disabled={busy || st.balance < st.spin_cost} onClick={buy}>{t('wheel_buy', { n: st.spin_cost })}</button>
        </div>
      </Reveal>

      {result && (
        <div className="card result-card space-y-2 p-5">
          <div className="price text-3xl">{label(result.prize)}</div>
          <p className="font-display text-base font-bold">
            {result.prize.kind === 'discount' ? t('wheel_won_discount', { n: result.prize.value }) : t('wheel_won_points', { n: result.prize.value })}
          </p>
          {result.code && (
            <>
              <button className="code-chip rounded-full border border-neon/40 px-4 py-2 text-neon"
                onClick={() => { navigator.clipboard?.writeText(result.code!); haptic('success'); toast(t('promo_copied')) }}>{result.code}</button>
              <p className="text-xs text-ash">{t('wheel_code_hint', { code: result.code })}{result.expires ? ` · ${t('promo_until', { date: fmtDate(result.expires) })}` : ''}</p>
            </>
          )}
        </div>
      )}

      <Reveal i={3}>
        <h3 className="mb-2 font-display text-sm font-bold">{t('wheel_history')}</h3>
        {st.history.length === 0 ? <p className="text-sm text-ash">{t('wheel_none')}</p> : (
          <div className="card">
            {st.history.map((h, i) => (
              <div key={i} className="ledger-row text-sm">
                <span className="font-display font-bold">{label(h)}</span><span className="text-xs text-ash">{fmtDate(h.at)}</span>
              </div>
            ))}
          </div>
        )}
      </Reveal>
    </div>
  )
}
