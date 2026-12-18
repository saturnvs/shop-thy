/* THYAGO loading screen: frosted pixel logo that drops in letter by letter, a pixel snow swoosh, a progress bar
   that fills while the shop loads the user, and a "Tap to enter" button when the shop is ready.
   Same look as the source art, drawn on two small pixel canvases (cheaper on phones).
   Lite mode uses fewer snow specks. */

const FONT = "'Lilita One', Impact, sans-serif"
const K = 0.474 // one pixel of the art in cqw (the stage is sized with container query units)
const NAME = 'THYAGO'
const SUB = 'SHOP'
const PAD = 4
const FS = 35
const SUB_FS = 16
const SUB_PAD = 2
const SWOOSH = 'M34 42C-4 72 12 120 82 112C170 102 215 132 305 126C392 120 430 142 520 114C580 96 600 116 560 130'
const SWOOSH_W = 170
const SWOOSH_H = 49
const PROGRESS: [number, number][] = [[0, 0], [8, 30], [16, 45], [24, 56], [32, 64], [40, 70], [48, 77], [56, 80], [64, 82], [72, 84], [78, 100], [999, 100]]
const MESSAGES = ['Loading the shop...', 'Загружаем магазин...', 'Carregando a loja...']

const SPIN = '<svg class="wait-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden><path d="M12 3a9 9 0 1 0 9 9"/></svg>'
const ENTER = 'Tap to enter'
const GREETING = ['Hi, {name}!', 'Привет, {name}!', 'Olá, {name}!']

function rng(seed: number) {
  let s = seed
  return () => { s = (s * 9301 + 49297) % 233280; return s / 233280 }
}
function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  return c
}
function tint(src: HTMLCanvasElement, color: string) {
  const c = canvas(src.width, src.height), x = c.getContext('2d')!
  x.drawImage(src, 0, 0)
  x.globalCompositeOperation = 'source-in'
  x.fillStyle = color
  x.fillRect(0, 0, c.width, c.height)
  return c
}
function progressAt(t: number) {
  for (let i = 1; i < PROGRESS.length; i++) {
    const [t0, v0] = PROGRESS[i - 1], [t1, v1] = PROGRESS[i]
    if (t <= t1) return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0)
  }
  return 100
}
const clamp = (v: number) => Math.min(1, Math.max(0, v))

interface Letter { el: HTMLSpanElement; glow: HTMLCanvasElement; main: HTMLCanvasElement; t: number; i: number; amp: number }

/* A frosted pixel letter: hard alpha mask, dark outline, 3D extrusion, ice gradient face and a snow cap.
   Returns the letter plus a dim glow copy that fades out as the bright face fades in. */
