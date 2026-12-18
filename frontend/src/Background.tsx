import { CSSProperties, useMemo } from 'react'
import { BRAND } from './brand'
import './background.css'
import { usePrefs } from './prefs'
import { defaultTheme } from './themes'

/* Looping animated background: drifting color blobs, a moving grid, rising particles and film grain.
   Everything is pure CSS (cheap on phones) and follows the active theme. Set BRAND.backgroundVideo to use your own loop. */
export default function Background() {
  const dots = useMemo(() => Array.from({ length: 16 }, () => ({
    left: Math.random() * 100, size: 2 + Math.random() * 4, dur: 9 + Math.random() * 10,
    delay: -Math.random() * 14, dx: (Math.random() - 0.5) * 70,
  })), [])
  const stars = useMemo(() => Array.from({ length: 34 }, () => ({
    left: Math.random() * 100, top: Math.random() * 100, size: 1 + Math.random() * 2.4,
    dur: 2.5 + Math.random() * 4, delay: -Math.random() * 6,
  })), [])
  const { theme } = usePrefs()
  const flakes = useMemo(() => Array.from({ length: 42 }, () => ({
    left: Math.random() * 100, size: 2 + Math.random() * 5, dur: 7 + Math.random() * 9,
    delay: -Math.random() * 14, dx: (Math.random() - 0.5) * 90,
  })), [])
  return (
    <div aria-hidden className={`bg-root ${BRAND.backgroundImage ? 'has-image' : ''}`}>
      {BRAND.backgroundImage && <div className="bg-image" style={{ backgroundImage: `url(${BRAND.backgroundImage})`, opacity: BRAND.backgroundImageOpacity }} />}
      {BRAND.backgroundVideo && (
        <video className="bg-video" src={BRAND.backgroundVideo} autoPlay loop muted playsInline style={{ opacity: BRAND.backgroundVideoOpacity }} />
      )}
      <div className="bg-blob b1" /><div className="bg-blob b2" /><div className="bg-blob b3" />
      <div className="bg-grid" />
      {dots.map((d, i) => (
        <span key={i} className="bg-dot"
          style={{ left: `${d.left}%`, width: d.size, height: d.size, animationDuration: `${d.dur}s`, animationDelay: `${d.delay}s`, '--dx': `${d.dx}px` } as CSSProperties} />
      ))}
      {stars.map((d, i) => (
        <span key={`s${i}`} className="bg-star" style={{ left: `${d.left}%`, top: `${d.top}%`, width: d.size, height: d.size, animationDuration: `${d.dur}s`, animationDelay: `${d.delay}s` }} />
      ))}
      {(theme === 'noel' || defaultTheme() === 'noel') && (
        <>
          {flakes.map((f, i) => (
            <span key={`f${i}`} className="flake" style={{ left: `${f.left}%`, width: f.size, height: f.size, animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s`, '--dx': `${f.dx}px` } as CSSProperties} />
          ))}
          <div className="lights">{Array.from({ length: 16 }).map((_, i) => <i key={i} style={{ animationDelay: `${(i % 4) * -0.45}s` }} />)}</div>
        </>
      )}
      <div className="bg-grain" />
      <div className="bg-vignette" />
    </div>
  )
}
