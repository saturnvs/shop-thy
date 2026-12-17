/* Sound: tap/UI effects and a music player, synthesized with the Web Audio API (no audio files needed).
   Your own songs: put them in public/audio and list them in src/brand.ts.
   Browsers only allow sound after the first tap, and an iPhone on silent mode mutes web audio. */
import { useSyncExternalStore } from 'react'
import { BRAND } from './brand'

export interface SoundState { sfx: boolean; music: boolean; volume: number; track: string }
export interface TrackInfo { id: string; name: string; src?: string }

const KEY = 'thy.sound'
const DEFAULTS: SoundState = { sfx: true, music: false, volume: 0.6, track: 'drift' }
export const TRACKS: TrackInfo[] = [
  { id: 'drift', name: 'Neon Drift' }, { id: 'run', name: 'Night Run' }, { id: 'void', name: 'Void' },
  ...BRAND.tracks,
]

function load(): SoundState {
  try {
    const v = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) || 'null') ?? {}) } as SoundState
    if (!TRACKS.some((t) => t.id === v.track)) v.track = TRACKS[0].id
    return v
  } catch { return { ...DEFAULTS } }
}
let state: SoundState = load()
const listeners = new Set<() => void>()
export const getSound = () => state
export const subscribeSound = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb) } }
export const useSound = () => useSyncExternalStore(subscribeSound, getSound)
export function setSound(p: Partial<SoundState>) {
  state = { ...state, ...p }
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* private mode */ }
  listeners.forEach((f) => f())
  applyMusic()
}

// ---------- audio graph ----------
let ctx: AudioContext | null = null
let master: GainNode | null = null
let sfxBus: GainNode | null = null
let musicBus: GainNode | null = null

function ensure(): AudioContext | null {
  if (ctx) return ctx
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  ctx = new AC()
  master = ctx.createGain(); master.gain.value = state.volume; master.connect(ctx.destination)
  sfxBus = ctx.createGain(); sfxBus.gain.value = 0.9; sfxBus.connect(master)
  musicBus = ctx.createGain(); musicBus.gain.value = 0.55; musicBus.connect(master)
  return ctx
}

function tone(f: number, t0: number, dur: number, type: OscillatorType, vol: number, dest: AudioNode, fEnd?: number) {
  const c = ctx!
  const o = c.createOscillator(); const g = c.createGain()
  o.type = type; o.frequency.setValueAtTime(f, t0)
  if (fEnd) o.frequency.exponentialRampToValueAtTime(fEnd, t0 + dur)
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
  o.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + dur + 0.03)
}

function padNote(f: number, t0: number, dur: number, type: OscillatorType, vol: number, dest: AudioNode) {
  const c = ctx!
  const g = c.createGain()
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.linearRampToValueAtTime(vol, t0 + dur * 0.35)
  g.gain.linearRampToValueAtTime(0.0001, t0 + dur)
  g.connect(dest)
  for (const det of [-7, 7]) {
    const o = c.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det
    o.connect(g); o.start(t0); o.stop(t0 + dur + 0.05)
  }
}

// ---------- sound effects ----------
function play(fn: (t: number) => void) {
  if (!state.sfx) return
  const c = ensure()
  if (!c) return
  if (c.state === 'suspended') void c.resume()
  fn(c.currentTime)
}
export const sfx = {
  tap: () => play((t) => tone(520, t, 0.07, 'triangle', 0.22, sfxBus!, 300)),
  open: () => play((t) => { tone(392, t, 0.1, 'sine', 0.22, sfxBus!); tone(587, t + 0.07, 0.14, 'sine', 0.22, sfxBus!) }),
  back: () => play((t) => { tone(587, t, 0.09, 'sine', 0.2, sfxBus!); tone(392, t + 0.07, 0.12, 'sine', 0.2, sfxBus!) }),
  toggle: () => play((t) => tone(740, t, 0.09, 'square', 0.1, sfxBus!, 980)),
  success: () => play((t) => [523, 659, 784, 1047].forEach((f, i) => tone(f, t + i * 0.07, 0.2, 'triangle', 0.22, sfxBus!))),
  error: () => play((t) => { tone(190, t, 0.22, 'sawtooth', 0.14, sfxBus!, 120); tone(150, t + 0.13, 0.26, 'sawtooth', 0.14, sfxBus!, 100) }),
}

