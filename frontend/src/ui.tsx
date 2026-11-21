import { ReactNode } from 'react'
import { Product, haptic } from './api'
import { usePrefs } from './prefs'

export function PriceTag({ price, original, big }: { price: number; original?: number | null; big?: boolean }) {
  if (price < 1) return null
  return (
    <div className="flex items-baseline gap-2">
      <span className={`price ${big ? 'text-3xl' : 'text-lg'}`}>⭐ {price}</span>
      {original ? <span className="font-display text-sm text-ash line-through">⭐ {original}</span> : null}
    </div>
  )
}

export function Badges({ p }: { p: Pick<Product, 'is_new' | 'on_sale' | 'discount_percent' | 'availability' | 'stock_left'> }) {
  const { t } = usePrefs()
  return (
    <div className="flex flex-wrap gap-1.5">
      {p.availability === 'sold_out' && <span className="rounded-full bg-void/80 px-2.5 py-0.5 font-display text-xs font-bold text-bone">{t('badge_sold_out')}</span>}
      {p.availability === 'ended' && <span className="rounded-full bg-void/80 px-2.5 py-0.5 font-display text-xs font-bold text-bone">{t('badge_ended')}</span>}
      {p.availability === 'ok' && p.stock_left !== null && p.stock_left <= 5 && <span className="rounded-full border border-neon bg-void/70 px-2.5 py-0.5 font-display text-xs font-bold text-neon">{t('badge_left', { n: p.stock_left })}</span>}
      {p.is_new && <span className="rounded-full bg-neon px-2.5 py-0.5 font-display text-xs font-bold text-onaccent shadow-glow-sm">{t('badge_new')}</span>}
      {p.on_sale && <span className="rounded-full border border-neon bg-void/70 px-2.5 py-0.5 font-display text-xs font-bold text-neon shadow-glow-sm">{t('badge_sale')} -{p.discount_percent}%</span>}
    </div>
  )
}

export function Media({ p, className = '' }: { p: Product; className?: string }) {
  if (p.media_url && p.media_type === 'video')
    return <video className={`object-cover ${className}`} src={p.media_url} muted loop playsInline autoPlay />
  if (p.media_url) return <img className={`object-cover ${className}`} src={p.media_url} alt={p.title} loading="lazy" />
  return (
    <div className={`grid place-items-center bg-gradient-to-br from-blood to-void font-display text-5xl font-bold text-neon/70 ${className}`}>
      {p.title.slice(0, 1).toUpperCase()}
    </div>
  )
}

export function ProductCard({ p, onOpen, onFav }: { p: Product; onOpen: () => void; onFav: () => void }) {
  const { t } = usePrefs()
  return (
    <div className="card overflow-hidden text-left" role="button" tabIndex={0} onClick={onOpen}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()}>
      <div className="relative">
        <Media p={p} className="aspect-[4/3] w-full" />
        <div className="absolute left-2 right-12 top-2"><Badges p={p} /></div>
        <button aria-label={p.favorite ? t('fav_remove') : t('fav_add')}
          className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full bg-void/60 text-lg backdrop-blur"
          onClick={(e) => { e.stopPropagation(); haptic(); onFav() }}>
          <span className={p.favorite ? 'text-neon neon-text' : 'text-ash'}>{p.favorite ? '♥' : '♡'}</span>
        </button>
        {p.owned && <span className="absolute bottom-2 left-2 rounded-full bg-void/70 px-2.5 py-0.5 text-xs font-bold text-bone">{t('owned')}</span>}
      </div>
      <div className="space-y-1 p-3">
        <div className="line-clamp-2 min-h-[2.5rem] text-sm font-bold leading-snug">{p.title}</div>
        <PriceTag price={p.price} original={p.original_price} />
      </div>
    </div>
  )
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="card mx-auto mt-6 max-w-xs p-6 text-center">
      <div className="font-display text-lg font-bold">{title}</div>
      {hint && <p className="mt-1 text-sm text-ash">{hint}</p>}
    </div>
  )
}

export function Skeleton({ n = 4 }: { n?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {Array.from({ length: n }).map((_, i) => <div key={i} className="card h-52 animate-pulse" />)}
    </div>
  )
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { t } = usePrefs()
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label={title}
        className="view card mx-auto max-h-[88vh] w-full max-w-md overflow-y-auto rounded-b-none p-5 pb-[max(2rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="font-display text-lg font-bold">{title}</h3>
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
      <div className="view rounded-2xl border border-neon/50 bg-void/90 px-4 py-3 text-sm font-semibold shadow-glow">{text}</div>
    </div>
  )
}
