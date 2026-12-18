import { CSSProperties, PointerEvent as RPointerEvent, ReactNode, useEffect, useRef, useState } from 'react'
import { BRAND } from './brand'
import { Product, haptic } from './api'
import { sfx } from './audio'
import { usePrefs } from './prefs'
import { isLiteMode } from './lite'

/* ---------- icons ---------- */
const ICONS = {
  bag: <><path d="M6 8h12l-1 12H7L6 8Z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></>,
  wheel: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2" /><path d="M12 3v7M12 14v7M3 12h7M14 12h7M5.6 5.6l5 5M13.4 13.4l5 5M18.4 5.6l-5 5M10.6 13.4l-5 5" /></>,
  ticket: <><path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8Z" /><path d="M14 6v12" strokeDasharray="2 2" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></>,
  sound: <><path d="M4 9v6h4l5 4V5L8 9H4Z" /><path d="M16 9a4 4 0 0 1 0 6" /><path d="M18.5 6.5a8 8 0 0 1 0 11" /></>,
  mute: <><path d="M4 9v6h4l5 4V5L8 9H4Z" /><path d="M17 9l5 6" /><path d="M22 9l-5 6" /></>,
  palette: <><circle cx="12" cy="12" r="9" /><circle cx="8.2" cy="10.5" r="1.1" /><circle cx="12" cy="7.8" r="1.1" /><circle cx="15.8" cy="10.5" r="1.1" /></>,
}
export type IconName = keyof typeof ICONS
export function Icon({ name, className = 'h-5 w-5' }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {ICONS[name]}
    </svg>
  )
}

/* ---------- brand ---------- */
export function LogoMark({ name }: { name: string }) {
  const logo = BRAND.logo
  if (logo) {
    return /\.(webm|mp4|mov)$/i.test(logo.src)
      ? <video className="logo-media" src={logo.src} poster={logo.poster} autoPlay loop muted playsInline preload="auto" aria-label={name} />
      : <img className="logo-media" src={logo.src} alt={name} />
  }
  return (
    <span className="wordmark" aria-label={name}>
      {Array.from(name).map((ch, i) => (
        <span key={i} aria-hidden className="wm-ch" style={{ animationDelay: `${i * 55}ms` }}>{ch === ' ' ? '\u00A0' : ch}</span>
      ))}
    </span>
  )
}

export function Marquee({ items }: { items: string[] }) {
  if (!items.length) return null
  let list = items
  while (list.length < 6) list = list.concat(items)
  return (
    <div className="marquee" aria-hidden>
      <div className="marquee-track">
        {[0, 1].map((k) => (
          <div key={k} className="marquee-row">{list.map((x, i) => <span key={i}>{x}<i>✦</i></span>)}</div>
        ))}
      </div>
    </div>
  )
}

/* ---------- motion helpers ---------- */
export function Reveal({ children, i = 0, className = '' }: { children: ReactNode; i?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [on, setOn] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (!('IntersectionObserver' in window)) { setOn(true); return }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setOn(true); io.disconnect() } }, { threshold: 0.1 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return <div ref={ref} className={`reveal ${on ? 'reveal-in' : ''} ${className}`} style={{ '--d': `${Math.min(i, 8) * 70}ms` } as CSSProperties}>{children}</div>
}

/** 3D tilt + light glare that follows the finger. */
export function Tilt({ children, className = '' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const move = (e: RPointerEvent) => {
    const el = ref.current
    if (!el || isLiteMode()) return
    const r = el.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width; const y = (e.clientY - r.top) / r.height
    el.style.setProperty('--ry', `${(x - 0.5) * 14}deg`); el.style.setProperty('--rx', `${(0.5 - y) * 14}deg`)
    el.style.setProperty('--mx', `${x * 100}%`); el.style.setProperty('--my', `${y * 100}%`); el.style.setProperty('--glare', '1')
  }
  const reset = () => {
    const el = ref.current
    if (!el) return
    el.style.setProperty('--rx', '0deg'); el.style.setProperty('--ry', '0deg'); el.style.setProperty('--glare', '0')
  }
  return (
    <div ref={ref} className={`tilt ${className}`} onPointerDown={move} onPointerMove={move} onPointerLeave={reset} onPointerUp={reset} onPointerCancel={reset}>
      {children}
    </div>
  )
}

export function CountUp({ value }: { value: number }) {
  const [v, setV] = useState(0)
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setV(value); return }
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 900)
      setV(Math.round(value * (1 - Math.pow(1 - k, 3))))
      if (k < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return <>{v}</>
}

/** Confetti burst (used when a payment succeeds). */
export function burst() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  const cx = window.innerWidth / 2; const cy = window.innerHeight * 0.6
  const colors = ['var(--c-neon)', 'var(--c-ember)', 'var(--c-bone)']
  for (let i = 0; i < 40; i++) {
    const s = document.createElement('span')
    const a = Math.random() * Math.PI * 2; const d = 90 + Math.random() * 170
    s.className = 'confetti'
    s.style.cssText = `left:${cx}px;top:${cy}px;--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d - 140}px;--r:${Math.random() * 720 - 360}deg;--c:${colors[i % 3]}`
    document.body.appendChild(s)
    window.setTimeout(() => s.remove(), 1500)
  }
}

