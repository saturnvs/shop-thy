// Pure rules, ported 1:1 from backend/app/rules.py and backend/app/security.py.
import crypto from 'node:crypto'

export function applyDelta(balance, delta, clamp = false) {
  /** New balance after a change. A balance can never go negative: throws unless clamp=true. */
  if (balance < 0) balance = 0
  const next = balance + delta
  if (next < 0) {
    if (!clamp) throw new Error('insufficient balance')
    return 0
  }
  return next
}

export function pickPrize(prizes) {
  /** Weighted draw with the OS CSPRNG, so results cannot be predicted by a client. */
  const pool = prizes.filter(p => (p.weight ?? 0) > 0)
  if (!pool.length) throw new Error('no prize with a positive weight')
  const total = pool.reduce((s, p) => s + p.weight, 0)
  const r = crypto.randomInt(0, 2 ** 48 - 1) / 2 ** 48 * total
  let acc = 0
  for (const p of pool) {
    acc += p.weight
    if (r < acc) return p
  }
  return pool[pool.length - 1]
}

export function parseRef(arg) {
  /** 'REF_12345' -> 12345 (the /start parameter of a referral link). */
  const m = /^REF_(\d{1,15})$/.exec(String(arg ?? '').trim())
  return m ? Number(m[1]) : null
}

export const referralLink = (botUsername, userId) => `https://t.me/${String(botUsername).replace(/^@/, '')}?start=REF_${userId}`

export function promoState({ active, startsAt, endsAt, uses, maxUses, usedByMe, perUser, now }) {
  /** 'available' | 'upcoming' | 'expired' | 'exhausted' | 'used' | 'disabled' for the customer's view. */
  if (!active) return 'disabled'
  if (perUser !== null && perUser !== undefined && usedByMe >= perUser) return 'used'
  if (endsAt && now > endsAt) return 'expired'
  if (maxUses !== null && maxUses !== undefined && uses >= maxUses) return 'exhausted'
  if (startsAt && now < startsAt) return 'upcoming'
  return 'available'
}

/** Telegram Mini App initData check (HMAC-SHA256). Returns the user or throws. */
export function validateInitData(initData, botToken, maxAge = 86400, nowSec = Date.now() / 1000) {
  const params = new URLSearchParams(initData)
  const received = params.get('hash')
  if (!received) throw new Error('missing hash')
  params.delete('hash')
  const check = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`).join('\n')
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest()
  const expected = crypto.createHmac('sha256', secret).update(check).digest('hex')
  const a = Buffer.from(expected, 'hex'), b = Buffer.from(received, 'hex')
  if (!received || a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error('bad signature')
  const authDate = Number(params.get('auth_date') || 0)
  if (nowSec - authDate > maxAge) throw new Error('initData expired')
  const user = JSON.parse(params.get('user') || '{}')
  if (user.id === undefined || user.id === null) throw new Error('no user')
  return user
}

export const escapeHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Crypto-quality uppercase code, like secrets.token_hex(4).upper(). */
export const tokenHex = (bytes = 4) => crypto.randomBytes(bytes).toString('hex').toUpperCase()
