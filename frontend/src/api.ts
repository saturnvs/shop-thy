/* eslint-disable @typescript-eslint/no-explicit-any */
import { getCurrentLang, localeOf, translate, translateServer } from './i18n'

declare global {
  interface Window { Telegram?: { WebApp: any } }
}
export const tg = window.Telegram?.WebApp

export interface Product {
  id: number; title: string; description: string; category_id: number | null
  price: number; original_price: number | null; discount_percent: number; on_sale: boolean
  is_new: boolean; media_type: 'photo' | 'video' | null; media_url: string | null; deliverable: boolean
  favorite: boolean; owned: boolean; order_status: string | null
  availability: 'ok' | 'soon' | 'ended' | 'sold_out'; stock_left: number | null
  available_from: string | null; available_until: string | null
}
export interface Category { id: number; name: string }
export interface Me {
  id: number; username: string | null; first_name: string | null
  downloads: number; shop_name: string; support_username: string
}
export interface OrderRow { id: number; product_id: number; title: string; price: number; status: string; created_at: string }

export class ApiError extends Error {}

const offline = () => translate(getCurrentLang(), 'offline')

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
    let msg = offline()
    if (isJson) {
      try { const j = await res.json(); if (typeof j.detail === 'string') msg = translateServer(getCurrentLang(), j.detail) } catch { /* ignore */ }
    }
    throw new ApiError(msg)
  }
  if (!isJson) throw new ApiError(offline())
  return res.json()
}

export const haptic = (kind: 'light' | 'success' | 'error' = 'light') => {
  try {
    if (kind === 'light') tg?.HapticFeedback?.impactOccurred('light')
    else tg?.HapticFeedback?.notificationOccurred(kind)
  } catch { /* ignore */ }
}

export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(localeOf(getCurrentLang()), { day: 'numeric', month: 'short', year: 'numeric' })
