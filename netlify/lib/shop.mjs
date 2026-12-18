// Business logic: pricing, promos, orders, payments, delivery, refunds, rewards, stats.
// Ported from backend/app/services.py + backend/app/loyalty.py.
import { cfg } from './env.mjs'
import { utcnow } from './db.mjs'
import { applyDelta, pickPrize, promoState, tokenHex, escapeHtml } from './rules.mjs'
import { ShopError } from './http.mjs'
export { ShopError }
import { api, sendMessageSafe } from './tg.mjs'

export const LIVE = ['paid', 'delivering', 'delivered']
const TTL_MS = () => cfg.orderTtlMinutes * 60 * 1000

// ---------- pricing ----------
export function effectivePrice(p, now = utcnow()) {
  /** Returns { price, listPrice, onSale }. Prices never come from the client. */
  const sale = p.sale_price !== null && p.sale_price < p.price
  const started = p.sale_starts_at === null || new Date(p.sale_starts_at) <= now
  const notEnded = p.sale_ends_at === null || now <= new Date(p.sale_ends_at)
  if (sale && started && notEnded) return { price: p.sale_price, listPrice: p.price, onSale: true }
  return { price: p.price, listPrice: p.price, onSale: false }
}

export function availability(p, taken = 0, now = utcnow()) {
  /** ['ok'|'soon'|'ended'|'sold_out', unitsLeft]. Everything is unlimited unless a stock or dates are set. */
  const left = p.stock === null ? null : Math.max(0, p.stock - taken)
  if (p.available_from && now < new Date(p.available_from)) return ['soon', left]
  if (p.available_until && now > new Date(p.available_until)) return ['ended', left]
  if (left !== null && left <= 0) return ['sold_out', left]
  return ['ok', left]
}

export async function unitsTaken(db, productIds) {
  /** Units sold or reserved (paid/completed orders + unpaid orders still inside their payment window). */
  if (!productIds.length) return {}
  const cutoff = new Date(utcnow().getTime() - TTL_MS())
  const rows = await db.q(
    `SELECT product_id, COUNT(id)::int AS n FROM orders
      WHERE product_id = ANY($1::int[])
        AND (status = ANY($2::text[]) OR (status = 'pending' AND created_at > $3))
      GROUP BY product_id`, [productIds, LIVE, cutoff])
  return Object.fromEntries(rows.map(r => [r.product_id, r.n]))
}

export const isNew = (p, now = utcnow()) => (now - new Date(p.created_at)) < cfg.newBadgeDays * 86400 * 1000

export const applyPercent = (price, percent) => Math.max(1, Math.floor(price * (100 - percent) / 100 + 0.5)) // Stars minimum is 1

export async function validatePromo(db, code, userId, product, price) {
  const pc = await db.one('SELECT * FROM promo_codes WHERE code = $1', [String(code).trim().toUpperCase()])
  const now = utcnow()
  if (!pc || !pc.active || (pc.owner_user_id !== null && pc.owner_user_id !== userId)) throw new ShopError('Invalid promo code.')
  if (pc.starts_at && now < new Date(pc.starts_at)) throw new ShopError('This code is not active yet.')
  if (pc.ends_at && now > new Date(pc.ends_at)) throw new ShopError('This code has expired.')
  if (pc.max_uses !== null && pc.uses >= pc.max_uses) throw new ShopError('This code has reached its usage limit.')
  if (pc.product_id && pc.product_id !== product.id) throw new ShopError("This code doesn't apply to this product.")
  if (pc.max_uses_per_user !== null) {
    const used = await db.val(`SELECT COUNT(*)::int FROM orders WHERE user_id = $1 AND promo_id = $2 AND status = ANY($3::text[])`,
      [userId, pc.id, LIVE])
    if ((used || 0) >= pc.max_uses_per_user) throw new ShopError('You already used this code.')
  }
  return { promo: pc, final: applyPercent(price, pc.percent) }
}

// ---------- users / points ----------
export async function upsertUser(db, data) {
  const row = await db.one(
    `INSERT INTO users (id, username, first_name, last_name, language_code, created_at, last_seen, points, is_banned)
     VALUES ($1, $2, $3, $4, $5, now(), now(), 0, false)
     ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username, first_name = EXCLUDED.first_name,
       last_name = EXCLUDED.last_name, language_code = EXCLUDED.language_code, last_seen = now()
     RETURNING *`,
    [Number(data.id), data.username ?? null, data.first_name ?? null, data.last_name ?? null, data.language_code ?? null])
  return row
}