function makeLetter(ch: string, idx: number, fs: number, t: number, pad: number, amp: number, parent: HTMLElement): Letter {
  const depth = fs > 20 ? 3 : 2
  const mc = canvas(10, 10).getContext('2d')!
  mc.font = `${fs}px ${FONT}`
  const w = Math.ceil(mc.measureText(ch).width) + pad * 2
  const h = fs + pad * 2 + depth + 1
  const base = pad + Math.round(fs * 0.82)

  // crisp pixel mask
  const m = canvas(w, h), x = m.getContext('2d', { willReadFrequently: true })!
  x.font = `${fs}px ${FONT}`
  x.fillStyle = '#000'
  x.fillText(ch, pad, base)
  const d = x.getImageData(0, 0, w, h), p = d.data
  for (let i = 3; i < p.length; i += 4) p[i] = p[i] > 110 ? 255 : 0
  x.putImageData(d, 0, 0)

  // outline + extrusion
  const out = canvas(w, h), c = out.getContext('2d')!
  const outline = tint(m, '#0a1634'), cols = ['#28508a', '#18325f', '#0e1f42']
  for (let dy = -1; dy <= depth + 1; dy++) for (let dx = -1; dx <= 1; dx++) c.drawImage(outline, dx, dy)
  for (let k = depth; k >= 1; k--) c.drawImage(tint(m, cols[k - 1]), 0, k)

  // ice gradient face + snow cap
  const f = canvas(w, h), fx = f.getContext('2d')!
  fx.drawImage(m, 0, 0)
  fx.globalCompositeOperation = 'source-in'
  const g = fx.createLinearGradient(0, base - fs * 0.72, 0, base)
  g.addColorStop(0, '#f6fcff'); g.addColorStop(0.3, '#cfe8fb'); g.addColorStop(0.62, '#a9d3f6'); g.addColorStop(1, '#6aa2dd')
  fx.fillStyle = g
  fx.fillRect(0, 0, w, h)
  fx.globalCompositeOperation = 'source-over'
  fx.fillStyle = '#fff'
  const r = rng(idx * 77 + 5 + fs)
  for (let xx = 0; xx < w; xx++) {
    for (let yy = 0; yy < h; yy++) {
      if (!p[(yy * w + xx) * 4 + 3]) continue
      const cap = fs > 20 ? 1 + (r() > 0.55 ? 1 : 0) + (r() > 0.9 ? 2 : 0) : 1 + (r() > 0.7 ? 1 : 0)
      for (let n = 0; n < cap; n++) if (p[((yy + n) * w + xx) * 4 + 3]) fx.fillRect(xx, yy + n, 1, 1)
      break
    }
  }
  c.drawImage(f, 0, 0)

  // dim glow copy of the outline
  const glow = canvas(w, h), gx = glow.getContext('2d', { willReadFrequently: true })!
  gx.drawImage(out, 0, 0)
  const gd = gx.getImageData(0, 0, w, h), q = gd.data
  for (let i = 0; i < q.length; i += 4) {
    const v = (q[i] * 0.3 + q[i + 1] * 0.5 + q[i + 2] * 0.2) * 0.55 + 20
    q[i] = q[i + 1] = q[i + 2] = v
  }
  gx.putImageData(gd, 0, 0)

  const el = document.createElement('span')
  el.className = 'l'
  el.style.margin = `0 ${-(pad - 1) * K}cqw`
  for (const cv of [glow, out]) {
    cv.style.width = `${w * K}cqw`
    cv.style.height = `${h * K}cqw`
    el.appendChild(cv)
  }
  parent.appendChild(el)
  return { el, glow, main: out, t, i: idx + (amp < 1 ? 7 : 0), amp }
}

export interface BootHandle {
  /** The shop data is loaded: fill the bar to 100% and then show the start button. */
  ready: () => void
  /** The visitor whose details are known (so the ready screen can greet them). */
  setGreeting: (text: string) => void
  destroy: () => void
}

/** Builds the loading screen inside `stage` and starts it. `onEnter` runs when the user taps the start button
 *  (inside Telegram the button is there at once and also opens the shop by itself after a short hold). */
