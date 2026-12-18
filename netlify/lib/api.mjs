// REST API for the Mini App. Ported from backend/app/api.py. Every route needs verified Telegram initData.
import { cfg } from './env.mjs'
import { HttpError, intParam, json, rateLimit, readJson, requireString, withCors } from './http.mjs'
import { withDb } from './db.mjs'
import { validateInitData } from './rules.mjs'
import { api } from './tg.mjs'
import * as shop from './shop.mjs'
import { LIVE, ShopError, availability, effectivePrice, isNew, unitsTaken, upsertUser } from './shop.mjs'

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/

async function auth(req, db) {
  const authorization = req.headers.get('authorization') || ''
  if (!authorization.startsWith('tma ')) throw new HttpError(401, 'Open this app from Telegram.')
  let data
  try {
    data = validateInitData(authorization.slice(4), cfg.botToken, cfg.initDataMaxAge)
  } catch {
    throw new HttpError(401, 'Invalid Telegram session. Reopen the app.')
  }
  const user = await upsertUser(db, data)
  if (user.is_banned) throw new HttpError(403, 'Your account is suspended.')
  return user
}

function productDto(p, favs, owned, taken = 0) {
  const { price, listPrice, onSale } = effectivePrice(p)
  const [state, left] = availability(p, taken)
  return {
    id: p.id, title: p.title, description: p.description, category_id: p.category_id,
    price, original_price: onSale ? listPrice : null,
    discount_percent: onSale && listPrice ? Math.round((1 - price / listPrice) * 100) : 0, on_sale: onSale,
    is_new: isNew(p), media_type: p.media_type, deliverable: Boolean(p.file_id || p.delivery_text),
    media_url: p.media_file_id ? `/api/products/${p.id}/media?v=${p.media_unique_id}` : null,
    favorite: favs.has(p.id), owned: owned.has(p.id), order_status: owned.get(p.id) ?? null,
    availability: state, stock_left: left,
    available_from: p.available_from ? new Date(p.available_from).toISOString() : null,
    available_until: p.available_until ? new Date(p.available_until).toISOString() : null,
  }
}

async function userSets(db, uid) {
  const favs = new Set((await db.q('SELECT product_id FROM favorites WHERE user_id = $1', [uid])).map(r => r.product_id))
  const rows = await db.q(`SELECT product_id, status FROM orders WHERE user_id = $1 AND status = ANY($2::text[]) ORDER BY id`, [uid, LIVE])
  const owned = new Map(rows.map(r => [r.product_id, r.status])) // latest order wins
  return { favs, owned }
}

async function dtos(db, rows, uid) {
  const { favs, owned } = await userSets(db, uid)
  const taken = await unitsTaken(db, rows.filter(p => p.stock !== null).map(p => p.id))
  return rows.map(p => productDto(p, favs, owned, taken[p.id] ?? 0))
}

export async function handleApi(req) {
  const url = new URL(req.url)
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const method = req.method
  if (method === 'GET' && path === '/health') {
    try {
      await withDb(async (db) => db.val('SELECT 1'))
      return json({ ok: true })
    } catch {
      return json({ ok: false }, 503)
    }
  }
  if (!path.startsWith('/api/')) return json({ detail: 'Not found.' }, 404)
  const route = path.slice(4) // after "/api"
  const media = /^\/products\/(\d+)\/media$/.exec(route)
  if (method === 'GET' && media) {
    // Preview media only (public catalog content, no login). Deliverable files are never served over HTTP.
    const p = await withDb((db) => db.one('SELECT * FROM products WHERE id = $1', [Number(media[1])]))
    if (!p || p.deleted || !p.media_file_id) throw new HttpError(404, 'Not found.')
    const f = await api('getFile', { file_id: p.media_file_id })
    const res = await fetch(`https://api.telegram.org/file/bot${cfg.botToken}/${f.file_path}`)
    if (!res.ok) throw new HttpError(502, 'Media is not available.')
    return new Response(res.body, { status: 200, headers: {
      'content-type': res.headers.get('content-type') || (p.media_type === 'video' ? 'video/mp4' : 'image/jpeg'),
      'cache-control': 'public, max-age=604800' } })
  }
  return withDb(async (db) => {
    const user = await auth(req, db)
    return routeApi(req, db, user, method, route, url)
  })
}