/** The only place a points balance changes (the caller must hold the user's row lock).
 *  Never goes negative (ShopError, or clamped to 0 when clamp=true). Returns the ledger row,
 *  or null when this (kind, ref) reward was already granted -> rewards can't be duplicated. */
export async function addPoints(db, user, delta, reason, kind = 'misc', ref = null, clamp = false) {
  if (ref !== null) {
    const dup = await db.val('SELECT id FROM points_ledger WHERE user_id = $1 AND kind = $2 AND ref = $3', [user.id, kind, ref])
    if (dup !== null) return null
  }
  const before = user.points || 0
  let after
  try { after = applyDelta(before, delta, clamp) } catch { throw new ShopError('Not enough points.') }
  user.points = after
  const row = await db.one(
    `INSERT INTO points_ledger (user_id, delta, reason, kind, ref, balance_after, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, now()) RETURNING *`,
    [user.id, after - before, reason.slice(0, 160), kind, ref, after])
  await db.run('UPDATE users SET points = $2 WHERE id = $1', [user.id, after])
  return row
}

// ---------- spin credits ----------
export async function spinBalance(db, userId) {
  return Number(await db.val('SELECT COALESCE(SUM(delta), 0)::int FROM spin_credits WHERE user_id = $1', [userId]) || 0)
}

export async function grantSpin(db, userId, n, kind, ref) {
  /** Idempotent: (user, kind, ref) can only be granted once. Returns false if it already existed. */
  const r = await db.run(
    `INSERT INTO spin_credits (user_id, delta, kind, ref, created_at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (user_id, kind, ref) DO NOTHING`, [userId, n, kind, ref])
  return r.rowCount > 0
}

/** A refunded order takes back its bonus spin, if it is still unused. */
export async function revokeBonusSpin(db, order) {
  const n = cfg.bonusSpinsPerOrder
  if (!n) return
  const had = await db.val('SELECT id FROM spin_credits WHERE user_id = $1 AND kind = $2 AND ref = $3',
    [order.user_id, 'bonus', `order:${order.id}`])
  if (had !== null && await spinBalance(db, order.user_id) >= n) {
    await grantSpin(db, order.user_id, -n, 'bonus_revoked', `order:${order.id}`)
  }
}

// ---------- lucky wheel ----------
export const activePrizes = (db) => db.q('SELECT * FROM wheel_prizes WHERE active ORDER BY position, id')

export async function freeSpinAvailable(db, userId) {
  const today = utcnow().toISOString().slice(0, 10)
  return (await db.val('SELECT id FROM wheel_spins WHERE user_id = $1 AND spin_day = $2', [userId, today])) === null
}

function spinResult(spin, prizes, code, expires, balance, extra, free) {
  const ids = prizes.map(p => p.id)
  return {
    spin_id: spin.id,
    prize: { id: spin.prize_id, kind: spin.prize_kind, value: spin.prize_value },
    index: ids.includes(spin.prize_id) ? ids.indexOf(spin.prize_id) : 0,
    code, expires: expires ? new Date(expires).toISOString() : null,
    points_awarded: spin.points_awarded, balance, extra_spins: extra, free_available: free,
  }
}

export async function wheelState(db, user) {
  const prizes = await activePrizes(db)
  const spins = await db.q('SELECT prize_kind, prize_value, created_at FROM wheel_spins WHERE user_id = $1 ORDER BY id DESC LIMIT 10', [user.id])
  return {
    prizes: prizes.map(p => ({ id: p.id, kind: p.kind, value: p.value })),
    free_available: await freeSpinAvailable(db, user.id),
    extra_spins: await spinBalance(db, user.id),
    balance: user.points,
    spin_cost: cfg.spinCost,
    bonus_per_order: cfg.bonusSpinsPerOrder,
    history: spins.map(x => ({ kind: x.prize_kind, value: x.prize_value, at: new Date(x.created_at).toISOString() })),
  }
}