export function playBoot(stage: HTMLElement, opts: { lite: boolean; onEnter: () => void }): BootHandle {
  const { lite, onEnter } = opts
  // saved language (the app has not loaded yet, so read it here)
  let lang: 'en' | 'ru' | 'pt' = 'en'
  try { const l = localStorage.getItem('thy.lang'); if (l === 'ru' || l === 'pt') lang = l } catch { /* private mode */ }
  const LANG = lang === 'ru' ? 1 : lang === 'pt' ? 2 : 0
  let name: string | null = null
  let tRef = 0
  let raf = 0
  let destroyed = false
  let built = false
  let running = false
  let finishing = false
  let finishAt = 0
  let entered = false
  const timers: number[] = []
  const later = (fn: () => void, ms: number) => { const id = window.setTimeout(fn, ms); timers.push(id); return id }
  let autoTimer = 0

  // ---- DOM ----
  const el = (cls: string) => { const d = document.createElement('div'); d.className = cls; return d }

  stage.appendChild(el('glow'))

  const bag = el('top')
  bag.innerHTML = '<div class="bag"><svg viewBox="0 0 24 24" fill="none" stroke="#cfe6ff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8h12l-1 12H7L6 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg></div>'
  stage.appendChild(bag)

  const logo = el('logo')
  logo.setAttribute('role', 'img')
  logo.setAttribute('aria-label', 'THYAGO SHOP')
  const word = el('word'), shop = el('shop')
  logo.append(word, shop)
  const swc = canvas(SWOOSH_W, SWOOSH_H)
  swc.id = 'swc'
  logo.appendChild(swc)
  const ns = 'http://www.w3.org/2000/svg'
  const meas = document.createElementNS(ns, 'svg')
  meas.id = 'meas'
  const mp = document.createElementNS(ns, 'path')
  mp.setAttribute('d', SWOOSH)
  meas.appendChild(mp)
  logo.appendChild(meas)
  stage.appendChild(logo)

  const bar = el('bar'); const fill = document.createElement('b'); fill.id = 'fill'; bar.appendChild(fill); stage.appendChild(bar)
  const pct = el('pct'); pct.textContent = '0%'; stage.appendChild(pct)
  const msg = el('msg'); msg.textContent = MESSAGES[LANG]; stage.appendChild(msg)

  for (const st of ['left:72%;top:36%;animation-delay:.1s', 'left:73%;top:35%;animation-delay:.5s', 'left:71.5%;top:35.5%;animation-delay:.8s']) {
    const i = document.createElement('i'); i.className = 'dr'; i.style.cssText = st; stage.appendChild(i)
  }
  for (const st of ['left:10.5%;top:20%', 'right:10.5%;top:20%', 'left:10.5%;top:81.5%', 'right:10.5%;top:81.5%']) {
    const s = document.createElement('span'); s.className = 'a'; s.style.cssText = st; s.textContent = '*'; stage.appendChild(s)
  }

  // drifting snow specks (the big ones are soft lights; lite mode keeps only the small ones)
  const speckCount = lite ? 22 : 48
  const rr = rng(7)
  for (let i = 0; i < speckCount; i++) {
    const big = i % 8 === 0, sz = big ? 2.2 + rr() * 2.4 : 0.4 + rr() * 1.1
    const s = document.createElement('span')
    s.className = 'p' + (big ? ' b' : '')
    s.style.cssText = `left:${rr() * 98}%;top:${rr() * 98}%;width:${sz}cqw;height:${sz}cqw;--d:${2.4 + rr() * 3.4}s;--s:-${(rr() * 4).toFixed(2)}s`
    stage.appendChild(s)
  }

  // the start button (shown when the shop is ready)
  const go = document.createElement('button')
  go.className = 'go'
  go.type = 'button'
  go.innerHTML = '<span>' + ENTER + '</span>'
  stage.appendChild(go)
  // the waiting pill (progress bar / "Loading the shop...") is up until the shop is ready
  const wait = el('wait')
  wait.innerHTML = SPIN + '<span class="wait-text">' + MESSAGES[LANG] + '</span>'
  stage.appendChild(wait)

  // ---- pixel swoosh ----
  const sx = swc.getContext('2d', { willReadFrequently: true })!
  const SC = SWOOSH_W / 760
  const path = new Path2D(SWOOSH)
  const len = mp.getTotalLength() || 760
  let lastRev = -1
  const drawSwoosh = (rev: number) => {
    if (Math.abs(rev - lastRev) < 0.003 && rev < 1) return
    lastRev = rev
    sx.setTransform(1, 0, 0, 1, 0, 0)
    sx.clearRect(0, 0, SWOOSH_W, SWOOSH_H)
    if (rev <= 0.002) return
    sx.setTransform(SC, 0, 0, SC, 0, 0)
    sx.lineCap = 'round'; sx.lineJoin = 'round'
    sx.setLineDash([rev * len, len * 3])
    sx.save(); sx.translate(0, 5); sx.strokeStyle = '#3f78b8'; sx.lineWidth = 17; sx.stroke(path); sx.restore()
    const g = sx.createLinearGradient(0, 20, 0, 140)
    g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#b6dbf8')
    sx.strokeStyle = g; sx.lineWidth = 11; sx.stroke(path)
    sx.setTransform(1, 0, 0, 1, 0, 0)
    const d = sx.getImageData(0, 0, SWOOSH_W, SWOOSH_H), p = d.data
    for (let k = 3; k < p.length; k += 4) p[k] = p[k] > 90 ? 255 : 0
    sx.putImageData(d, 0, 0)
  }

  // ---- letters ----
  const L: Letter[] = []
  function build() {
    if (built || destroyed) return
    built = true
    NAME.split('').forEach((ch, i) => L.push(makeLetter(ch, i, FS, 3 + i * 4.6, PAD, 1, word)))
    SUB.split('').forEach((ch, i) => L.push(makeLetter(ch, i, SUB_FS, 35 + i * 4.4, SUB_PAD, 0.7, shop)))
    if (!running) { running = true; tRef = performance.now(); raf = requestAnimationFrame(frame) }
  }

  let lastPct = ''
  let lastW = ''
  let lastSwoosh = -1
  const setFill = (v: number) => {
    const w = v.toFixed(1) + '%'
    if (w !== lastW) { lastW = w; fill.style.width = w }
    const txt = Math.round(v) + '%'
    if (txt !== lastPct) { lastPct = txt; pct.textContent = txt }
  }
  function frame(now: number) {
    if (destroyed || entered) return
    const sec = now / 1000
    swc.style.transform = `translate3d(${(Math.sin(sec * 3.1) * 0.35).toFixed(2)}cqw,${(Math.sin(sec * 4.6 + 1) * 0.4).toFixed(2)}cqw,0)`

    if (finishing) {
      // the shop has loaded: slide the bar to 100%, then show the button
      const k = clamp((now - finishAt) / 420)
      setFill(100 * (1 - Math.pow(1 - k, 3)))
      if (lastSwoosh < 1) drawSwoosh(1)
      if (k < 1) { raf = requestAnimationFrame(frame); return }
      showGo()
      return
    }

    let t = (now - tRef) / 33.333
    if (t > 150) { tRef = now; t = 0 }
    setFill(progressAt(t))
    const rev = clamp((t - 2) / 26)
    if (Math.abs(rev - lastSwoosh) >= 0.003 || rev >= 1) { lastSwoosh = rev; drawSwoosh(rev) }

    for (const o of L) {
      const q = clamp((t - o.t) / 10), e = 1 - Math.pow(1 - q, 3)
      let sm = clamp((q - 0.55) / 0.45); sm = sm * sm * (3 - 2 * sm)
      const wy = Math.sin(sec * 5.2 + o.i * 0.9) * 0.5 * o.amp * q
      const wr = Math.sin(sec * 3.9 + o.i * 1.1) * 1.9 * o.amp * q
      const op = String(clamp(q * 4))
      if (o.el.style.opacity !== op) o.el.style.opacity = op
      o.el.style.transform = `translate3d(0,${((1 - e) * -15 + wy).toFixed(2)}cqw,0) rotate(${wr.toFixed(2)}deg)`
      o.glow.style.opacity = String((1 - sm).toFixed(2))
      o.main.style.opacity = String(sm.toFixed(2))
    }
    raf = requestAnimationFrame(frame)
  }

  function showGo() {
    if (entered) return
    stage.classList.add('is-ready')
    go.classList.add('go-on')
    go.disabled = false
    markReady()
    // the start button waits for a tap (or the Enter key). If nobody taps, a failsafe opens the shop after 90 s.
    if (!autoTimer) autoTimer = later(() => enter(), 90000)
  }
  const markReady = () => {
    if (name) { msg.textContent = GREETING[LANG].replace('{name}', name); msg.classList.add('msg-hello') }
    wait.classList.add('wait-off')
  }

  function enter() {
    if (entered || destroyed) return
    entered = true
    cancelAnimationFrame(raf)
    stage.classList.add('is-out')
    document.removeEventListener('keydown', onKey)
    later(() => { opts.onEnter() }, 430)
  }
  const onKey = (e: KeyboardEvent) => {
    if ((e.key === 'Enter' || e.key === ' ') && stage.classList.contains('is-ready')) { e.preventDefault(); enter() }
  }

  go.addEventListener('click', enter)
  document.addEventListener('keydown', onKey)

  let fontDone = false
  const buildNow = () => { if (!fontDone) { fontDone = true; build() } }
  // The pixel font comes from Google Fonts. Wait for it, but not more than 2.5 s.
  if (document.fonts && document.fonts.load) {
    Promise.race([document.fonts.load(`35px 'Lilita One'`, NAME).catch(() => undefined), new Promise((r) => setTimeout(r, 2500))]).then(buildNow)
  }
  later(buildNow, 2700)

  // failsafes: never leave the visitor on the loading screen
  later(() => { if (!finishing) startFinish() }, 7000)
  later(() => { if (!entered && !stage.classList.contains('is-ready')) { finishNow(); showGo() } }, 9000)

  function finishNow() {
    // make sure letters and swoosh are drawn at their end state before the bar slides to 100%
    for (const o of L) {
      o.el.style.opacity = '1'
      o.el.style.transform = 'none'
      o.glow.style.opacity = '0'
      o.main.style.opacity = '1'
    }
    lastSwoosh = -1
  }

  function startFinish() {
    if (finishing || entered || destroyed) return
    finishing = true
    finishAt = performance.now()
    finishNow()
    if (!running) { running = true; raf = requestAnimationFrame(frame) }
  }

  return {
    ready: () => { startFinish() },
    setGreeting: (first: string) => {
      name = first.trim().split(/\s+/)[0] || null
      if (name && stage.classList.contains('is-ready')) {
        msg.textContent = GREETING[LANG].replace('{name}', name)
        msg.classList.add('msg-hello')
      }
    },
    destroy: () => {
      destroyed = true
      cancelAnimationFrame(raf)
      timers.forEach((id) => window.clearTimeout(id))
      document.removeEventListener('keydown', onKey)
    },
  }
}
