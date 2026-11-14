import { useEffect, useState } from 'react'
import { Category, Product, api } from '../api'
import { Empty, ProductCard, Skeleton } from '../ui'

export default function Shop({ onOpen, toast }: { onOpen: (id: number) => void; toast: (t: string) => void }) {
  const [cats, setCats] = useState<Category[]>([])
  const [cat, setCat] = useState<number | null>(null)
  const [q, setQ] = useState('')
  const [items, setItems] = useState<Product[] | null>(null)

  useEffect(() => { api<Category[]>('/categories').then(setCats).catch((e) => toast(e.message)) }, [toast])

  useEffect(() => {
    const t = setTimeout(() => {
      const qs = new URLSearchParams()
      if (cat) qs.set('category', String(cat))
      if (q.trim()) qs.set('q', q.trim())
      api<Product[]>('/products?' + qs).then(setItems).catch((e) => toast(e.message))
    }, q ? 250 : 0)
    return () => clearTimeout(t)
  }, [cat, q, toast])

  const fav = (p: Product) => {
    setItems((xs) => xs && xs.map((x) => (x.id === p.id ? { ...x, favorite: !x.favorite } : x)))
    api(`/favorites/${p.id}`, {}).catch((e) => toast(e.message))
  }

  return (
    <div className="space-y-4">
      <input className="field" placeholder="Search assets" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search assets" />
      {cats.length > 0 && (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4">
          <button className={`chip ${cat === null ? 'chip-on' : ''}`} onClick={() => setCat(null)}>All</button>
          {cats.map((c) => (
            <button key={c.id} className={`chip ${cat === c.id ? 'chip-on' : ''}`} onClick={() => setCat(c.id)}>{c.name}</button>
          ))}
        </div>
      )}
      {items === null ? <Skeleton /> : items.length === 0 ? (
        <Empty title="Nothing here yet" hint={q ? 'Try a different search.' : 'New assets are added regularly. Check back soon.'} />
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {items.map((p) => <ProductCard key={p.id} p={p} onOpen={() => onOpen(p.id)} onFav={() => fav(p)} />)}
        </div>
      )}
    </div>
  )
}