/* ---------- catalog ---------- */
export function PriceTag({ price, original, big }: { price: number; original?: number | null; big?: boolean }) {
  if (price < 1) return null
  return (
    <div className="flex items-baseline gap-2">
      <span className={`price ${big ? 'text-3xl' : 'text-base'}`}>⭐ {price}</span>
      {original ? <span className="font-display text-xs text-ash line-through">⭐ {original}</span> : null}
    </div>
  )
}

export function Badges({ p }: { p: Pick<Product, 'is_new' | 'on_sale' | 'discount_percent' | 'availability' | 'stock_left'> }) {
  const { t } = usePrefs()
  const base = 'rounded-full px-2.5 py-0.5 font-display text-[10px] font-bold tracking-wide'
  return (
    <div className="flex flex-wrap gap-1.5">
      {p.availability === 'sold_out' && <span className={`${base} bg-void/80 text-bone`}>{t('badge_sold_out')}</span>}
      {p.availability === 'ended' && <span className={`${base} bg-void/80 text-bone`}>{t('badge_ended')}</span>}
      {p.availability === 'ok' && p.stock_left !== null && p.stock_left <= 5 && <span className={`${base} border border-neon bg-void/70 text-neon`}>{t('badge_left', { n: p.stock_left })}</span>}
      {p.is_new && <span className={`${base} badge-pulse bg-neon text-onaccent`}>{t('badge_new')}</span>}
      {p.on_sale && <span className={`${base} border border-neon bg-void/70 text-neon shadow-glow-sm`}>{t('badge_sale')} -{p.discount_percent}%</span>}
    </div>
  )
}

export function Media({ p, className = '' }: { p: Product; className?: string }) {
  if (p.media_url && p.media_type === 'video')
    return <video className={`object-cover ${className}`} src={p.media_url} muted loop playsInline autoPlay />
  if (p.media_url) return <img className={`object-cover ${className}`} src={p.media_url} alt={p.title} loading="lazy" />
  return (
    <div className={`grid place-items-center bg-gradient-to-br from-blood to-void font-display text-6xl font-black text-neon/70 ${className}`}>
      {p.title.slice(0, 1).toUpperCase()}
    </div>
  )
}

export function ProductCard({ p, onOpen, onFav, index = 0 }: { p: Product; onOpen: () => void; onFav: () => void; index?: number }) {
  const { t } = usePrefs()
  return (
    <Reveal i={index} className={index % 2 === 1 ? 'mt-6' : ''}>
      <Tilt className={`pcard ${p.on_sale ? 'spin-border' : ''}`}>
        <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === 'Enter' && onOpen()} className="relative block overflow-hidden rounded-[1.6rem] text-left">
          <Media p={p} className="pcard-media aspect-[3/4] w-full" />
          <div className="pcard-scrim" />
          <span className="pcard-index">{String(index + 1).padStart(2, '0')}</span>
          <div className="absolute left-3 right-14 top-3"><Badges p={p} /></div>
          <button aria-label={p.favorite ? t('fav_remove') : t('fav_add')}
            className="fav-btn absolute right-2.5 top-2.5 grid h-9 w-9 place-items-center rounded-full bg-void/55 text-lg backdrop-blur"
            onClick={(e) => { e.stopPropagation(); haptic(); onFav() }}>
            <span key={String(p.favorite)} className={p.favorite ? 'heart-pop text-neon neon-text' : 'text-bone/80'}>{p.favorite ? '♥' : '♡'}</span>
          </button>
          {p.owned && <span className="absolute right-3 top-14 rounded-full bg-void/70 px-2.5 py-0.5 font-display text-[10px] font-bold text-bone">{t('owned')}</span>}
          <div className="absolute inset-x-3 bottom-3 space-y-2">
            <div className="line-clamp-2 font-display text-[13px] font-bold leading-tight text-white drop-shadow">{p.title}</div>
            <div className="glass-pill inline-flex"><PriceTag price={p.price} original={p.original_price} /></div>
          </div>
        </div>
      </Tilt>
    </Reveal>
  )
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="card rise mx-auto mt-6 max-w-xs p-6 text-center">
      <div className="font-display text-base font-bold">{title}</div>
      {hint && <p className="mt-1 text-sm text-ash">{hint}</p>}
    </div>
  )
}

export function Skeleton({ n = 4 }: { n?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {Array.from({ length: n }).map((_, i) => <div key={i} className={`skeleton h-64 ${i % 2 ? 'mt-6' : ''}`} />)}
    </div>
  )
}

export function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} onClick={() => { onChange(!on); sfx.toggle() }} className="switch-row">
      <span className="font-display text-sm font-bold">{label}</span>
      <span className={`switch ${on ? 'switch-on' : ''}`}><i /></span>
    </button>
  )
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { t } = usePrefs()
  useEffect(() => { if (open) sfx.open() }, [open])
  if (!open) return null
  return (
    <div className="fade-in fixed inset-0 z-50 flex items-end bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label={title}
        className="sheet-panel card mx-auto max-h-[88vh] w-full max-w-md overflow-y-auto rounded-b-none p-5 pb-[max(2rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="font-display text-base font-bold">{title}</h3>
          <button aria-label={t('close')} className="text-2xl leading-none text-ash" onClick={onClose}>×</button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Toast({ text }: { text: string | null }) {
  if (!text) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[60] flex justify-center px-4">
      <div key={text} className="toast-in rounded-2xl border border-neon/50 bg-void/90 px-4 py-3 text-sm font-semibold shadow-glow backdrop-blur">{text}</div>
    </div>
  )
}
