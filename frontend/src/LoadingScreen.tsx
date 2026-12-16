import { useEffect, useRef } from 'react'

/**
 * THYAGO icy pixel-art loading screen (adapted from the standalone HTML mockup).
 * Fully self-contained: styles and animation live inside this component.
 * Rendered by <App /> while the shop data loads; unmount to remove it.
 */
export default function LoadingScreen({ hiding = false }: { hiding?: boolean } {
  const host = useRef>HTMLDivElement>(null)

  useEffect(() => {
    const root = host.current
    if (!root) return

    root.innerHTML = `
<div class="tgl-stage" id="tgl-st">
  <div class="tgl-glow"></div>
  <div class="tgl-logo" aria-label="THYAGO">
    <div class="tgl-word" id="tgl-word"></div>
    <div class="tgl-shop" id="tgl-shop"></div>
    <canvas id="tgl-swc" width="170" height="49"></canvas>
    <svg id="tgl-meas"><path id="tgl-mp" d="M34 42C-4 72 12 120 82 112C170 102 215 132 305 126C392 120 430 142 520 114C580 96 600 116 560 130"/></svg>
  </div>
  <div class="tgl-bar"><b id="tgl-fill"></b></div>
  <div class="tgl-pct" id="tgl-pct">0%</div>
  <div class="tgl-msg">Loading the shop...</div>
  <i class="tgl-dr" style="left:72%;top:36%;animation-delay:.1s"></i><i class="tgl-dr" style="left:73%;top:35%;animation-delay:.5s"></i><i class="tgl-dr" style="left:71.5%;top:35.5%;animation-delay:.8s"></i>
  <span class="tgl-a" style="left:10.5%;top:20%">*</span><span class="tgl-a" style="right:10.5%;top:20%">*</span>
  <span class="tgl-a" style="left:10.5%;top:81.5%">*</span><span class="tgl-a" style="right:10.5%;top:81.5%">*</span>
</div>`

    const st = root.querySelector('#tgl-st') as HTMLElement
    const word = root.querySelector('#tgl-word') as HTMLElement
    const shop = root.querySelector('#tgl-shop') as HTMLElement
    const swc = root.querySelector('#tgl-swc') as HTMLCanvasElement
    const fill = root.querySelector('#tgl-fill') as HTMLElement
    const pct = root.querySelector('#tgl-pct') as HTMLElement
    const sx = swc.getContext('2d')!

    const NAME = 'THYAGO'
    const K = 0.474
    const FS = 35
    const PAD = 4
    const FONT = "'Lilita One',Impact,sans-serif"

    const mk = (w: number, h: number) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      return c
    }
    const tint = (m: HTMLCanvasElement, col: string) => {
      const c = mk(m.width, m.height)
      const x = c.getContext('2d')!
      x.drawImage(m, 0, 0)
      x.globalCompositeOperation = 'source-in'
      x.fillStyle = col
      x.fillRect(0, 0, c.width, c.height)
      return c
    }

    type Letter = { el: HTMLElement; gh: HTMLCanvasElement; o: HTMLCanvasElement; t: number; i: number; a: number }
    const L: Letter[] = []

    function letter(ch: string, idx: number, fs: number, t: number, host2: HTMLElement, pad: number, amp: number) {
      const depth = fs > 20 ? 3 : 2
      const mc = mk(10, 10).getContext('2d')!
      mc.font = fs + 'px ' + FONT
      const w = Math.ceil(mc.measureText(ch).width) + pad * 2
      const h = fs + pad * 2 + depth + 1
      const base = pad + Math.round(fs * 0.82)
      const m = mk(w, h)
      const x = m.getContext('2d')!
      x.font = fs + 'px ' + FONT
      x.fillStyle = '#000'
      x.fillText(ch, pad, base)
      const d = x.getImageData(0, 0, w, h)
      const p = d.data
      for (let i = 3; i < p.length; i += 4) p[i] = p[i] > 110 ? 255 : 0
      x.putImageData(d, 0, 0)
      const o = mk(w, h)
      const c = o.getContext('2d')!
      const ol = tint(m, '#0a1634')
      const cols = ['#28508a', '#18325f', '#0e1f42']
      for (let dy = -1; dy <= depth + 1; dy++) for (let dx = -1; dx <= 1; dx++) c.drawImage(ol, dx, dy)
      for (let k = depth; k >= 1; k--) c.drawImage(tint(m, cols[k - 1]), 0, k)
      const f = mk(w, h)
      const fx = f.getContext('2d')!
      fx.drawImage(m, 0, 0)
      fx.globalCompositeOperation = 'source-in'
      const g = fx.createLinearGradient(0, base - fs * 0.72, 0, base)!
      g.addColorStop(0, '#f6fcff')
      g.addColorStop(0.3, '#cfe8fb')
      g.addColorStop(0.62, '#a9d3f6')
      g.addColorStop(1, '#6aa2dd')
      fx.fillStyle = g
      fx.fillRect(0, 0, w, h)
      fx.globalCompositeOperation = 'source-over'
      fx.fillStyle = '#fff'
      let seed = idx * 77 + 5 + fs
      const r = () => ((seed = (seed * 9301 + 49297) % 233280), seed / 233280)
      let xx: number, yy: number
      for (xx = 0; xx < w; xx++) {
        for (yy = 0; yy < h; yy++)
          if (p[(yy * w + xx) * 4 + 3]) {
            const cap = fs > 20 ? 1 + (r() > 0.55 ? 1 : 0) + (r() > 0.9 ? 2 : 0) : 1 + (r() > 0.7 ? 1 : 0)
            for (let n = 0; n < cap; n++) if (p[((yy + n) * w + xx) * 4 + 3]) fx.fillRect(xx, yy + n, 1, 1)
            break
          }
      }
      c.drawImage(f, 0, 0)
      const gh = mk(w, h)
      const gx = gh.getContext('2d')!
      gx.drawImage(o, 0, 0)
      const gd = gx.getImageData(0, 0, w, h)
      const q = gd.data
      for (let i = 0; i < q.length; i += 4) {
        const v = (q[i] * 0.3 + q[i + 1] * 0.5 + q[i + 2] * 0.2) * 0.55 + 20
        q[i] = q[i + 1] = q[i + 2] = v
      }
      gx.putImageData(gd, 0, 0)
      const el = document.createElement('span')
      el.className = 'tgl-l'
      el.style.margin = '0 ' + -(pad - 1) * K + 'cqw'
      ;[gh, o].forEach((cv) => {
        cv.style.width = w * K + 'cqw'
        cv.style.height = h * K + 'cqw'
        el.appendChild(cv)
      })
      host2.appendChild(el)
      return { el, gh, o, t, i: idx + (amp < 1 ? 7 : 0), a: amp }
    }

    // snow specks
    let sSeed = 7
    const rr = () => ((sSeed = (sSeed * 9301 + 49297) % 233280), sSeed / 233280)
    for (let i = 0; i < 56; i++) {
      const s = document.createElement('span')
      const big = i % 9 === 0
      const sz = big ? 1.1 + rr() * 0.9 : 0.35 + rr() * 0.6
      s.className = 'tgl-p' + (big ? ' b' : '')
      s.style.cssText = 'left:' + rr() * 98 + '%;top:' + rr() * 98 + '%;width:' + sz + 'cqw;height:' + sz + 'cqw;--d:' + (1.6 + rr() * 2.6) + 's;--s:-' + rr() * 3 + 's'
      st.appendChild(s)
    }

    // pixel swoosh
    const SC = 170 / 760
    const D = 'M34 42C-4 72 12 120 82 112C170 102 215 132 305 126C392 120 430 142 520 114C580 96 600 116 560 130'
    const P = new Path2D(D)
    const len = (root.querySelector('#tgl-mp') as SVGPathElement).getTotalLength() || 760
    let lastRev = -1
    function swoosh(rev: number) {
      if (Math.abs(rev - lastRev) < 0.003 && rev < 1) return
      lastRev = rev
      sx.setTransform(1, 0, 0, 1, 0, 0)
      sx.clearRect(0, 0, 170, 49)
      if (rev <= 0.002) return
      sx.setTransform(SC, 0, 0, SC, 0, 0)
      sx.lineCap = 'round'
      sx.lineJoin = 'round'
      sx.setLineDash([rev * len, len * 3])
      sx.save()
      sx.translate(0, 5)
      sx.strokeStyle = '#3f78b8'
      sx.lineWidth = 17
      sx.stroke(P)
      sx.restore()
      const g = sx.createLinearGradient(0, 20, 0, 140)!
      g.addColorStop(0, '#ffffff')
      g.addColorStop(1, '#b6dbf8')
      sx.strokeStyle = g
      sx.lineWidth = 11
      sx.stroke(P)
      sx.setTransform(1, 0, 0, 1, 0, 0)
      const d = sx.getImageData(0, 0, 170, 49)
      const p = d.data
      for (let k = 3; k < p.length; k += 4) p[k] = p[k] > 90 ? 255 : 0
      sx.putImageData(d, 0, 0)
    }

    const KF: [number, number][] = [
      [0, 0],
      [8, 30],
      [16, 45],
      [24, 56],
      [32, 64],
      [40, 70],
      [48, 77],
      [56, 80],
      [64, 82],
      [72, 84],
      [78, 100],
      [999, 100],
    ]
    const prog = (t: number) => {
      for (let i = 1; i < KF.length; i++) {
        if (t <= KF[i][0]) {
          const a = KF[i - 1]
          const b = KF[i]
          return a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0])
        }
      }
      return 100
    }
    const cl = (v: number) => Math.min(1, Math.max(0, v))

    NAME.split('').forEach((c, i) => L.push(letter(c, i, FS, 3 + i * 4.6, word, PAD, 1)))
    'SHOP'.split('').forEach((c, i) => L.push(letter(c, i, 16, 35 + i * 4.4, shop, 2, 0.7)))

    let t0 = performance.now()
    let raf = 0
    const frame = (now: number) => {
      let t = (now - t0) / 33.333
      if (t > 150) {
        t0 = now
        t = 0
      }
      const v = prog(t)
      fill.style.width = v + '%'
      pct.textContent = Math.round(v) + '%'
      swoosh(cl((t - 2) / 26))
      const sec = now / 1000
      L.forEach((o) => {
        const q = cl((t - o.t) / 10)
        const e = 1 - Math.pow(1 - q, 3)
        let sm = cl((q - 0.55) / 0.45)
        sm = sm * sm * (3 - 2 * sm)
        const wy = Math.sin(sec * 5.2 + o.i * 0.9) * 0.5 * o.a * q
        const wr = Math.sin(sec * 3.9 + o.i * 1.1) * 1.9 * o.a * q
        o.el.style.opacity = String(cl(q * 4))
        o.el.style.transform = 'translate3d(0,' + (1 - e) * -15 + wy + 'cqw,0) rotate(' + wr + 'deg)'
        o.gh.style.opacity = String(1 - sm)
        o.o.style.opacity = String(sm)
      })
      swc.style.transform = 'translate3d(' + Math.sin(sec * 3.1) * 0.35 + 'cqw,' + Math.sin(sec * 4.6 + 1) * 0.4 + 'cqw,0)'
      raf = requestAnimationFrame(frame)
    }

    const onReplay = () => {
      t0 = performance.now()
    }
    st.addEventListener('click', onReplay)
    raf = requestAnimationFrame(frame)

    return () => {
      cancelAnimationFrame(raf)
      st.removeEventListener('click', onReplay)
      root.innerHTML = ''
    }
  }, [])

  return (
    <>
      <style>{css}</style>
      <div ref={host} className={`tgl-host${hiding ? ' tgl-hiding' : ''}`} aria-label="Loading" role="status" />
    </>
  )
}