async function routeApi(req, db, user, method, route, url) {
  let m
  if (method === 'GET') {
    if (route === '/me') {
      const n = await db.val(`SELECT COUNT(*)::int FROM orders WHERE user_id = $1 AND status = ANY($2::text[])`, [user.id, LIVE])
      return json({ id: user.id, username: user.username, first_name: user.first_name, downloads: n || 0, points: user.points,
        shop_name: cfg.shopName, support_username: cfg.supportUsername, is_admin: cfg.adminIds.includes(user.id) })
    }
    if (route === '/categories') {
      return json(await db.q('SELECT id, name FROM categories WHERE active ORDER BY position, id'))
    }
    if (route === '/products') {
      const category = intParam(url.searchParams.get('category'))
      const q = url.searchParams.get('q')
      let sql = `SELECT * FROM products WHERE active AND NOT deleted`
      const params = []
      if (category) { params.push(category); sql += ` AND category_id = $${params.length}` }
      if (q) { params.push(`%${q.trim().slice(0, 60)}%`); sql += ` AND title ILIKE $${params.length}` }
      sql += ' ORDER BY created_at DESC, id DESC LIMIT 200'
      return json(await dtos(db, await db.q(sql, params), user.id))
    }
    if ((m = /^\/products\/(\d+)$/.exec(route))) {
      const p = await db.one('SELECT * FROM products WHERE id = $1', [Number(m[1])])
      if (!p || !p.active || p.deleted) throw new HttpError(404, 'Product not found.')
      return json((await dtos(db, [p], user.id))[0])
    }
    if (route === '/orders') {
      const rows = await db.q(
        `SELECT o.id, o.product_id, p.title, o.price_paid, o.status, o.created_at FROM orders o JOIN products p ON p.id = o.product_id
          WHERE o.user_id = $1 AND o.status <> 'expired' ORDER BY o.id DESC LIMIT 100`, [user.id])
      return json(rows.map(o => ({ id: o.id, product_id: o.product_id, title: o.title, price: o.price_paid, status: o.status,
        created_at: new Date(o.created_at).toISOString() })))
    }
    if ((m = /^\/orders\/(\d+)$/.exec(route))) {
      const o = await db.one('SELECT id, user_id, status FROM orders WHERE id = $1', [Number(m[1])])
      if (!o || o.user_id !== user.id) throw new HttpError(404, 'Not found.')
      return json({ id: o.id, status: o.status })
    }
    if (route === '/favorites') {
      const rows = await db.q(
        `SELECT p.* FROM products p JOIN favorites f ON f.product_id = p.id WHERE f.user_id = $1 AND p.active AND NOT p.deleted`, [user.id])
      return json(await dtos(db, rows, user.id))
    }
    if (route === '/points') {
      const rows = await db.q('SELECT * FROM points_ledger WHERE user_id = $1 ORDER BY id DESC LIMIT 100', [user.id])
      return json({ balance: user.points, per_star: cfg.pointsPerStar, bonus_spins: cfg.bonusSpinsPerOrder,
        history: rows.map(r => ({ delta: r.delta, kind: r.kind, reason: r.reason, ref: r.ref, balance: r.balance_after,
          at: new Date(r.created_at).toISOString() })) })
    }
    if (route === '/rewards') {
      const items = await db.q('SELECT * FROM rewards WHERE active ORDER BY cost_points')
      return json({ balance: user.points, rewards: items.map(r => ({ id: r.id, name: r.name, description: r.description,
        cost: r.cost_points, percent: r.percent })) })
    }
    if (route === '/wheel') return json(await shop.wheelState(db, user))
    if (route === '/referral') {
      let username = cfg.botUsername
      if (!username) username = (await api('getMe')).username || ''
      const stats = await shop.referralStats(db, user.id)
      return json({ link: `https://t.me/${String(username).replace(/^@/, '')}?start=REF_${user.id}`, ...stats })
    }
    if (route === '/promos') return json(await shop.promosForUser(db, user.id))
  }

  if (method === 'POST') {
    const body = await readJson(req)
    if (route === '/orders') {
      if (!rateLimit(`order:${user.id}`, cfg.ordersPer10Min, 600)) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.')
      const productId = intParam(body.product_id)
      if (!productId) throw new HttpError(400, 'Product not found.')
      // lock the product row so two buyers can't take the last unit at the same time
      const p = await db.one('SELECT * FROM products WHERE id = $1 FOR UPDATE', [productId])
      if (!p || !p.active || p.deleted) throw new HttpError(400, 'This product is not available.')
      const owned = await db.val('SELECT id FROM orders WHERE user_id = $1 AND product_id = $2 AND status = ANY($3::text[]) LIMIT 1',
        [user.id, p.id, LIVE])
      if (owned !== null) throw new HttpError(400, 'You already own this product. Find it in Profile → Orders.')
      // one pending order per product: older invoices become invalid
      await db.run(`UPDATE orders SET status = 'expired' WHERE user_id = $1 AND product_id = $2 AND status = 'pending'`, [user.id, p.id])
      const { price, listPrice } = effectivePrice(p)
      if (price < 1) throw new HttpError(400, 'This product is not for sale yet.')
      const [state] = availability(p, (await unitsTaken(db, [p.id]))[p.id] ?? 0)
      if (state !== 'ok') throw new HttpError(400, { soon: 'This product is not on sale yet.', ended: 'This product is no longer available.',
        sold_out: 'This product is sold out.' }[state])
      let promo = null, final = price
      if (typeof body.promo_code === 'string' && body.promo_code.trim()) {
        const v = await shop.validatePromo(db, body.promo_code, user.id, p, price)
        promo = v.promo; final = v.final
      }
      const order = await db.one(
        `INSERT INTO orders (user_id, product_id, list_price, price_paid, promo_id, status, points_earned, delivery_count, created_at)
         VALUES ($1, $2, $3, $4, $5, 'pending', 0, 0, now()) RETURNING id`, [user.id, p.id, listPrice, final, promo ? promo.id : null])
      return json(await createInvoice(order.id, p, final))
    }
    if ((m = /^\/orders\/(\d+)\/(resend|refund)$/.exec(route))) {
      const oid = Number(m[1])
      if (m[2] === 'resend') {
        try {
          await shop.resendOrder(db, user.id, oid)
        } catch (err) {
          if (err instanceof ShopError) throw new HttpError(400, err.message)
          throw new HttpError(502, "Couldn't send the file. Start the bot chat first, then try again.")
        }
        return json({ ok: true })
      }
      // a customer may only ask for a refund of their own order; an admin handles it in the bot
      const o = await db.one('SELECT * FROM orders WHERE id = $1', [oid])
      if (!o || o.user_id !== user.id) throw new HttpError(404, 'Order not found.')
      throw new HttpError(400, 'Contact support to refund this order.')
    }
    if ((m = /^\/favorites\/(\d+)$/.exec(route))) {
      const pid = Number(m[1])
      const fav = await db.one('SELECT product_id FROM favorites WHERE user_id = $1 AND product_id = $2', [user.id, pid])
      if (fav) await db.run('DELETE FROM favorites WHERE user_id = $1 AND product_id = $2', [user.id, pid])
      else if (await db.val('SELECT id FROM products WHERE id = $1', [pid]) !== null) {
        await db.run('INSERT INTO favorites (user_id, product_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [user.id, pid])
      }
      return json({ favorite: !fav })
    }
    if (route === '/support') {
      if (!rateLimit(`support:${user.id}`, 5, 3600)) throw new HttpError(429, 'Too many messages. Please wait.')
      const message = requireString(body.message, 'message', { min: 3, max: 1500 })
      const t = await db.one('INSERT INTO tickets (user_id, message, status, created_at) VALUES ($1, $2, $3, now()) RETURNING id',
        [user.id, message, 'open'])
      const { kb, sendMessageSafe } = await import('./tg.mjs')
      const text = `🆘 <b>Ticket #${t.id}</b> from ${user.id} (@${user.username || '-'})\n\n${escapeHtml(message)}`
      for (const aid of cfg.adminIds) await sendMessageSafe(aid, text, { reply_markup: kb([['💬 Reply', `tk:${t.id}`]]) })
      return json({ ticket: t.id })
    }
    if ((m = /^\/rewards\/(\d+)\/redeem$/.exec(route))) {
      const rid = Number(m[1])
      if (!rateLimit(`loyalty:${user.id}`, 30, 60)) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.')
      const requestId = requireString(body.request_id, 'request_id', { pattern: REQUEST_ID })
      const code = await shop.redeemReward(db, user.id, rid, requestId)
      return json({ code })
    }
    if (route === '/wheel/spin' || route === '/wheel/buy-spin') {
      if (!rateLimit(`loyalty:${user.id}`, 30, 60)) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.')
      const requestId = requireString(body.request_id, 'request_id', { pattern: REQUEST_ID })
      const result = route === '/wheel/spin' ? await shop.spin(db, user.id, requestId) : await shop.buySpin(db, user.id, requestId)
      return json(result)
    }
    if (route === '/promo/check') {
      const pid = intParam(body.product_id)
      if (!pid) throw new HttpError(404, 'Product not found.')
      const p = await db.one('SELECT * FROM products WHERE id = $1', [pid])
      if (!p || !p.active || p.deleted) throw new HttpError(404, 'Product not found.')
      const code = requireString(body.code, 'code', { max: 40 })
      const { price } = effectivePrice(p)
      try {
        const { promo, final } = await shop.validatePromo(db, code, user.id, p, price)
        return json({ percent: promo.percent, price: final })
      } catch (err) {
        if (err instanceof ShopError) throw new HttpError(400, err.message)
        throw err
      }
    }
  }
  throw new HttpError(404, 'Not found.')
}

async function createInvoice(orderId, p, price) {
  const link = await api('createInvoiceLink', {
    title: p.title.slice(0, 32), description: (p.description || p.title).slice(0, 255), payload: `order:${orderId}`,
    currency: 'XTR', prices: [{ label: p.title.slice(0, 32), amount: price }],
  })
  return { order_id: orderId, invoice_link: link, price }
}

export const apiFunction = withCors(handleApi)
