/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window { Telegram?: { WebApp: any } }
}
export const tg = window.Telegram?.WebApp

export interface Product {
  id: number; title: string; description: string; category_id: number | null
  price: number; original_price: number | null; discount_percent: number
  is_new: boolean; on_sale: boolean; media_type: 'photo' | 'video' | null; media_url: string | null
  favorite: boolean; owned: boolean
}
export interface Category { id: number; name: string }
export interface Me {
  id: number; username: string | null; first_name: string | null; points: number
  orders: number; spent: number; shop_name: string; support_username: string
}
export interface OrderRow { id: number; product_id: number; title: string; price: number; status: string; created_at: string; points: number }
export interface Tx { id: number; kind: 'payment' | 'refund'; amount: number; order_id: number | null; at: string }
export interface RewardsData {
  points: number; points_per_star: number; checkin_available: boolean; checkin_points: number
  loyalty_every: number; loyalty_bonus: number
  rewards: { id: number; name: string; description: string; cost: number; percent: number }[]
  ledger: { delta: number; reason: string; at: string }[]
  codes: { code: string; percent: number; expires: string }[]
}

export class ApiError extends Error {}

const OFFLINE = 'The shop is not online right now. Please try again later.'

// Same origin by default (backend serves the build). Set VITE_API_URL when the
// Mini App is hosted separately, e.g. on Vercel, to point at the backend.
const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')

export async function api<T = any>(path: string, body?: unknown, method?: string): Promise<T> {
  const res = await fetch(API_BASE + '/api' + path, {
    method: method ?? (body !== undefined ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', Authorization: 'tma ' + (tg?.initData ?? '') },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  // A HTML body means the request never reached the API (e.g. a static host
  // answering with index.html); reporting a JSON parse error there is useless.
  const isJson = (res.headers.get('content-type') ?? '').includes('application/json')
  if (!res.ok) {
    let msg = OFFLINE
    if (isJson) {
      try { const j = await res.json(); if (typeof j.detail === 'string') msg = j.detail } catch { /* ignore */ }
    }
    throw new ApiError(msg)
  }
  if (!isJson) throw new ApiError(OFFLINE)
  return res.json()
}

export const haptic = (kind: 'light' | 'success' | 'error' = 'light') => {
  try {
    if (kind === 'light') tg?.HapticFeedback?.impactOccurred('light')
    else tg?.HapticFeedback?.notificationOccurred(kind)
  } catch { /* ignore */ }
}

export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