const css = `
.tgl-host{position:fixed;inset:0;z-index:60;background:#000;opacity:1;transition:opacity .55s ease;cursor:default;-webkit-tap-highlight-color:transparent}
.tgl-host.tgl-hiding{opacity:0;pointer-events:none}
.tgl-host *{box-sizing:border-box;margin:0}
.tgl-stage{position:relative;height:100%;width:min(100vw,calc(100dvh*.654));margin:0 auto;container-type:inline-size;overflow:hidden;
background:radial-gradient(120% 55% at 50% 22%,#27426f 0%,#1c3156 28%,#0d182e 62%,#070d1b 100%)}
.tgl-glow{position:absolute;left:8%;right:8%;top:17%;height:20%;background:radial-gradient(closest-side,rgba(110,170,240,.38),transparent);filter:blur(10px)}
.tgl-logo{position:absolute;left:50%;top:19.3%;width:76cqw;transform:translateX(-50%);filter:drop-shadow(0 0 1.3cqw rgba(125,195,255,.55))}
.tgl-word{display:flex;justify-content:center;position:relative}
.tgl-shop{display:flex;justify-content:center;position:relative;margin-top:-6.6cqw;margin-left:2cqw}
.tgl-l{display:grid;opacity:0;will-change:transform,opacity}
.tgl-l canvas,#tgl-swc{image-rendering:pixelated;display:block}
.tgl-l canvas{grid-area:1/1}
#tgl-swc{position:absolute;left:-3%;top:0;width:106%;height:auto;pointer-events:none}
#tgl-meas{position:absolute;width:0;height:0;visibility:hidden}
.tgl-bar{position:absolute;left:50%;top:39.4%;width:47cqw;height:1.1cqw;min-height:5px;transform:translateX(-50%);background:rgba(255,255,255,.12);border-radius:9px}
.tgl-bar b{display:block;height:100%;width:0;border-radius:9px;background:#a9d6f7;box-shadow:0 0 10px rgba(150,205,250,.55)}
.tgl-pct{position:absolute;left:0;right:0;top:41.5%;text-align:center;font:3qw "Press Starr 2P",monospace;color:#d5e8fa}
.tgl-msg{position:absolute;left:0;right:0;top:47.2%;text-align:center;font-size:3.5cqw;font-family:Roboto,Arial,sans-serif;color:#d2dae8;opacity:.9}
.tgl-p{position:absolute;display:block;background:#bcd7f5;opacity:.5;animation:tgl-tw var(--d) ease-in-out var(--s) infinite alternate}
.tgl-p.b{background:#fff;opacity:.9;box-shadow:0 0 6px #cfe6ff}
@keyframes tgl-tw{from{opacity:.1;transform:translateY(0)}to{opacity:.8;transform:translateY(1.4cqw)}}
.tgl-a{position:absolute;font-size:5cqw;color:#9fb4d4;opacity:.35;line-height:1}
.tgl-dr{position:absolute;width:.7cqw;height:.7cqw;background:#e8f4ff;opacity:0;animation:tgl-dr 1.1s linear infinite}
@keyframes tgl-dr{0%{opacity:.95;transform:translateY(0)}100%{opacity:0;transform:translateY(9cqw)}}
@media (prefers-reduced-motion:reduce){.tgl-host{display:none}}
`
