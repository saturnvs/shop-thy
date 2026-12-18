// Small HTTP helpers for Netlify Functions (web Request in, web Response out).
import { cfg } from './env.mjs'

/** Error whose message is safe to show to the customer. */
export class ShopError extends Error {
  constructor(message) { super(message); this.isShopError = true }
}

export class HttpError extends Error {
  constructor(status, detail) {
    super(detail)
    this.status = status
    this.detail = detail
  }
}


export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
})

export const errorResponse = (err) => {
  if (err instanceof HttpError) return json({ detail: err.detail }, err.status)
  if (err?.isShopError) return json({ detail: err.message }, 400)
  if (err?.code === '23505') return json({ detail: 'Something went wrong. Please try again.' }, 409)
  console.error(err)
  return json({ detail: 'Temporary error. Please try again.' }, 500)
}

export const intParam = (v) => {
  if (v === undefined || v === null || v === '' || !/^\d{1,15}$/.test(String(v))) return null
  const n = Number(v)
  return Number.isSafeInteger(n) ? n : null
}

export async function readJson(req) {
  const text = await req.text()
  if (!text) return {}
  try {
    const v = JSON.parse(text)
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object')
    return v
  } catch {
    throw new HttpError(400, 'Invalid JSON body.')
  }
}

export function requireString(v, name, { min = 1, max = 255, pattern } = {}) {
  if (typeof v !== 'string' || v.length < min || v.length > max || (pattern && !pattern.test(v))) {
    throw new HttpError(400, `Invalid ${name}.`)
  }
  return v
}

// ---------- CORS ----------
export const isAllowed = (req) => {
  const origin = req.headers.get('origin')
  if (!origin) return null // same-origin or server-to-server: no CORS needed
  if (!cfg.webappUrl) return null // WEBAPP_URL is not set: take any origin, see cors() below
  try {
    return new URL(origin).origin === new URL(cfg.webappUrl).origin ? origin : null
  } catch { return null }
}

export function cors(req, res) {
  const origin = req.headers.get('origin')
  if (!origin) return res
  if (!isAllowed(req)) return res
  const h = new Headers(res.headers)
  h.set('access-control-allow-origin', origin)
  h.set('access-control-allow-methods', 'GET, POST, OPTIONS')
  h.set('access-control-allow-headers', 'Authorization, Content-Type')
  h.set('access-control-max-age', '86400')
  h.append('vary', 'Origin')
  return new Response(res.body, { status: res.status, headers: h })
}

// Wraps a handler so it always answers CORS preflights and adds CORS headers to the response.
export function withCors(handler) {
  return async (req, ctx) => {
    if (req.method === 'OPTIONS') {
      const res = new Response(null, { status: 204 })
      if (!isAllowed(req)) return res
      return cors(req, res)
    }
    try {
      return cors(req, await handler(req, ctx))
    } catch (err) {
      return cors(req, errorResponse(err))
    }
  }
}

// ---------- in-memory rate limiter (per function instance) ----------
const buckets = new Map()
export function rateLimit(key, limit, windowSec) {
  const now = Date.now()
  const q = (buckets.get(key) || []).filter(t => now - t < windowSec * 1000)
  if (q.length >= limit) { buckets.set(key, q); return false }
  q.push(now)
  buckets.set(key, q)
  if (buckets.size > 5000) buckets.delete(buckets.keys().next().value)
  return true
}