export async function lockUser(db, userId) {
  const u = await db.one('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId])
  if (!u) throw new ShopError('User not found.')
  return u
}

export async function spin(db, userId, requestId) {
  /** Server-side spin with the OS CSPRNG. A repeated request_id returns the original result. */
  const user = await lockUser(db, userId)
  const prizes = await activePrizes(db)
  const prev = await db.one('SELECT * FROM wheel_spins WHERE user_id = $1 AND request_id = $2', [userId, requestId])
  if (prev) {
    const promo = prev.promo_id ? await db.one('SELECT code, ends_at FROM promo_codes WHERE id = $1', [prev.promo_id]) : null
    return spinResult(prev, prizes, promo?.code ?? null, promo?.ends_at ?? null, user.points,
      await spinBalance(db, userId), await freeSpinAvailable(db, userId))
  }
  if (!prizes.length || !prizes.some(p => p.weight > 0)) throw new ShopError('The wheel is not available right now.')
  const today = utcnow().toISOString().slice(0, 10)
  let source, spinDay
  if (await freeSpinAvailable(db, userId)) {
    source = 'daily'; spinDay = today
  } else if (await spinBalance(db, userId) > 0) {
    source = 'credit'; spinDay = null
    await grantSpin(db, userId, -1, 'spin_used', requestId)
  } else {
    throw new ShopError('No spins available. Come back tomorrow or buy a spin with points.')
  }
  const prize = pickPrize(prizes)
  let row = await db.one(
    `INSERT INTO wheel_spins (user_id, request_id, source, spin_day, prize_id, prize_kind, prize_value, points_awarded, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 0, now()) RETURNING *`,
    [userId, requestId, source, spinDay, prize.id, prize.kind, prize.value])
  let promo = null
  if (prize.kind === 'discount') {
    const ends = new Date(utcnow().getTime() + cfg.wheelCodeDays * 86400 * 1000)
    promo = await db.one(
      `INSERT INTO promo_codes (code, percent, max_uses, listed, uses, ends_at, active, owner_user_id, created_at)
       VALUES ($1, $2, 1, false, 0, $3, true, $4, now()) RETURNING code, ends_at`,
      ['W' + tokenHex(4), prize.value, ends, userId])
    row = await db.one('UPDATE wheel_spins SET promo_id = $2 WHERE id = $1 RETURNING *', [row.id, promo.id])
  } else {
    await addPoints(db, user, prize.value, `Lucky Wheel: ${prize.value} points`, 'wheel', `spin:${row.id}`)
    row = await db.one('UPDATE wheel_spins SET points_awarded = $2 WHERE id = $1 RETURNING *', [row.id, prize.value])
  }
  return spinResult(row, prizes, promo?.code ?? null, promo?.ends_at ?? null, user.points,
    await spinBalance(db, userId), await freeSpinAvailable(db, userId))
}

export async function buySpin(db, userId, requestId) {
  /** Pay SPIN_COST_POINTS for one extra spin. Retrying the same request_id never charges twice. */
  const user = await lockUser(db, userId)
  const row = await addPoints(db, user, -cfg.spinCost, 'Bought a wheel spin', 'spin_purchase', requestId.slice(0, 64))
  if (row !== null) await grantSpin(db, userId, 1, 'bought', requestId.slice(0, 64))
  return { balance: user.points, extra_spins: await spinBalance(db, userId), bought: row !== null }
}

// ---------- referrals ----------
export async function registerReferral(db, referrerId, referredId, isNewUser) {
  /** Called from /start REF_<id>. Valid only for a brand-new user, never for yourself, only once per user. */
  if (!isNewUser || referrerId === referredId) return false
  const referrer = await db.one('SELECT id, is_banned FROM users WHERE id = $1', [referrerId])
  if (!referrer || referrer.is_banned) return false
  if (await db.val('SELECT id FROM referrals WHERE referred_id = $1', [referredId]) !== null) return false
  if (await db.val('SELECT id FROM orders WHERE user_id = $1 LIMIT 1', [referredId]) !== null) return false
  const ref = await db.one('INSERT INTO referrals (referrer_id, referred_id, status, welcome_points, reward_points, created_at) VALUES ($1, $2, $3, 0, 0, now()) ON CONFLICT (referred_id) DO NOTHING RETURNING *', [referrerId, referredId, 'pending'])
  if (!ref) return false // two simultaneous /start: the unique index keeps only one
  if (cfg.referralWelcomePoints > 0) {
    const friend = await lockUser(db, referredId)
    const row = await addPoints(db, friend, cfg.referralWelcomePoints, 'Welcome bonus', 'referral_welcome', `user:${referredId}`)
    if (row) await db.run('UPDATE referrals SET welcome_points = $2 WHERE id = $1', [ref.id, cfg.referralWelcomePoints])
  }
  return true
}

export async function rewardReferrer(db, order) {
  /** Called when an order becomes 'delivered'. Rewards the referrer once, on the friend's first completed order. */
  const ref = await db.one(`SELECT * FROM referrals WHERE referred_id = $1 AND status = 'pending' FOR UPDATE`, [order.user_id])
  if (!ref || order.price_paid < cfg.referralMinStars || cfg.referralRewardPoints <= 0) return
  const earlier = await db.val(`SELECT id FROM orders WHERE user_id = $1 AND status = 'delivered' AND id <> $2 LIMIT 1`, [order.user_id, order.id])
  if (earlier !== null) return
  const referrer = await lockUser(db, ref.referrer_id)
  const row = await addPoints(db, referrer, cfg.referralRewardPoints, 'Referral reward', 'referral_bonus', `referral:${ref.id}`)
  await db.run(`UPDATE referrals SET status = 'rewarded', rewarded_order_id = $2, rewarded_at = now(), reward_points = $3 WHERE id = $1`,
    [ref.id, order.id, row ? cfg.referralRewardPoints : 0])
}

export async function referralStats(db, userId) {
  const invited = await db.val('SELECT COUNT(*)::int FROM referrals WHERE referrer_id = $1', [userId])
  const done = await db.val(`SELECT COUNT(*)::int FROM referrals WHERE referrer_id = $1 AND status = 'rewarded'`, [userId])
  const pts = await db.val(`SELECT COALESCE(SUM(delta), 0)::int FROM points_ledger WHERE user_id = $1 AND kind = 'referral_bonus'`, [userId])
  return { invited: invited || 0, purchased: done || 0, points: Number(pts || 0),
    welcome_points: cfg.referralWelcomePoints, reward_points: cfg.referralRewardPoints }
}

// ---------- customer view of promo codes ----------
export async function promosForUser(db, userId) {
  const now = utcnow()
  const codes = await db.q(
    `SELECT * FROM promo_codes WHERE owner_user_id = $1 OR (owner_user_id IS NULL AND listed) ORDER BY id DESC LIMIT 200`, [userId])
  const ids = codes.map(c => c.id)
  const used = Object.fromEntries((await db.q(
    `SELECT promo_id, COUNT(id)::int AS n FROM orders WHERE user_id = $1 AND promo_id = ANY($2::int[]) AND status = ANY($3::text[]) GROUP BY promo_id`,
    [userId, ids.length ? ids : [0], LIVE])).map(r => [r.promo_id, r.n]))
  const pids = [...new Set(codes.map(c => c.product_id).filter(Boolean))]
  const titles = Object.fromEntries((pids.length ? await db.q('SELECT id, title FROM products WHERE id = ANY($1::int[])', [pids]) : []).map(p => [p.id, p.title]))
  const out = []
  for (const c of codes) {
    // personal single-use codes are "used" once spent
    const perUser = c.max_uses_per_user ?? (c.owner_user_id ? 1 : null)
    const state = promoState({ active: c.active, startsAt: c.starts_at, endsAt: c.ends_at, uses: c.uses, maxUses: c.max_uses,
      usedByMe: used[c.id] ?? 0, perUser, now })
    if (state === 'disabled') continue
    out.push({ code: c.code, percent: c.percent, state, personal: c.owner_user_id !== null,
      starts_at: c.starts_at ? new Date(c.starts_at).toISOString() : null,
      ends_at: c.ends_at ? new Date(c.ends_at).toISOString() : null,
      uses_left: c.max_uses !== null ? c.max_uses - c.uses : null, per_user: perUser,
      product: titles[c.product_id] ?? null })
  }
  return out
}

export async function redeemReward(db, userId, rewardId, requestId) {
  /** Spend points on a reward (a personal single-use discount code). request_id makes retries harmless. */
  const user = await lockUser(db, userId)
  const r = await db.one('SELECT * FROM rewards WHERE id = $1', [rewardId])
  if (!r || !r.active) throw new ShopError('This reward is no longer available.')
  const row = await addPoints(db, user, -r.cost_points, `Reward: ${r.name}`, 'reward', requestId.slice(0, 64))
  if (row === null) throw new ShopError('This request was already processed.')
  const code = 'R' + tokenHex(4)
  await db.run(
    `INSERT INTO promo_codes (code, percent, max_uses, listed, uses, ends_at, active, owner_user_id, created_at)
     VALUES ($1, $2, 1, false, 0, $3, true, $4, now())`,
    [code, r.percent, new Date(utcnow().getTime() + 30 * 86400 * 1000), user.id])
  return code
}

// ---------- delivery ----------
async function sendProduct(userId, p, orderId) {
  const head = `✅ <b>Order #${orderId}</b>\n${escapeHtml(p.title)}`
  if (p.file_id) {
    const kind = p.file_kind || 'document'
    await api(`send${kind[0].toUpperCase()}${kind.slice(1)}`, { chat_id: userId, [kind]: p.file_id, caption: head,
      protect_content: cfg.protectDeliveries })
    if (p.delivery_text) await api('sendMessage', { chat_id: userId, text: escapeHtml(p.delivery_text) })
  } else {
    await api('sendMessage', { chat_id: userId, text: `${head}\n\n${escapeHtml(p.delivery_text || '')}` })
  }
}

export async function resendOrder(db, userId, orderId) {
  const o = await db.one('SELECT * FROM orders WHERE id = $1', [orderId])
  if (!o || o.user_id !== userId || !['paid', 'delivering', 'delivered'].includes(o.status)) throw new ShopError('Order not found.')
  if (o.status === 'paid' || o.status === 'delivering') throw new ShopError('Your order is still being processed. An admin will complete it soon.')
  if (o.delivery_count >= 20) throw new ShopError('Download limit reached. Contact support.')
  const p = await db.one('SELECT * FROM products WHERE id = $1', [o.product_id])
  if (!p.file_id && !p.delivery_text) throw new ShopError('This order has no file to send.')
  await sendProduct(userId, p, o.id)
  await db.run('UPDATE orders SET delivery_count = delivery_count + 1 WHERE id = $1', [o.id])
}

/** An admin fulfils a paid order by hand; optionally the product's file/text is sent too. */
export async function completeOrder(db, orderId, sendFile = false) {
  const o = await db.one('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId])
  if (!o || o.status !== 'paid') throw new ShopError('This order is not waiting for processing.')
  const p = await db.one('SELECT * FROM products WHERE id = $1', [o.product_id])
  let count = o.delivery_count
  if (sendFile) {
    if (!p.file_id && !p.delivery_text) throw new ShopError('This product has no file to send.')
    await sendProduct(o.user_id, p, o.id)
    count += 1
  }
  await rewardReferrer(db, o)   // first completed order of an invited friend -> points for the referrer
  return { ...o, status: 'delivered', delivery_count: count, product: p, notify: !sendFile }
}

/** Refunds one order at Telegram, then updates records. Returns the order. */
export async function refundOrder(db, orderId) {
  const o = await db.one('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId])
  if (!o || !LIVE.includes(o.status) || !o.charge_id) throw new ShopError('This order cannot be refunded.')
  await api('refundStarPayment', { user_id: o.user_id, telegram_payment_charge_id: o.charge_id })
  await db.run(`UPDATE orders SET status = 'refunded', refunded_at = now() WHERE id = $1`, [o.id])
  await db.run(`INSERT INTO transactions (order_id, user_id, kind, amount, charge_id, created_at) VALUES ($1, $2, 'refund', $3, $4, now())`,
    [o.id, o.user_id, o.price_paid, o.charge_id])
  const u = await lockUser(db, o.user_id)
  if (o.points_earned) {
    await addPoints(db, u, -o.points_earned, `Refund of order #${o.id}`, 'order_refund', `order:${o.id}`, true)
  }
  await revokeBonusSpin(db, o)
  return o
}

// ---------- stats ----------
export async function getStats(db) {
  const users = await db.val('SELECT COUNT(*)::int FROM users')
  const orders = await db.val('SELECT COUNT(*)::int FROM orders WHERE status = ANY($1::text[])', [LIVE])
  const revenue = await db.val('SELECT COALESCE(SUM(price_paid), 0)::int FROM orders WHERE status = ANY($1::text[])', [LIVE])
  const refunded = await db.val(`SELECT COALESCE(SUM(price_paid), 0)::int FROM orders WHERE status = 'refunded'`)
  const top = (await db.q(
    `SELECT p.title, COUNT(o.id)::int AS n FROM orders o JOIN products p ON p.id = o.product_id
      WHERE o.status = ANY($1::text[]) GROUP BY p.id, p.title ORDER BY n DESC LIMIT 5`, [LIVE]))
    .map(r => [r.title, r.n])
  const daily = (await db.q(
    `SELECT date_trunc('day', paid_at) AS day, COUNT(id)::int AS n, COALESCE(SUM(price_paid), 0)::int AS rev FROM orders
      WHERE status = ANY($1::text[]) AND paid_at > now() - interval '14 days' GROUP BY day ORDER BY day DESC`, [LIVE]))
  return { users, orders, revenue, refunded, top, daily }
}

export { sendMessageSafe }
