import { CSSProperties, useMemo } from 'react'
import { BRAND } from './brand'
import './background.css'
import { usePrefs } from './prefs'
import { defaultTheme } from './themes'

/* Looping animated background: drifting color blobs, a moving grid, rising particles and film grain.
   Everything is pure CSS (cheap on phones) and follows the active theme. Set BRAND.backgroundVideo to use your own loop. */
export default function Background() {
  const lite = usePrefs().lite
  const dots = useMemo(() => Array.from({ length: lite ? 0 : 16 }, () => ({
    left: Math.random() * 100, size: 2 + Math.random() * 4, dur: 9 + Math.random() * 10,
    delay: -Math.random() * 14, dx: (Math.random() - 0.5) * 70,
  })), [lite])
  const stars = useMemo(() => Array.from({ length: lite ? 8 : 34 }, () => ({
    left: Math.random() * 100, top: Math.random() * 100, size: 1 + Math.random() * 2.4,
    dur: 2.5 + Math.random() * 4, delay: -Math.random() * 6,
  })), [lite])
  const { theme } = usePrefs()
  const xmas = theme === 'noel' || defaultTheme() === 'noel'
  const flakes = useMemo(() => Array.from({ length: lite ? 24 : 70 }, (_, i) => ({
    left: Math.random() * 100, size: i % 3 === 0 ? 7 + Math.random() * 5 : 2 + Math.random() * 5, dur: i % 2 ? 7 + Math.random() * 8 : 14 + Math.random() * 10,
    delay: -Math.random() * 20, dx: (Math.random() - 0.5) * 110,
    cls: i % 3 === 0 ? 'big' : i % 5 === 0 ? 'mini' : '', slow: i % 2 === 1,
  })), [lite])
  const goldStars = useMemo(() => Array.from({ length: lite ? 0 : 14 }, () => ({
    left: Math.random() * 100, top: Math.random() * 85, size: 2 + Math.random() * 2.5,
    dur: 1.8 + Math.random() * 2.5, delay: -Math.random() * 5,
  })), [lite])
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
      {xmas && (
        <>
          {flakes.map((f, i) => (
            <span key={`f${i}`} className={`flake ${lite ? '' : f.cls} ${f.slow ? 'slow' : ''}`} style={{ left: `${f.left}%`, width: f.size, height: f.size, animationDuration: `${lite ? 8 + (i % 5) : f.dur}s`, animationDelay: `${f.delay}s`, '--dx': `${lite ? 0 : f.dx}px` } as CSSProperties} />
          ))}
          {goldStars.map((s2, i) => (
            <span key={`g${i}`} className="xmas-star" style={{ left: `${s2.left}%`, top: `${s2.top}%`, width: s2.size, height: s2.size, animationDuration: `${s2.dur}s`, animationDelay: `${s2.delay}s` }} />
          ))}
          <div className="lights">{Array.from({ length: lite ? 12 : 22 }).map((_, i) => <i key={i} style={{ animationDelay: `${(i % 4) * -0.45}s` }} />)}</div>
        </>
      )}
      <div className="bg-grain" />
      <div className="bg-vignette" />
    </div>
  )
}