// ---------- music ----------
interface Spec { bpm: number; root: number; chords: number[][]; arp: number[]; pad: OscillatorType; lead: OscillatorType; bass: boolean; pulse?: boolean; cutoff: number }
const SPECS: Record<string, Spec> = {
  drift: { bpm: 74, root: 220, chords: [[0, 3, 7, 10], [-4, 0, 3, 7], [-2, 2, 5, 9], [-5, -1, 2, 7]], arp: [0, 2, 1, 3, 2, 1, 3, 2], pad: 'sawtooth', lead: 'triangle', bass: true, cutoff: 900 },
  run: { bpm: 104, root: 110, chords: [[0, 7, 12, 15], [-4, 3, 8, 12], [-2, 5, 10, 14], [-7, 0, 5, 10]], arp: [0, 1, 2, 3, 2, 1, 3, 2], pad: 'sawtooth', lead: 'square', bass: true, pulse: true, cutoff: 1500 },
  void: { bpm: 60, root: 110, chords: [[0, 7, 12], [-2, 5, 10], [-4, 3, 8], [-5, 2, 7]], arp: [0, 2, 1, 2], pad: 'sine', lead: 'sine', bass: false, cutoff: 650 },
}
const freq = (root: number, semis: number) => root * Math.pow(2, semis / 12)

interface Playing { id: string; stop: () => void }
let current: Playing | null = null

function startGenerated(id: string): Playing {
  const c = ctx!; const sp = SPECS[id] ?? SPECS.drift
  const out = c.createGain()
  const filt = c.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = sp.cutoff; filt.Q.value = 0.7
  const delay = c.createDelay(2); delay.delayTime.value = (60 / sp.bpm) * 0.75
  const fb = c.createGain(); fb.gain.value = 0.35
  const wet = c.createGain(); wet.gain.value = 0.35
  out.connect(filt); filt.connect(musicBus!); filt.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(musicBus!)
  const beat = 60 / sp.bpm; const step = beat / 2
  let n = 0; let next = c.currentTime + 0.12
  const timer = window.setInterval(() => {
    while (next < c.currentTime + 0.3) {
      const chord = sp.chords[Math.floor(n / 8) % sp.chords.length]
      const i = n % 8
      if (i === 0) {
        chord.forEach((st) => padNote(freq(sp.root, st), next, beat * 4.1, sp.pad, 0.05, out))
        if (sp.bass) tone(freq(sp.root, chord[0]) / 2, next, beat * 1.7, 'sine', 0.32, out)
      }
      if (sp.pulse && i % 2 === 0) tone(freq(sp.root, chord[0]) / 2, next, step * 0.9, 'sawtooth', 0.08, out)
      if (n % 16 !== 7) tone(freq(sp.root, chord[sp.arp[i % sp.arp.length] % chord.length] + 12), next, step * 1.7, sp.lead, 0.07, out)
      next += step; n++
    }
  }, 60)
  return {
    id,
    stop: () => {
      window.clearInterval(timer)
      out.gain.setTargetAtTime(0, c.currentTime, 0.2)
      window.setTimeout(() => { out.disconnect(); delay.disconnect(); fb.disconnect(); wet.disconnect(); filt.disconnect() }, 2500)
    },
  }
}

function startFile(tr: TrackInfo): Playing {
  const c = ctx!
  const el = new Audio(tr.src); el.loop = true
  const node = c.createMediaElementSource(el); node.connect(musicBus!)
  el.play().catch(() => { current = null /* retried on the next tap */ })
  return { id: tr.id, stop: () => { el.pause(); node.disconnect() } }
}

function stopMusic() { current?.stop(); current = null }

function applyMusic() {
  if (ctx && master) master.gain.setTargetAtTime(state.volume, ctx.currentTime, 0.05)
  if (!state.music) { stopMusic(); return }
  const c = ensure()
  if (!c) return
  if (c.state === 'suspended') void c.resume()
  if (current?.id === state.track) return
  stopMusic()
  const tr = TRACKS.find((x) => x.id === state.track) ?? TRACKS[0]
  current = tr.src ? startFile(tr) : startGenerated(tr.id)
}

/** Call once at startup: unlocks audio on the first tap and plays a tap sound on every button. */
export function initAudio() {
  document.addEventListener('pointerdown', (e) => {
    const c = ensure()
    if (c && c.state === 'suspended' && (state.sfx || state.music)) void c.resume()
    if (state.music && !current) applyMusic()
    const el = (e.target as Element | null)?.closest?.('button, a, [role="button"], [role="radio"], [role="switch"], .tappable') as HTMLElement | null
    if (el && !(el as HTMLButtonElement).disabled && !el.dataset.silent) sfx.tap()
  }, { capture: true, passive: true })
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return
    if (document.hidden) void ctx.suspend()
    else if (state.sfx || state.music) void ctx.resume()
  })
}
