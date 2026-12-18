import { useEffect, useState } from 'react'
import { Category, Product, api } from '../api'
import { Empty, Marquee, ProductCard, Skeleton } from '../ui'
import { usePrefs } from '../prefs'
import { defaultTheme } from '../themes'
import { StarsBanner } from '../Stars'
import StarsGuide from '../Stars'

export default function Shop({ onOpen, toast }: { onOpen: (id: number) => void; toast: (t: string) => void }) {
  const { t } = usePrefs()
  const xmas = defaultTheme() === 'noel'
  const [cats, setCats] = useState<Category[]>([])
  const [cat, setCat] = useState<number | null>(null)
  const [q, setQ] = useState('')
  const [items, setItems] = useState<Product[] | null>(null)
  const [stars, setStars] = useState(false)

  useEffect(() => { api<Category[]>('/categories').then(setCats).catch((e) => toast(e.message)) }, [toast])

  useEffect(() => {
    const timer = setTimeout(() => {
      const qs = new URLSearchParams()
      if (cat) qs.set('category', String(cat))
      if (q.trim()) qs.set('q', q.trim())
      api<Product[]>('/products?' + qs).then(setItems).catch((e) => toast(e.message))
    }, q ? 250 : 0)
    return () => clearTimeout(timer)
  }, [cat, q, toast])

  const fav = (p: Product) => {
    setItems((xs) => xs && xs.map((x) => (x.id === p.id ? { ...x, favorite: !x.favorite } : x)))
    api(`/favorites/${p.id}`, {}).catch((e) => toast(e.message))
  }

  return (
    <div className="space-y-5">
      <section className="hero">
        {xmas && <p className="xmas-ribbon mb-2"><span>🎄 Merry Christmas · С Рождеством · Feliz Navidad 🎅</span></p>}
        <p className="hero-tag gradient-flow">{t('hero_tag')}</p>
        <span className="hero-count">{items === null ? '–' : t('items_count', { n: items.length })}</span>
      </section>

      <StarsBanner onOpen={() => setStars(true)} />

      <Marquee items={cats.map((c) => c.name)} />

      <input className="field" placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('search')} />
      {cats.length > 0 && (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          <button className={`chip ${cat === null ? 'chip-on' : ''}`} onClick={() => setCat(null)}>{t('all')}</button>
          {cats.map((c) => (
            <button key={c.id} className={`chip ${cat === c.id ? 'chip-on' : ''}`} onClick={() => setCat(c.id)}>{c.name}</button>
          ))}
        </div>
      )}
      {items === null ? <Skeleton /> : items.length === 0 ? (
        <Empty title={t('empty_title')} hint={q ? t('empty_search') : t('empty_default')} />
      ) : (
        <div key={`${cat}-${q}`} className="grid grid-cols-2 gap-3">
          {items.map((p, i) => <ProductCard key={p.id} p={p} index={i} onOpen={() => onOpen(p.id)} onFav={() => fav(p)} />)}
        </div>
      )}
      <StarsGuide open={stars} onClose={() => setStars(false)} />
    </div>
  )
}
