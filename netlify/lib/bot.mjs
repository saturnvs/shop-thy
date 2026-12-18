// Customer bot (webhook instead of polling). Ported from backend/app/bot.py; the admin panel is in admin.mjs.
import { cfg } from './env.mjs'
import { withDb, utcnow } from './db.mjs'
import { escapeHtml, parseRef } from './rules.mjs'
import { upsertUser } from './shop.mjs'
import * as shop from './shop.mjs'
import { api, sendMessageSafe, mainKeyboard, kb } from './tg.mjs'
import { handleAdmin, sendOrderTicket } from './admin.mjs'

const HELP = '/start – open the shop\n/orders – your orders\n/support – contact support\n/paysupport – payment & refund help\n/terms – terms of service'

export async function ensureUser(db, f) {
  /** Returns { user, created } — created is what makes a referral valid. */
  const existed = await db.val('SELECT id FROM users WHERE id = $1', [Number(f.id)]) !== null
  const user = await upsertUser(db, f)
  return { user, created: !existed }
}

export const startText = () => `🔴 <b>Welcome to ${escapeHtml(cfg.shopName)}</b>\n\n` +
  'Premium digital assets and custom work.\n' +
  '• Pay securely with Telegram Stars ⭐\n' +
  '• After payment our team receives your order and processes it\n' +
  '• You are notified here as soon as it is done\n\n' +
  'Tap the button below to browse the shop.'

const termsText = () => `<b>Terms of service – ${escapeHtml(cfg.shopName)}</b>\n\n` +
  '• All products are digital goods or services paid exclusively with Telegram Stars (⭐).\n' +
  '• After payment your order is sent to our team, who process it and notify you in this chat.\n' +
  '• Refunds are handled through /paysupport and returned in Stars.\n' +
  '• Accounts abusing the shop (fraud, spam, resale of files) may be suspended.'

export async function ordersText(db, userId) {
  const rows = await db.q(
    `SELECT o.id, o.price_paid, o.status, p.title FROM orders o JOIN products p ON p.id = o.product_id
      WHERE o.user_id = $1 AND o.status = ANY($2::text[]) ORDER BY o.id DESC LIMIT 10`, [userId, ['paid', 'delivering', 'delivered', 'refunded']])
  if (!rows.length) return 'You have no orders yet. Open the shop to get started.'
  return '📦 <b>Your recent orders</b>\n' + rows.map(o => `#${o.id} · ${escapeHtml(o.title)} · ⭐${o.price_paid} · ${o.status}`).join('\n')
}

export function orderIdFromPayload(payload) {
  const [kind, oid] = String(payload).split(':')
  return kind === 'order' && /^\d{1,15}$/.test(oid || '') ? Number(oid) : null
}

// Who is waiting for something typed (no FSM in memory: it lives in the database, so any function instance sees it)
export const setStep = (db, userId, step, data = null) => db.run(
  `INSERT INTO bot_state (user_id, step, data, updated_at) VALUES ($1, $2, $3::jsonb, now())
   ON CONFLICT (user_id) DO UPDATE SET step = EXCLUDED.step, data = EXCLUDED.data, updated_at = now()`, [userId, step, data ? JSON.stringify(data) : null])
export const getStep = (db, userId) => db.one('SELECT step, data FROM bot_state WHERE user_id = $1', [userId])
export const clearStep = (db, userId) => db.run('DELETE FROM bot_state WHERE user_id = $1', [userId])

/** Handles one Telegram update. Returns 'ok' when it is fully handled, 'retry' when Telegram should send it again. */
export async function handleUpdate(update) {
  try {
    const f = update.message?.from ?? update.callback_query?.from ?? update.pre_checkout_query?.from
    if (f && cfg.adminIds.includes(f.id) && await handleAdmin(update)) return 'ok'
    if (update.callback_query) return await onCallback(update.callback_query)
    if (update.pre_checkout_query) return await onPreCheckout(update.pre_checkout_query)
    if (update.message) return await onMessage(update.message)
    return 'ok'
  } catch (err) {
    console.error('update failed', JSON.stringify(update).slice(0, 300), err)
    return 'retry'
  }
}

async function onCallback(cb) {
  await api('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => null)
  const data = cb.data || ''
  if (data === 'u:orders') {
    const out = await withDb(async (db) => {
      const { user } = await ensureUser(db, cb.from_user)
      return { banned: user.is_banned, text: await ordersText(db, user.id) }
    })
    await sendMessageSafe(cb.message.chat.id, out.banned ? 'Your account is suspended.' : out.text, out.banned ? undefined : { reply_markup: mainKeyboard() })
  } else if (data === 'u:support') {
    await withDb(async (db) => { await ensureUser(db, cb.from_user); await setStep(db, cb.from_user.id, 'support') })
    await sendMessageSafe(cb.message.chat.id, '🆘 Write your message for support. Send /cancel to stop.')
  }
  return 'ok'
}

async function onPreCheckout(q) {
  const oid = orderIdFromPayload(q.invoice_payload)
  let err = oid === null ? 'Invalid order.' : null
  if (oid !== null) {
    try {
      err = await withDb(async (db) => {
        const u = await db.one('SELECT id, is_banned FROM users WHERE id = $1', [q.from.id])
        if (u && u.is_banned) return 'Your account is suspended.'
        return checkPreCheckout(db, oid, q.from.id, q.total_amount, q.currency)
      })
    } catch (err2) {
      console.error('pre_checkout failure', err2)
      err = 'Temporary error. Please try again.'
    }
  }
  await api('answerPreCheckoutQuery', { pre_checkout_query_id: q.id, ok: err === null, ...(err ? { error_message: err } : {}) })
  return 'ok'
}

async function checkPreCheckout(db, orderId, userId, amount, currency) {
  const o = await db.one('SELECT * FROM orders WHERE id = $1', [orderId])
  if (!o || o.user_id !== userId) return 'Order not found.'
  if (currency !== 'XTR' || o.price_paid !== amount) return 'Price mismatch. Please reopen the product and try again.'
  if (o.status !== 'pending') return 'This order is no longer payable.'
  if (utcnow() - new Date(o.created_at) > cfg.orderTtlMinutes * 60 * 1000) return 'This invoice expired. Please start a new order.'
  const p = await db.one('SELECT * FROM products WHERE id = $1', [o.product_id])
  if (!p || !p.active || p.deleted) return 'This product is no longer available.'
  if (p.available_until && utcnow() > new Date(p.available_until)) return 'This product is no longer available.'
  if (o.promo_id) {
    const pc = await db.one('SELECT * FROM promo_codes WHERE id = $1', [o.promo_id])
    if (pc && pc.max_uses !== null && pc.uses >= pc.max_uses) return 'The promo code reached its usage limit.'
  }
  return null
}

/** Stores a customer message as a support ticket and sends it to every admin. Returns the ticket id. */
export async function createTicket(db, user, text) {
  const row = await db.one('INSERT INTO tickets (user_id, message, status, created_at) VALUES ($1, $2, $3, now()) RETURNING id',
    [user.id, text.slice(0, 1500), 'open'])
  const msg = `🆘 <b>Ticket #${row.id}</b> from ${user.id} (@${user.username || '-'})\n\n${escapeHtml(text.slice(0, 1500))}`
  for (const aid of cfg.adminIds) await sendMessageSafe(aid, msg, { reply_markup: kb([['💬 Reply', `tk:${row.id}`]]) })
  return row.id
}

async function onMessage(m) {
  const f = m.from
  const text = (m.text || '').trim()
  const chatId = m.chat.id
  if (m.successful_payment) return await onSuccessfulPayment(m)

  if (text.startsWith('/start')) {
    const referrerId = parseRef(text.split(/\s+/)[1] || '')
    const out = await withDb(async (db) => {
      await clearStep(db, f.id)
      const { user, created } = await ensureUser(db, f)
      if (user.is_banned) return { banned: true }
      let referrer = null
      if (referrerId) {
        try {
          if (await shop.registerReferral(db, referrerId, user.id, created)) referrer = referrerId
        } catch (err) { console.error('referral registration failed', err) }
      }
      return { banned: false, referrer }
    })
    if (out.banned) { await sendMessageSafe(chatId, 'Your account is suspended.'); return 'ok' }
    if (out.referrer) {
      if (cfg.referralWelcomePoints > 0) {
        await sendMessageSafe(chatId, `🎁 Welcome! You received <b>${cfg.referralWelcomePoints} bonus points</b> for joining through a friend's link.`)
      }
      await sendMessageSafe(out.referrer, `🎉 ${escapeHtml(f.first_name || 'A friend')} joined with your link! ` +
        `You'll earn ${cfg.referralRewardPoints} points after their first completed order.`)
    }
    await sendMessageSafe(chatId, startText(), { reply_markup: mainKeyboard() })
    return 'ok'
  }
  if (text.startsWith('/help')) { await sendMessageSafe(chatId, HELP, { reply_markup: mainKeyboard() }); return 'ok' }
  if (text.startsWith('/terms')) { await sendMessageSafe(chatId, termsText()); return 'ok' }
  if (text.startsWith('/cancel')) {
    await withDb(async (db) => { await clearStep(db, f.id); await ensureUser(db, f) })
    await sendMessageSafe(chatId, 'Cancelled.', { reply_markup: mainKeyboard() })
    return 'ok'
  }
  if (text.startsWith('/orders')) {
    const out = await withDb(async (db) => {
      const { user } = await ensureUser(db, f)
      return { banned: user.is_banned, text: await ordersText(db, user.id) }
    })
    await sendMessageSafe(chatId, out.banned ? 'Your account is suspended.' : out.text, out.banned ? undefined : { reply_markup: mainKeyboard() })
    return 'ok'
  }
  if (text.startsWith('/support')) {
    await sendMessageSafe(chatId, '🆘 Write your message for support. Send /cancel to stop.')
    return await askForSupport(f)
  }
  if (text.startsWith('/paysupport')) {
    await sendMessageSafe(chatId, "💳 <b>Payment support</b>\nDescribe the problem and include your order number (Profile → Orders). We'll reply here. Send /cancel to stop.")
    return await askForSupport(f)
  }

  const state = await withDb(async (db) => {
    const { user } = await ensureUser(db, f)
    return { banned: user.is_banned, step: await getStep(db, f.id) }
  })
  if (m.chat.type !== 'private' || !text) return 'ok'

  // a text message while the bot waits for a support message, or any unknown private text, is a support ticket
  if (state.banned) { await sendMessageSafe(chatId, 'Your account is suspended.'); return 'ok' }
  const ticketId = await withDb(async (db) => {
    await clearStep(db, f.id)
    const user = await upsertUser(db, f)
    return createTicket(db, user, text)
  })
  await sendMessageSafe(chatId, "✅ Message received. We'll answer here as soon as possible.")
  if (!ticketId) console.warn('ticket not created')
  return 'ok'
}

async function askForSupport(f) {
  await withDb(async (db) => { await ensureUser(db, f); await setStep(db, f.id, 'support') })
  return 'ok'
}

async function onSuccessfulPayment(m) {
  const sp = m.successful_payment
  const oid = orderIdFromPayload(sp.invoice_payload)
  const charge = sp.telegram_payment_charge_id
  console.log('Payment received', m.from.id, sp.total_amount, charge, sp.invoice_payload)
  let result
  try {
    result = await withDb(async (db) => {
      if (await db.val(`SELECT id FROM transactions WHERE charge_id = $1 AND kind = 'payment'`, [charge]) !== null) return { status: 'duplicate' }
      const o = await db.one('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [oid || 0])
      if (!o || o.user_id !== m.from.id || o.price_paid !== sp.total_amount || sp.currency !== 'XTR' || !['pending', 'expired'].includes(o.status)) {
        await db.run(`INSERT INTO transactions (order_id, user_id, kind, amount, charge_id, created_at) VALUES ($1, $2, 'payment', $3, $4, now())`,
          [o ? o.id : null, m.from.id, sp.total_amount, charge])
        return { status: 'invalid', order: o }
      }
      await db.run(`UPDATE orders SET status = 'paid', charge_id = $2, paid_at = now() WHERE id = $1`, [o.id, charge])
      await db.run(`INSERT INTO transactions (order_id, user_id, kind, amount, charge_id, created_at) VALUES ($1, $2, 'payment', $3, $4, now())`,
        [o.id, m.from.id, sp.total_amount, charge])
      if (o.promo_id) await db.run('UPDATE promo_codes SET uses = uses + 1 WHERE id = $1', [o.promo_id])
      const u = await shop.lockUser(db, m.from.id)
      const earned = Math.trunc(sp.total_amount * cfg.pointsPerStar)
      if (earned) await shop.addPoints(db, u, earned, `Order #${o.id}`, 'order', `order:${o.id}`)
      let n = await db.val(`SELECT COUNT(*)::int FROM orders WHERE user_id = $1 AND status = ANY($2::text[])`, [m.from.id, shop.LIVE])
      n = (n || 0) + 1
      if (cfg.loyaltyEveryN && n % cfg.loyaltyEveryN === 0) {
        await shop.addPoints(db, u, cfg.loyaltyBonusPoints, `Loyalty bonus (${n} orders)`, 'loyalty_bonus', `n:${n}`)
      }
      if (cfg.bonusSpinsPerOrder > 0) await shop.grantSpin(db, m.from.id, cfg.bonusSpinsPerOrder, 'bonus', `order:${o.id}`)
      await db.run('UPDATE orders SET points_earned = $2 WHERE id = $1', [o.id, earned])
      return { status: 'ok', order: o }
    })
  } catch (err) {
    console.error('confirm_payment crashed', charge, err)
    for (const aid of cfg.adminIds) await sendMessageSafe(aid, `🚨 Payment ${charge} (⭐${sp.total_amount}, user ${m.from.id}) could not be recorded. Check logs.`)
    await sendMessageSafe(m.chat.id, 'We received your payment but hit a problem. Support has been alerted and will fix it quickly.')
    return 'ok'
  }
  if (result.status === 'duplicate') return 'ok'
  if (result.status === 'invalid') {
    // Never keep Stars for an order we can't fulfil: refund automatically.
    try {
      await api('refundStarPayment', { user_id: m.from.id, telegram_payment_charge_id: charge })
      await withDb(async (db) => {
        await db.run(`INSERT INTO transactions (order_id, user_id, kind, amount, charge_id, created_at) VALUES ($1, $2, 'refund', $3, $4, now())`,
          [result.order ? result.order.id : null, m.from.id, sp.total_amount, charge])
      })
      await sendMessageSafe(m.chat.id, "↩️ This payment couldn't be matched to an active order, so it was refunded automatically.")
    } catch (err) {
      console.error('auto refund failed', charge, err)
      await sendMessageSafe(m.chat.id, "This payment couldn't be matched to an order. Support has been alerted.")
    }
    for (const aid of cfg.adminIds) await sendMessageSafe(aid, `⚠️ Invalid payment handled: charge <code>${charge}</code>, user ${m.from.id}, ⭐${sp.total_amount}.`)
    return 'ok'
  }
  const order = result.order
  await sendMessageSafe(m.chat.id, `🎉 Payment confirmed — thank you!\nYour order #${order.id} was sent to our team. ` +
    "We'll process it as soon as possible and notify you here.")
  await sendOrderTicket(order.id)
  return 'ok'
}
