// Private admin panel inside the Telegram bot (/admin). Only IDs in ADMIN_IDS can use it.
// Ported from backend/app/admin.py. Text waiting (FSM state) is stored in the bot_state table.
import { cfg } from './env.mjs'
import { withDb, utcnow } from './db.mjs'
import { escapeHtml } from './rules.mjs'
import { ShopError, applyPercent, availability, completeOrder, effectivePrice, getStats, refundOrder, resendOrder, unitsTaken } from './shop.mjs'
import { api, sendMessageSafe, kb, editMessageSafe } from './tg.mjs'
import { getStep, setStep, clearStep } from './bot.mjs'

const PAGE = 8
const BACK = [['⬅️ Menu', 'a:menu']]

const MENU = kb(
  [['📦 Products', 'pr:l:0'], ['🗂 Categories', 'ct:l']],
  [['🧾 Downloads', 'od:l:0'], ['👥 Users', 'us:find']],
  [['🎁 Rewards', 'rw:l'], ['🎡 Lucky Wheel', 'wh:l']],
  [['💎 Give Stars', 'gs:l'], ['📊 Stats', 'a:stats']])

const PROMPTS = {
  title: 'Send the new title.',
  description: 'Send the new description (or - to clear).',
  price: 'Send the new price in ⭐ (whole number).',
  media: 'Send a photo or video preview (or - to remove).',
  file: "Send the file to deliver. Send it as a <b>File/Document</b> so quality isn't compressed.",
  text: 'Send the text delivered with the product, e.g. a key or link (or - to clear).',
  stock: 'How many units are available from now on? Send a number (e.g. <code>20</code>) or <code>-</code> for <b>unlimited</b>. Sold units are not counted again.',
  window: 'Send the availability dates (UTC, YYYY-MM-DD): <code>START END</code>, e.g. <code>2026-12-01 2026-12-31</code>. Use <code>-</code> to skip one side (<code>- 2026-12-31</code> = only an end date) or <code>-</code> alone to remove the limits.',
  sale: 'Send the sale: <code>20%</code> or a price like <code>150</code>.\nOptional: days <code>20% 7</code> or dates <code>20% 2026-12-01 2026-12-31</code>.',
}
const PROMO_HELP = 'Send: <code>CODE PERCENT [MAX_USES] [END] [START]</code>\n' +
  'Examples:\n<code>BLACKFRIDAY 30</code>\n<code>VIP20 20 100 2026-12-31</code>\n' +
  '<code>SPRING 15 - 2026-04-30 2026-04-01</code>  (- = unlimited / none)\n\n' +
  "Optional words at the end: <code>public</code> shows the code in the app's Promo Codes tab, <code>peruser=1</code> limits uses per customer.\n" +
  'Example: <code>VIP20 20 100 2026-12-31 - public peruser=1</code>'

const LABEL = { paid: 'to process', delivered: 'completed' }
const ICON = { pending: '⏳', paid: '💳', delivering: '📤', delivered: '✅', refunded: '↩️', expired: '⌛' }
const ADMIN_CB = /^(a:|pr:|ct:|pm:|rw:|od:|us:|wh:|tk:|gs:)/

function toInt(v, lo = 1, hi = 1e7) {
  if (!/^-?\d+$/.test(String(v).trim())) throw new Error('Please send a whole number.')
  const n = Number(String(v).trim())
  if (n < lo || n > hi) throw new Error(`Number must be between ${lo} and ${hi}.`)
  return n
}
function toDate(v, end = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('Dates use the format YYYY-MM-DD.')
  const d = new Date(`${v}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new Error('Dates use the format YYYY-MM-DD.')
  return end ? new Date(d.getTime() + (23 * 60 + 59) * 60000) : d
}
const fmt = (d) => new Date(d).toISOString().slice(0, 10)
const fmtTime = (d) => new Date(d).toISOString().slice(0, 16).replace('T', ' ')
const priceText = (p) => { const { price, listPrice, onSale } = effectivePrice(p); return onSale ? `<s>⭐${listPrice}</s> ⭐${price}` : `⭐${price}` }

// ---------- showing messages ----------
/** Sends a new message (for message events), or edits the message of a button (callback). */
async function send(ev, text, markup) {
  const chatId = ev.callback_query ? ev.callback_query.message.chat.id : ev.message.chat.id
  if (ev.callback_query) return editMessageSafe(chatId, ev.callback_query.message.message_id, text, markup)
  return sendMessageSafe(chatId, text, markup ? { reply_markup: markup } : {})
}
const reply = (chatId, text, markup) => sendMessageSafe(chatId, text, markup ? { reply_markup: markup } : {})
const alert = (cb, text) => api('answerCallbackQuery', { callback_query_id: cb.id, text: String(text).slice(0, 190), show_alert: true }).catch(() => null)

// ---------- views ----------
async function productView(ctx, pid, notice = '') {
  const { p, cat, taken } = await withDb(async (db) => {
    const p = await db.one('SELECT * FROM products WHERE id = $1', [pid])
    const cat = p && p.category_id ? await db.one('SELECT * FROM categories WHERE id = $1', [p.category_id]) : null
    const taken = p ? ((await unitsTaken(db, [pid]))[pid] ?? 0) : 0
    return { p, cat, taken }
  })
  if (!p || p.deleted) return send(ctx, 'Product not found.', kb(BACK))
  const [state, left] = availability(p, taken)
  const win = (p.available_from ? `${fmt(p.available_from)} → ` : '→ ') + (p.available_until ? fmt(p.available_until) : 'no end')
  const text = `${notice}<b>#${p.id} ${escapeHtml(p.title)}</b>\n${p.active ? '🟢 Active' : '⚪ Disabled'}\n` +
    `Price: ${priceText(p)}\n` +
    `Units: ${left === null ? 'unlimited' : `${left} left (${taken} sold)`}` +
    ` · Dates: ${p.available_from || p.available_until ? win : 'always'}` +
    `${state === 'ok' ? '' : ` · ⛔ ${state}`}\n` +
    `Category: ${cat ? escapeHtml(cat.name) : '—'}\n` +
    `Media: ${p.media_type || '—'} · File: ${p.file_id ? escapeHtml(p.file_name) : '—'} · Text: ${p.delivery_text ? 'yes' : '—'}\n\n${escapeHtml((p.description || '').slice(0, 600))}`
  const i = p.id
  return send(ctx, text, kb(
    [[p.active ? '🔴 Disable' : '🟢 Enable', `pr:t:${i}`], ['🗑 Delete', `pr:d:${i}`]],
    [['✏️ Title', `pr:e:${i}:title`], ['📝 Description', `pr:e:${i}:description`]],
    [['🗂 Category', `pr:e:${i}:category`], ['🖼 Media', `pr:e:${i}:media`], ['📎 File', `pr:e:${i}:file`]],
    [['💬 Delivery text', `pr:e:${i}:text`], ['⭐ Price', `pr:e:${i}:price`]],
    [['🏷 Set sale', `pr:e:${i}:sale`], ['❌ Clear sale', `pr:cs:${i}`]],
    [['📦 Stock', `pr:e:${i}:stock`], ['🗓 Dates', `pr:e:${i}:window`]],
    [['⬅️ Products', 'pr:l:0']]))
}

async function productList(ctx, page) {
  const rows = await withDb((db) => db.q('SELECT * FROM products WHERE NOT deleted ORDER BY id DESC OFFSET $1 LIMIT $2', [page * PAGE, PAGE + 1]))
  const btn = rows.slice(0, PAGE).map(p => [[`${p.active ? '🟢' : '⚪'} #${p.id} ${p.title.slice(0, 30)}`, `pr:v:${p.id}`]])
  const nav = [...(page ? [['◀️', `pr:l:${page - 1}`]] : []), ...(rows.length > PAGE ? [['▶️', `pr:l:${page + 1}`]] : [])]
  return send(ctx, '📦 <b>Products</b>', kb(...btn, ...(nav.length ? [nav] : []), [['➕ Add product', 'pr:add']], BACK))
}

async function orderView(ev, oid, notice = '') {
  const { o, p, u } = await withDb(async (db) => {
    const o = await db.one('SELECT * FROM orders WHERE id = $1', [oid])
    const p = o ? await db.one('SELECT * FROM products WHERE id = $1', [o.product_id]) : null
    const u = o ? await db.one('SELECT * FROM users WHERE id = $1', [o.user_id]) : null
    return { o, p, u }
  })
  if (!o) return send(ev, 'Order not found.', kb(BACK))
  const text = `${notice}<b>Order #${o.id}</b> ${ICON[o.status]} ${LABEL[o.status] || o.status}\nProduct: ${escapeHtml(p.title)}\n` +
    `Customer: <code>${u.id}</code> @${u.username || '-'}\nPaid: ⭐${o.price_paid} (list ⭐${o.list_price})\n` +
    `Created: ${fmtTime(o.created_at)} UTC\nCharge: <code>${o.charge_id || '-'}</code>\nDeliveries: ${o.delivery_count}`
  const rows = []
  if (o.status === 'paid') {
    rows.push([['✅ Mark as done', `od:ok:${o.id}`]])
    if (p.file_id || p.delivery_text) rows.push([['📤 Send file & done', `od:sf:${o.id}`]])
  }
  if (['paid', 'delivering', 'delivered'].includes(o.status)) rows.push([['💬 Message customer', `od:msg:${o.id}`], ['↩️ Refund', `od:rf:${o.id}`]])
  if (o.status === 'delivered' && (p.file_id || p.delivery_text)) rows.push([['📤 Re-send file', `od:rs:${o.id}`]])
  rows.push([['👤 Customer', `us:v:${u.id}`], ['⬅️ Orders', 'od:l:0']])
  return send(ev, text, kb(...rows))
}

async function ordersPage(ctx, page, userId = null) {
  const rows = await withDb((db) => db.q(
    `SELECT o.*, p.title FROM orders o JOIN products p ON p.id = o.product_id
      WHERE o.status <> 'expired' AND ($3::bigint IS NULL OR o.user_id = $3) ORDER BY o.id DESC OFFSET $1 LIMIT $2`,
    [page * PAGE, PAGE + 1, userId]))
  const btn = rows.slice(0, PAGE).map((o) => [[`${ICON[o.status]} #${o.id} ${o.title.slice(0, 20)} ⭐${o.price_paid}`, `od:v:${o.id}`]])
  const base = userId ? `od:u:${userId}:` : 'od:l:'
  const nav = [...(page ? [['◀️', `${base}${page - 1}`]] : []), ...(rows.length > PAGE ? [['▶️', `${base}${page + 1}`]] : [])]
  return send(ctx, '🧾 <b>Orders</b>' + (userId ? ` of user ${userId}` : ''), kb(...btn, ...(nav.length ? [nav] : []), [['🔎 Find', 'od:find']], BACK))
}

async function userView(ctx, uid) {
  const { u, n, spent } = await withDb(async (db) => {
    const u = await db.one('SELECT * FROM users WHERE id = $1', [uid])
    const s = u ? await db.one(`SELECT COUNT(id)::int AS n, COALESCE(SUM(price_paid), 0)::int AS spent FROM orders WHERE user_id = $1 AND status = ANY($2::text[])`, [uid, ['paid', 'delivering', 'delivered']]) : { n: 0, spent: 0 }
    return { u, n: s.n, spent: s.spent }
  })
  if (!u) return send(ctx, 'User not found.', kb(BACK))
  return send(ctx, `<b>${escapeHtml(u.first_name || '')}</b> @${u.username || '-'}\nID: <code>${u.id}</code>\n` +
    `Orders: ${n} · Spent: ⭐${spent} · Points: ${u.points}\nJoined: ${fmt(u.created_at)}\nStatus: ${u.is_banned ? '🚫 banned' : '✅ ok'}`,
    kb([['🧾 Orders', `od:u:${uid}:0`], [u.is_banned ? '✅ Unban' : '🚫 Ban', `us:b:${uid}`]], BACK))
}

async function promoList(ctx) {
  const rows = await withDb((db) => db.q('SELECT * FROM promo_codes ORDER BY id DESC LIMIT 15'))
  return send(ctx, '🏷 <b>Promo codes</b>', kb(...rows.map(c => [[`${c.active ? '🟢' : '⚪'} ${c.code} -${c.percent}% (${c.uses}/${c.max_uses ?? '∞'})`, `pm:v:${c.id}`]]),
    [['➕ New code', 'pm:add']], BACK))
}

async function promoView(ctx, cid) {
  const c = await withDb((db) => db.one('SELECT * FROM promo_codes WHERE id = $1', [cid]))
  if (!c) return send(ctx, 'Not found.', kb([['⬅️ Back', 'pm:l']]))
  let text = `<b>${c.code}</b> · -${c.percent}%\nUses: ${c.uses}/${c.max_uses ?? '∞'}\nShown in the app: ${c.listed ? 'yes' : 'no'}`
  if (c.max_uses_per_user) text += `\nPer customer: ${c.max_uses_per_user}`
  if (c.starts_at) text += `\nStarts: ${fmt(c.starts_at)}`
  if (c.ends_at) text += `\nEnds: ${fmt(c.ends_at)}`
  return send(ctx, text, kb([c.active ? '🔴 Disable' : '🟢 Enable', `pm:t:${cid}`], ['🗑 Delete', `pm:d:${cid}`],
    [c.listed ? '🙈 Hide from app' : '👁 Show in app', `pm:s:${cid}`], [['⬅️ Back', 'pm:l']]))
}

async function rewardView(ctx, rid) {
  const r = await withDb((db) => db.one('SELECT * FROM rewards WHERE id = $1', [rid]))
  if (!r) return send(ctx, 'Not found.', kb([['⬅️ Rewards', 'rw:l']]))
  return send(ctx, `<b>${escapeHtml(r.name)}</b>\n${r.cost_points} points → -${r.percent}% code\n${escapeHtml(r.description)}`,
    kb([r.active ? '🔴 Disable' : '🟢 Enable', `rw:t:${rid}`], ['🗑 Delete', `rw:d:${rid}`], [['⬅️ Rewards', 'rw:l']]))
}

async function wheelView(ctx, pid) {
  const p = await withDb((db) => db.one('SELECT * FROM wheel_prizes WHERE id = $1', [pid]))
  if (!p) return send(ctx, 'Not found.', kb([['⬅️ Wheel', 'wh:l']]))
  const label = p.kind === 'discount' ? `${p.value}% off` : `${p.value} points`
  return send(ctx, `<b>${label}</b>\nWeight: ${p.weight}\nStatus: ${p.active ? 'active' : 'off'}`,
    kb([['✏️ Weight', `wh:w:${pid}`], [p.active ? '🔴 Disable' : '🟢 Enable', `wh:t:${p.id}`]], [['⬅️ Wheel', 'wh:l']]))
}

async function catView(ctx, cid) {
  const { c, n } = await withDb(async (db) => ({
    c: await db.one('SELECT * FROM categories WHERE id = $1', [cid]),
    n: await db.val('SELECT COUNT(*)::int FROM products WHERE category_id = $1 AND NOT deleted', [cid]),
  }))
  if (!c) return send(ctx, 'Not found.', kb([['⬅️ Categories', 'ct:l']]))
  return send(ctx, `<b>${escapeHtml(c.name)}</b> · ${n} product(s)`, kb(
    [['⬆️', `ct:m:${cid}:up`], ['⬇️', `ct:m:${cid}:down`], ['✏️ Rename', `ct:r:${cid}`]],
    [c.active ? '🔴 Hide' : '🟢 Show', `ct:t:${cid}`], ['🗑 Delete', `ct:d:${cid}`], [['⬅️ Categories', 'ct:l']]))
}

async function statsView(ctx) {
  const st = await withDb(getStats)
  const top = st.top.map(([t, n]) => `• ${escapeHtml(t)} — ${n}`).join('\n') || '—'
  const daily = st.daily.map((r) => `${fmt(r.day).slice(5)}: ${r.n} sales · ⭐${r.rev}`).join('\n') || '—'
  return send(ctx, `📊 <b>Stats</b>\nCustomers: ${st.users}\nOrders: ${st.orders}\nRevenue: ⭐${st.revenue}  (refunded ⭐${st.refunded})\n\n<b>Top products</b>\n${top}\n\n<b>Last 14 days</b>\n${daily}`,
    kb([['🔄 Refresh', 'a:stats']], BACK))
}

async function wheelList(ctx) {
  const rows = await withDb((db) => db.q('SELECT * FROM wheel_prizes ORDER BY position, id'))
  const total = rows.filter(p => p.active).reduce((s, p) => s + p.weight, 0) || 1
  const label = (p) => (p.kind === 'discount' ? `${p.value}% off` : `${p.value} points`)
  const btn = rows.map(p => [[p.active ? `🟢 ${label(p)} · ${p.weight} (${(p.weight * 100 / total).toFixed(1)}%)` : `⚪ ${label(p)} · off`, `wh:v:${p.id}`]])
  return send(ctx, '🎡 <b>Lucky Wheel</b>\nChance of a prize = its weight / total weight of active prizes.', kb(...btn, BACK))
}

// ---------- give Stars (admin only) ----------
// Telegram does not allow a bot to send Stars from its balance to a person.
// The Bot API lets a bot spend its own Stars on Telegram Premium for a user (giftPremiumSubscription).
// The price is fixed by Telegram: 1000 Stars = 3 months, 1500 = 6 months, 2500 = 12 months.
const PREMIUM = [[1000, 3], [1500, 6], [2500, 12]]

function tgErrorText(err) {
  if (err?.tgDescription) return err.tgDescription
  const m = /Telegram \w+ failed: (.*)/.exec(err?.message || '')
  return m ? m[1] : err?.message || String(err)
}
// getMyStarBalance returns { amount, nanostar_amount } (older Bot API versions used { balance })
const balanceLine = (b) => `Bot balance: ⭐ ${b?.amount ?? b?.balance ?? 0}`
async function botBalance() {
  try { return await api('getMyStarBalance') } catch (err) {
    console.error('getMyStarBalance failed', err.message || err)
    return null
  }
}
async function giftMenu(ev, notice = '', markup) {
  const bal = await botBalance()
  const text = `${notice}💎 <b>Give Telegram Premium with bot Stars</b>\n` +
    `${bal ? balanceLine(bal) : 'Bot balance: not available right now.'}\n\n` +
    'Telegram does not let a bot send Stars to a person. The bot can spend its Stars on a Telegram Premium gift instead.\n' +
    'Price from the bot balance: ⭐ 1000 = 3 months · ⭐ 1500 = 6 months · ⭐ 2500 = 12 months\n\n' +
    'Send the customer Telegram ID and the months: <code>123456789 3</code>\n' +
    'Comma is OK too: <code>123456789, 6</code>\n\n/cancel to abort.'
  const opts = PREMIUM.map(([stars, months]) => [`⭐ ${stars} · ${months} months`, `gs:go:${months}`])
  return send(ev, text, markup || kb(...opts, [['🔄 Refresh balance', 'gs:l']], BACK))
}
async function giftStart(ev) {
  const id = ev.message?.from?.id ?? ev.callback_query?.from?.id
  await withDb((db) => setStep(db, id, 'gs_give'))
  return giftMenu(ev)
}
async function routeGift(ev, data, adminId) {
  await withDb((db) => clearStep(db, adminId))
  const p = data.split(':')
  if (p[1] === 'go' && p[2]) return sendPremium(ev, ev.callback_query.message.chat.id, Number(p[3]) || null, Number(p[2]))
  return giftMenu(ev)
}

/** Gives Telegram Premium paid with the bot's Stars. */
async function sendPremium(ev, chatId, uid, months) {
  const plan = PREMIUM.find(([, m]) => m === months)
  const say = (text, markup) => reply(chatId, text, markup)
  if (!plan || !Number.isSafeInteger(uid)) return say('⚠️ Choose 3, 6 or 12 months.', kb([['⬅️ Give Stars', 'gs:l']]))
  const [stars] = plan
  const bal = await botBalance()
  const have = Number(bal?.amount ?? bal?.balance ?? 0)
  const low = bal && have < stars ? `\n⚠️ Stars not available yet. The bot balance shows ⭐ ${have}.` : ''
  try {
    await api('giftPremiumSubscription', { user_id: uid, month_count: months, star_count: stars })
  } catch (err) {
    const d = err.tgDescription || tgErrorText(err)
    if (err.tgCode === 403 || /forbidden/i.test(d)) {
      return say(`🚫 <b>You can't use this feature.</b>\nTelegram said: ${escapeHtml(d)}\n\nOnly the bot owner can give Premium with the bot Stars. Add this Telegram ID to ADMIN_IDS to use the panel: <code>${ev.callback_query?.from?.id ?? '-'}</code>`, kb(BACK))
    }
    if (/not enough|balance|insufficient/i.test(d)) {
      return say(`⚠️ <b>Not enough Stars on the bot balance.</b>\nTelegram said: ${escapeHtml(d)}\n\nStars from new orders can take up to 21 days before the bot can use them.${low}`,
        kb([['🔄 Try again', `gs:go:${months}`], ['⬅️ Give Stars', 'gs:l']]))
    }
    if (/STARGIFT_PEER_INVALID|PASSAGE_INVALID/i.test(d)) {
      const age = err.tgParameters?.passport_requested ? '. Does this user have Telegram Passport?' : ''
      return say(`⚠️ <b>Could not send Premium to ${uid}.</b>\nTelegram said: ${escapeHtml(d)}${age}\n\nThe user must have opened this bot and allow gifts in their Privacy settings.\nCheck the ID and try again.`, kb([['🔄 Try again', `gs:go:${months}`], ['⬅️ Give Stars', 'gs:l']]))
    }
    console.error('giftPremiumSubscription failed', err.message || err)
    return say(`⚠️ <b>Telegram refused the gift.</b>\n${escapeHtml(d)}\n\nCheck the ID, or try again later.${low}`, kb([['🔄 Try again', `gs:go:${months}`], ['⬅️ Give Stars', 'gs:l']]))
  }
  const after = await botBalance()
  const left = after ? `\n${balanceLine(after)}` : ''
  await sendMessageSafe(uid, `🎁 <b>You received ${months} months of Telegram Premium!</b> It is active on your account now.`)
  return say(`✅ Sent ⭐ ${stars} from the bot balance: <b>${months} months of Telegram Premium</b> to <code>${uid}</code>.${left}`,
    kb([['💎 Give more', 'gs:l']], BACK))
}

// ---------- entry point ----------
/** Handles one update from an admin. Returns false when the update belongs to the normal customer flow. */
export async function handleAdmin(ev) {
  if (ev.callback_query) {
    const data = ev.callback_query.data || ''
    if (!ADMIN_CB.test(data)) return false
    await api('answerCallbackQuery', { callback_query_id: ev.callback_query.id }).catch(() => null)
    if (data.startsWith('gs:')) await routeGift(ev, data, ev.callback_query.from.id)
    else await routeCallback(ev, data, ev.callback_query.from.id)
    return true
  }
  const m = ev.message
  if (!m) return false
  const adminId = m.from.id
  const textRaw = m.text || ''
  const text = textRaw.trim()
  if (text.startsWith('/admin')) {
    await withDb((db) => clearStep(db, adminId))
    await m_send(ev, `🔧 <b>${escapeHtml(cfg.shopName)} · Admin</b>\nChoose a section. /cancel stops any running action.`, MENU)
    return true
  }
  // /stars is a shortcut to "Give Stars". Other commands (like /start) go to the normal bot, even for admins.
  if (/^\/stars(@\w+)?(\s|$)/.test(text)) {
    await withDb((db) => clearStep(db, adminId))
    await giftStart(ev)
    return true
  }
  if (text.startsWith('/cancel')) {
    await withDb((db) => clearStep(db, adminId))
    await m_send(ev, 'Cancelled.', kb(BACK))
    return true
  }
  // Admin panel answers start with text and are always taken by the panel. A command (text with a command entity, e.g. a menu button)
  // starts the bot again, unless the panel is waiting for free text (a message to a customer, a support reply).
  const isCommand = /^\//.test(text) && (m.entities || []).some(e => e.type === 'bot_command' && e.offset === 0 && e.length >= text.trimEnd().split(/\s/)[0].length)
  const state = await withDb((db) => getStep(db, adminId))
  if (isCommand && !['od_msg', 'tk_reply'].includes(state?.step)) {
    await withDb((db) => clearStep(db, adminId))
    return false
  }
  if (!state) return false
  await routeTyped(ev, state)
  return true
}
const m_send = (ev, text, markup) => sendMessageSafe(ev.message.chat.id, text, markup ? { reply_markup: markup } : {})

async function routeCallback(ev, data, adminId) {
  const parts = data.split(':')
  const act = parts[1], a = parts[2], b = parts[3]
  const reset = () => withDb((db) => clearStep(db, adminId))

  if (data === 'a:menu') { await reset(); return send(ev, `🔧 <b>${escapeHtml(cfg.shopName)} · Admin</b>`, MENU) }
  if (data === 'a:stats') return statsView(ev)
  if (data === 'gs:l') { await reset(); return giftStart(ev) }

  if (data.startsWith('pr:l:')) { await reset(); return productList(ev, Number(a) || 0) }
  if (data.startsWith('pr:v:')) { await reset(); return productView(ev, Number(a)) }
  if (/^pr:(t|cs|dc):/.test(data)) {
    const pid = Number(a)
    const found = await withDb(async (db) => {
      const p = await db.one('SELECT id FROM products WHERE id = $1', [pid])
      if (!p) return false
      if (act === 't') await db.run('UPDATE products SET active = NOT active WHERE id = $1', [pid])
      if (act === 'cs') await db.run('UPDATE products SET sale_price = NULL, sale_starts_at = NULL, sale_ends_at = NULL WHERE id = $1', [pid])
      if (act === 'dc') await db.run('UPDATE products SET deleted = true, active = false WHERE id = $1', [pid])
      return true
    })
    if (!found) return send(ev, 'Product not found.', kb(BACK))
    if (act === 'dc') return send(ev, '🗑 Product deleted (order history is kept).', kb([['⬅️ Products', 'pr:l:0']]))
    return productView(ev, pid)
  }
  if (data.startsWith('pr:d:')) return send(ev, 'Delete this product? People who already got it keep their files.', kb([['✅ Yes, delete', `pr:dc:${a}`], ['Cancel', `pr:v:${a}`]], BACK))
  if (data === 'pr:add') {
    await reset()
    const cats = await withDb((db) => db.q('SELECT * FROM categories ORDER BY position, id'))
    return send(ev, '➕ <b>New product</b>\nStep 1/7 · Pick a category:', kb(...cats.map(c => [[c.name, `pr:ac:${c.id}`]]), [['— None —', 'pr:ac:0']], BACK))
  }
  if (data.startsWith('pr:ac:')) {
    await withDb((db) => setStep(db, adminId, 'pr_title', { category_id: Number(a) || null }))
    return send(ev, 'Step 2/7 · Send the product <b>title</b>.')
  }
  if (data.startsWith('pr:sc:')) {
    await withDb((db) => db.run('UPDATE products SET category_id = $2 WHERE id = $1', [Number(b), Number(a) || null]))
    return productView(ev, Number(b))
  }
  if (data.startsWith('pr:e:')) {
    const pid = Number(a), field = b
    if (field === 'category') {
      const cats = await withDb((db) => db.q('SELECT * FROM categories ORDER BY position, id'))
      return send(ev, 'Pick a category:', kb(...cats.map(c => [[c.name, `pr:sc:${pid}:${c.id}`]]), [['— None —', `pr:sc:${pid}:0`]], [['Cancel', `pr:v:${pid}`]]))
    }
    if (!PROMPTS[field]) return send(ev, 'Unknown field.', kb(BACK))
    await withDb((db) => setStep(db, adminId, 'pr_edit', { pid, field }))
    return send(ev, PROMPTS[field] + '\n\n/cancel to abort.')
  }

  if (data === 'ct:l') {
    await reset()
    const cats = await withDb((db) => db.q('SELECT * FROM categories ORDER BY position, id'))
    return send(ev, '🗂 <b>Categories</b>', kb(...cats.map(c => [[`${c.active ? '🟢' : '⚪'} ${c.name}`, `ct:v:${c.id}`]]), [['➕ Add category', 'ct:add']], BACK))
  }
  if (data.startsWith('ct:v:')) return catView(ev, Number(a))
  if (/^ct:(m|t|d):/.test(data)) {
    const cid = Number(a)
    const done = await withDb(async (db) => {
      const cats = await db.q('SELECT * FROM categories ORDER BY position, id')
      for (let i = 0; i < cats.length; i++) await db.run('UPDATE categories SET position = $2 WHERE id = $1', [cats[i].id, i])
      const i = cats.findIndex(c => c.id === cid)
      if (i < 0) return false
      if (act === 'm') {
        const j = b === 'up' ? i - 1 : i + 1
        if (j >= 0 && j < cats.length) {
          await db.run('UPDATE categories SET position = $2 WHERE id = $1', [cats[i].id, j])
          await db.run('UPDATE categories SET position = $2 WHERE id = $1', [cats[j].id, i])
        }
      } else if (act === 't') await db.run('UPDATE categories SET active = NOT active WHERE id = $1', [cid])
      else if (act === 'd') {
        await db.run('UPDATE products SET category_id = NULL WHERE category_id = $1', [cid])
        await db.run('DELETE FROM categories WHERE id = $1', [cid])
      }
      return true
    })
    if (!done) return send(ev, 'Not found.', kb([['⬅️ Categories', 'ct:l']]))
    if (act === 'd') return send(ev, '🗑 Category deleted.', kb([['⬅️ Categories', 'ct:l']]))
    return catView(ev, cid)
  }
  if (data === 'ct:add') { await withDb((db) => setStep(db, adminId, 'ct_add')); return send(ev, 'Send the new category name.') }
  if (data.startsWith('ct:r:')) { await withDb((db) => setStep(db, adminId, 'ct_rename', { cid: Number(a) })); return send(ev, 'Send the new name.') }

  if (data === 'pm:l') { await reset(); return promoList(ev) }
  if (data.startsWith('pm:v:')) return promoView(ev, Number(a))
  if (data.startsWith('pm:s:')) { await withDb((db) => db.run('UPDATE promo_codes SET listed = NOT listed WHERE id = $1', [Number(a)])); return promoView(ev, Number(a)) }
  if (/^pm:(t|d):/.test(data)) {
    await withDb(async (db) => {
      if (act === 't') await db.run('UPDATE promo_codes SET active = NOT active WHERE id = $1', [Number(a)])
      else await db.run('DELETE FROM promo_codes WHERE id = $1', [Number(a)])
    })
    if (act === 't') return promoView(ev, Number(a))
    return send(ev, '🗑 Deleted.', kb([['⬅️ Back', 'pm:l']]))
  }
  if (data === 'pm:add') { await withDb((db) => setStep(db, adminId, 'pm_add')); return send(ev, PROMO_HELP) }

  if (data === 'rw:l') {
    await reset()
    const rows = await withDb((db) => db.q('SELECT * FROM rewards ORDER BY cost_points'))
    return send(ev, '🎁 <b>Rewards</b> (customers redeem points for a personal discount code)',
      kb(...rows.map(r => [[`${r.active ? '🟢' : '⚪'} ${r.name} · ${r.cost_points} pts → -${r.percent}%`, `rw:v:${r.id}`]]), [['➕ New reward', 'rw:add']], BACK))
  }
  if (data.startsWith('rw:v:')) return rewardView(ev, Number(a))
  if (/^rw:(t|d):/.test(data)) {
    await withDb(async (db) => {
      if (act === 't') await db.run('UPDATE rewards SET active = NOT active WHERE id = $1', [Number(a)])
      else await db.run('DELETE FROM rewards WHERE id = $1', [Number(a)])
    })
    if (act === 't') return rewardView(ev, Number(a))
    return send(ev, '🗑 Deleted.', kb([['⬅️ Rewards', 'rw:l']]))
  }
  if (data === 'rw:add') {
    await withDb((db) => setStep(db, adminId, 'rw_add'))
    return send(ev, 'Send: <code>NAME | COST_POINTS | PERCENT | DESCRIPTION</code>\nExample:\n<code>10% off | 100 | 10 | A discount code valid 30 days</code>')
  }

  if (data.startsWith('od:l:')) { await reset(); return ordersPage(ev, Number(a) || 0) }
  if (data.startsWith('od:u:')) { await reset(); return ordersPage(ev, Number(b) || 0, Number(a)) }
  if (data.startsWith('od:v:')) return orderView(ev, Number(a))
  if (data.startsWith('od:rf:')) return send(ev, `Refund order #${a}? The Stars go back to the customer and access is revoked in your records.`, kb([['✅ Refund', `od:rc:${a}`], ['Cancel', `od:v:${a}`]]))
  if (data.startsWith('od:rc:')) {
    try {
      const o = await withDb((db) => refundOrder(db, Number(a)))
      await sendMessageSafe(o.user_id, `↩️ Order #${o.id} was refunded: ⭐ ${o.price_paid} returned to your balance.`)
      return orderView(ev, o.id, `↩️ Refunded ⭐${o.price_paid}.\n\n`)
    } catch (err) {
      console.error('refund failed', err)
      return orderView(ev, Number(a), `⚠️ Refund failed: ${escapeHtml(err instanceof ShopError ? err.message : err.message || String(err))}\n\n`)
    }
  }
  if (data.startsWith('od:rs:')) {
    try {
      await withDb((db) => resendOrder(db, Number(a), Number(a)))
      await alert(ev.callback_query, 'Sent to the customer.')
    } catch (err) { await alert(ev.callback_query, `Failed: ${err.message || err}`) }
    return
  }
  if (/^od:(ok|sf):/.test(data)) {
    const oid = Number(a)
    try {
      const o = await withDb(async (db) => {
        const res = await completeOrder(db, oid, act === 'sf')
        await db.run(`UPDATE orders SET status = 'delivered', delivered_at = now(), delivery_count = $2 WHERE id = $1`, [res.id, res.delivery_count])
        return res
      })
      if (o.notify) await sendMessageSafe(o.user_id, `✅ <b>Order #${o.id} is complete!</b>\n${escapeHtml(o.product.title)}`)
      await alert(ev.callback_query, 'Done. The customer was notified.')
      return orderView(ev, oid, `✅ Completed by ${escapeHtml(ev.callback_query.from.first_name || 'admin')}.\n\n`)
    } catch (err) {
      console.error('complete failed', err)
      await alert(ev.callback_query, `Failed: ${err.message || err}`)
      return orderView(ev, oid, `⚠️ ${escapeHtml(err instanceof ShopError ? err.message : err.message || String(err))}\n\n`)
    }
  }
  if (data.startsWith('od:msg:')) {
    await withDb((db) => setStep(db, adminId, 'od_msg', { oid: Number(a) }))
    return reply(ev.callback_query.message.chat.id, 'Send the message for the customer (/cancel to abort).')
  }
  if (data === 'od:find') { await withDb((db) => setStep(db, adminId, 'od_find')); return send(ev, "Send an order number like <code>#123</code> or a customer's Telegram ID.") }

  if (data === 'us:find') { await withDb((db) => setStep(db, adminId, 'us_find')); return send(ev, 'Send a Telegram ID or @username.') }
  if (data.startsWith('us:v:')) return userView(ev, Number(a))
  if (data.startsWith('us:b:')) { await withDb((db) => db.run('UPDATE users SET is_banned = NOT is_banned WHERE id = $1', [Number(a)])); return userView(ev, Number(a)) }

  if (data === 'wh:l') { await reset(); return wheelList(ev) }
  if (/^wh:(v|t):/.test(data)) {
    if (act === 't') await withDb((db) => db.run('UPDATE wheel_prizes SET active = NOT active WHERE id = $1', [Number(a)]))
    return wheelView(ev, Number(a))
  }
  if (data.startsWith('wh:w:')) { await withDb((db) => setStep(db, adminId, 'wh_weight', { pid: Number(a) })); return send(ev, 'Send the new weight (0–1000). Higher = more likely. 0 = never.\n\n/cancel to abort.') }

  if (data.startsWith('tk:')) {
    await withDb((db) => setStep(db, adminId, 'tk_reply', { tid: Number(parts[1]) }))
    return reply(ev.callback_query.message.chat.id, 'Send your reply to the customer (/cancel to abort).')
  }
}

/** A text or media message from an admin that answers a question from the panel. */
async function routeTyped(ev, state) {
  const m = ev.message
  const adminId = m.from.id
  const chatId = m.chat.id
  const text = m.text || ''
  const d = state.data || {}
  const say = (msg, markup) => reply(chatId, msg, markup)
  const warn = async (msg) => { await say(`⚠️ ${escapeHtml(msg)}\nTry again or /cancel.`) }
  try {
    switch (state.step) {
      case 'pr_edit': {
        const field = d.field
        const t = text.trim()
        await withDb(async (db) => {
          const p = await db.one('SELECT * FROM products WHERE id = $1', [Number(d.pid)])
          if (!p) throw new Error('Product not found.')
          if (field === 'title') {
            if (t.length < 1 || t.length > 120) throw new Error('Title must be 1–120 characters.')
            await db.run('UPDATE products SET title = $2 WHERE id = $1', [p.id, t])
          } else if (field === 'description') {
            await db.run('UPDATE products SET description = $2 WHERE id = $1', [p.id, t === '-' ? '' : t.slice(0, 1500)])
          } else if (field === 'price') {
            const price = toInt(t, 1, 100000)
            await db.run(`UPDATE products SET price = $2,
              sale_price = CASE WHEN sale_price IS NOT NULL AND sale_price >= $2 THEN NULL ELSE sale_price END WHERE id = $1`, [p.id, price])
          } else if (field === 'text') {
            await db.run('UPDATE products SET delivery_text = $2 WHERE id = $1', [p.id, t === '-' ? null : t.slice(0, 3500)])
          } else if (field === 'media') {
            if (t === '-') await db.run('UPDATE products SET media_file_id = NULL, media_unique_id = NULL, media_type = NULL WHERE id = $1', [p.id])
            else {
              const med = extractMedia(m)
              if (!med) throw new Error('Please send a photo or a video.')
              await db.run('UPDATE products SET media_type = $2, media_file_id = $3, media_unique_id = $4 WHERE id = $1', [p.id, ...med])
            }
          } else if (field === 'file') {
            const f = extractFile(m)
            if (!f) throw new Error('Please send a file.')
            await db.run('UPDATE products SET file_kind = $2, file_id = $3, file_name = $4 WHERE id = $1', [p.id, ...f])
          } else if (field === 'sale') {
            const [price, start, end] = parseSale(p, t)
            await db.run('UPDATE products SET sale_price = $2, sale_starts_at = $3, sale_ends_at = $4 WHERE id = $1', [p.id, price, start, end])
          } else if (field === 'stock') {
            if (t === '-') await db.run('UPDATE products SET stock = NULL WHERE id = $1', [p.id])
            else {
              // "N units from now on" = already sold or reserved units + N
              const taken = (await unitsTaken(db, [p.id]))[p.id] ?? 0
              await db.run('UPDATE products SET stock = $2 WHERE id = $1', [p.id, taken + toInt(t, 0, 1e6)])
            }
          } else if (field === 'window') {
            const [start, end] = parseWindow(t)
            await db.run('UPDATE products SET available_from = $2, available_until = $3 WHERE id = $1', [p.id, start, end])
          } else throw new Error('Unknown field.')
          await clearStep(db, adminId)
        })
        return await say('✅ Saved.', kb([['⬅️ Product', `pr:v:${d.pid}`]]))
      }
      case 'pr_title': {
        const t = text.trim()
        if (!t || t.length > 120) { await say('Title must be text, 1–120 characters.'); return }
        await withDb((db) => setStep(db, adminId, 'pr_desc', { ...d, title: t }))
        return await say('Step 3/7 · Send the <b>description</b> (or - for none).')
      }
      case 'pr_desc': {
        const desc = text.trim() === '-' ? '' : text.trim().slice(0, 1500)
        await withDb((db) => setStep(db, adminId, 'pr_price', { ...d, description: desc }))
        return await say('Step 4/7 · Send the <b>price in ⭐ Stars</b> (whole number, e.g. 150).')
      }
      case 'pr_price': {
        let price
        try { price = toInt(text.trim(), 1, 100000) } catch (e) { await say(`⚠️ ${e.message}`); return }
        await withDb((db) => setStep(db, adminId, 'pr_media', { ...d, price }))
        return await say('Step 5/7 · Send a <b>photo or video preview</b> (or - to skip).')
      }
      case 'pr_media': {
        const next = { ...d }
        if (text.trim() !== '-') {
          const med = extractMedia(m)
          if (!med) { await say('Send a photo/video, or - to skip.'); return }
          next.media = med
        }
        await withDb((db) => setStep(db, adminId, 'pr_file', next))
        return await say('Step 6/7 · Send a <b>file</b> to attach to the order (as File/Document), or - to skip. You can also fulfil orders by hand.')
      }
      case 'pr_file': {
        const next = { ...d }
        if (text.trim() !== '-') {
          const f = extractFile(m)
          if (!f) { await say('Send a file, or - to skip.'); return }
          next.file = f
        }
        await withDb((db) => setStep(db, adminId, 'pr_text', next))
        return await say('Step 7/7 · Send an optional <b>delivery text</b> (key, link, instructions) or - for none.')
      }
      case 'pr_text': {
        const t = text.trim()
        const delivery = t === '' || t === '-' ? null : t.slice(0, 3500)
        const p = await withDb(async (db) => {
          const row = await db.one(
            `INSERT INTO products (category_id, title, description, price, delivery_text, media_type, media_file_id, media_unique_id,
               file_kind, file_id, file_name, active, deleted, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, false, now()) RETURNING id`,
            [d.category_id ?? null, d.title, d.description ?? '', d.price, delivery,
              d.media?.[0] ?? null, d.media?.[1] ?? null, d.media?.[2] ?? null,
              d.file?.[0] ?? null, d.file?.[1] ?? null, d.file?.[2] ?? null])
          await clearStep(db, adminId)
          return row
        })
        return await say(`✅ Product #${p.id} created and live in the shop.`, kb([['Open product', `pr:v:${p.id}`]], BACK))
      }
      case 'ct_add': {
        const name = text.trim().slice(0, 64)
        if (!name) { await say('Send a text name.'); return }
        await withDb(async (db) => {
          const n = await db.val('SELECT COUNT(*)::int FROM categories')
          await db.run('INSERT INTO categories (name, position, active) VALUES ($1, $2, true)', [name, n])
          await clearStep(db, adminId)
        })
        return await say('✅ Category added.', kb([['⬅️ Categories', 'ct:l']]))
      }
      case 'ct_rename': {
        await withDb(async (db) => {
          await db.run('UPDATE categories SET name = $2 WHERE id = $1', [Number(d.cid), text.trim().slice(0, 64)])
          await clearStep(db, adminId)
        })
        return await say('✅ Renamed.', kb([['⬅️ Categories', 'ct:l']]))
      }
      case 'pm_add': {
        const t = text.trim().split(/\s+/)
        if (t.length < 2 || !/^[A-Za-z0-9_-]{3,30}$/.test(t[0])) return await say(`⚠️ Code must be 3–30 letters/digits.\n` + PROMO_HELP)
        try {
          const pc = { code: t[0].toUpperCase(), percent: toInt(t[1], 1, 100), maxUses: null, endsAt: null, startsAt: null, listed: false, maxPerUser: null }
          if (t[2] && t[2] !== '-' && t[2] !== '0') pc.maxUses = toInt(t[2])
          if (t[3] && t[3] !== '-') pc.endsAt = toDate(t[3], true)
          if (t[4] && t[4] !== '-') pc.startsAt = toDate(t[4])
          for (const w of t.slice(5)) {
            if (w.toLowerCase() === 'public') pc.listed = true
            else if (w.toLowerCase().startsWith('peruser=')) pc.maxPerUser = toInt(w.split('=')[1], 1, 1000)
            else throw new Error(`Unknown option: ${w}\n` + PROMO_HELP)
          }
          await withDb(async (db) => {
            if (await db.val('SELECT id FROM promo_codes WHERE code = $1', [pc.code]) !== null) throw new Error('This code already exists.')
            await db.run(`INSERT INTO promo_codes (code, percent, max_uses, max_uses_per_user, listed, uses, starts_at, ends_at, active, created_at)
                          VALUES ($1, $2, $3, $4, $5, 0, $6, $7, true, now())`,
              [pc.code, pc.percent, pc.maxUses, pc.maxPerUser, pc.listed, pc.startsAt, pc.endsAt])
            await clearStep(db, adminId)
          })
        } catch (e) { return await say(`⚠️ ${escapeHtml(e.message)}`) }
        return await say(`✅ Code <b>${t[0].toUpperCase()}</b> created.`, kb([['⬅️ Promo codes', 'pm:l']]))
      }
      case 'rw_add': {
        const parts = text.split('|').map(x => x.trim())
        try {
          if (parts.length < 3) throw new Error('Use: NAME | COST_POINTS | PERCENT | DESCRIPTION')
          await withDb(async (db) => {
            await db.run('INSERT INTO rewards (name, cost_points, percent, description, active) VALUES ($1, $2, $3, $4, true)',
              [parts[0].slice(0, 80), toInt(parts[1]), toInt(parts[2], 1, 100), parts[3] ? parts[3].slice(0, 300) : ''])
            await clearStep(db, adminId)
          })
        } catch (e) { return await say(`⚠️ ${escapeHtml(e.message)}`) }
        return await say('✅ Reward created.', kb([['⬅️ Rewards', 'rw:l']]))
      }
      case 'od_find': {
        await withDb((db) => clearStep(db, adminId))
        const t = text.trim()
        if (/^#\d+$/.test(t)) return await orderView(ev, Number(t.slice(1)))
        if (/^\d+$/.test(t)) {
          const o = await withDb((db) => db.one('SELECT id FROM orders WHERE id = $1', [Number(t)]))
          if (o) return await orderView(ev, o.id)
          return await ordersPage(ev, 0, Number(t))
        }
        return await say('Not understood. Use #123 or a numeric Telegram ID.')
      }
      case 'od_msg': {
        const o = await withDb(async (db) => {
          const o = await db.one('SELECT * FROM orders WHERE id = $1', [Number(d.oid)])
          await clearStep(db, adminId)
          return o
        })
        if (!o) return await say('⚠️ Order not found.')
        const ok = await sendMessageSafe(o.user_id, `💬 <b>About your order #${o.id}</b>\n\n${escapeHtml(text)}`)
        return await say(ok ? '✅ Message sent.' : "⚠️ Couldn't reach the customer (they may have blocked the bot).")
      }
      case 'us_find': {
        const t = text.trim().replace(/^@/, '')
        const u = await withDb(async (db) => {
          await clearStep(db, adminId)
          return /^\d+$/.test(t) ? db.one('SELECT * FROM users WHERE id = $1', [Number(t)])
            : db.one('SELECT * FROM users WHERE lower(username) = lower($1)', [t])
        })
        if (u) return await userView(ev, u.id)
        return await say('User not found.')
      }
      case 'wh_weight': {
        let w
        try { w = toInt(text.trim(), 0, 1000) } catch (e) { await say(`⚠️ ${e.message}`); return }
        await withDb(async (db) => {
          await db.run('UPDATE wheel_prizes SET weight = $2 WHERE id = $1', [Number(d.pid), w])
          await clearStep(db, adminId)
        })
        return await say('✅ Saved.', kb([['⬅️ Wheel', 'wh:l']]))
      }
      case 'gs_give': {
        const t = text.trim().match(/^(\d{1,15})(?:\s*,\s*|\s+)(\d{1,2})$/)
        if (!t) return await say('⚠️ Send the customer ID and the months, e.g. <code>123456789 3</code>. Months: 3, 6 or 12.\n/cancel to abort.')
        const uid = Number(t[1]), months = Number(t[2])
        const plan = PREMIUM.find(([, m]) => m === months)
        if (!plan) return await say('⚠️ Months must be 3, 6 or 12.', kb([['⬅️ Give Stars', 'gs:l']]))
        const [stars] = plan
        const u = await withDb((db) => db.one('SELECT * FROM users WHERE id = $1', [uid]))
        return await say(`Send <b>${months} months of Telegram Premium</b> to ` + (u
          ? `<b>${escapeHtml(u.first_name || '')}</b> @${u.username || '-'} (<code>${uid}</code>)`
          : `<code>${uid}</code> (not seen in the bot yet)`) +
          ` for <b>⭐ ${stars}</b> from the bot balance?\nThis is final. Telegram does not refund Premium gifts.`,
          kb([['✅ Send Premium', `gs:go:${months}:${uid}`], ['Cancel', 'gs:l']]))
      }
      case 'tk_reply': {
        const t = await withDb(async (db) => {
          const t = await db.one('SELECT * FROM tickets WHERE id = $1', [Number(d.tid)])
          await db.run(`UPDATE tickets SET status = 'closed' WHERE id = $1`, [Number(d.tid)])
          await clearStep(db, adminId)
          return t
        })
        if (!t) return await say('⚠️ Ticket not found.')
        const ok = await sendMessageSafe(t.user_id, `💬 <b>Support reply</b>\n\n${escapeHtml(text)}`)
        return await say(ok ? '✅ Reply sent.' : "⚠️ Couldn't reach the customer (they may have blocked the bot).")
      }
      default:
        await withDb((db) => clearStep(db, adminId))
        return
    }
  } catch (e) {
    console.error('admin input failed', e)
    await warn(e.message || String(e))
  }
}

function extractMedia(m) {
  if (m.photo?.length) { const p = m.photo[m.photo.length - 1]; return ['photo', p.file_id, p.file_unique_id] }
  if (m.video) return ['video', m.video.file_id, m.video.file_unique_id]
  if (m.animation) return ['video', m.animation.file_id, m.animation.file_unique_id]
  return null
}
function extractFile(m) {
  for (const kind of ['document', 'video', 'audio']) {
    const o = m[kind]
    if (o) return [kind, o.file_id, o.file_name || kind]
  }
  if (m.photo?.length) return ['photo', m.photo[m.photo.length - 1].file_id, 'photo']
  return null
}
function parseWindow(txt) {
  if (txt === '-') return [null, null]
  const parts = txt.split(/\s+/)
  if (parts.length !== 2) throw new Error('Send START END, e.g. 2026-12-01 2026-12-31 (use - to skip one side, or - alone to remove).')
  const start = parts[0] === '-' ? null : toDate(parts[0])
  const end = parts[1] === '-' ? null : toDate(parts[1], true)
  if (start && end && end < start) throw new Error('The end date must be after the start date.')
  return [start, end]
}
function parseSale(p, txt) {
  const parts = txt.split(/\s+/).filter(Boolean)
  if (!parts.length) throw new Error('Format: 20% [days]  or  150 [days]  or  20% 2026-12-01 2026-12-31')
  const price = parts[0].endsWith('%') ? applyPercent(p.price, toInt(parts[0].slice(0, -1), 1, 95)) : toInt(parts[0], 1, 1e6)
  if (price >= p.price) throw new Error('The sale price must be lower than the regular price.')
  let start = utcnow(), end = null
  const rest = parts.slice(1)
  if (rest.length === 1) end = new Date(start.getTime() + toInt(rest[0], 1, 3650) * 86400 * 1000)
  else if (rest.length === 2) { start = toDate(rest[0]); end = toDate(rest[1], true) }
  else if (rest.length) throw new Error('Too many values.')
  return [price, start, end]
}

/** After a confirmed payment every admin receives a ticket to fulfil the order by hand. */
export async function sendOrderTicket(oid) {
  const data = await withDb(async (db) => {
    const o = await db.one('SELECT * FROM orders WHERE id = $1', [oid])
    if (!o) return null
    const p = await db.one('SELECT * FROM products WHERE id = $1', [o.product_id])
    const u = await db.one('SELECT * FROM users WHERE id = $1', [o.user_id])
    const promo = o.promo_id ? await db.one('SELECT code FROM promo_codes WHERE id = $1', [o.promo_id]) : null
    const left = p.stock === null ? null : Math.max(0, p.stock - ((await unitsTaken(db, [p.id]))[p.id] ?? 0))
    return { o, p, u, promo, left }
  })
  if (!data) return
  const { o, p, u, promo, left } = data
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || '-'
  const units = left === null ? '' : `\n📦 Units left: ${left}` + (left === 0 ? ' ⚠️ SOLD OUT' : '')
  const text = `🧾 <b>New order #${o.id}</b> · to process\n\n📦 ${escapeHtml(p.title)}\n` +
    `💰 ⭐${o.price_paid}` + (promo ? ` (code ${promo.code})` : '') + units + '\n' +
    `👤 ${escapeHtml(name)} · @${u.username || '-'} · <code>${u.id}</code>\n` +
    `💬 <a href="tg://user?id=${u.id}">Open chat</a>\n🕒 ${fmtTime(o.paid_at)} UTC`
  const rows = [[['✅ Mark as done', `od:ok:${o.id}`]]]
  if (p.file_id || p.delivery_text) rows.push([['📤 Send file & done', `od:sf:${o.id}`]])
  rows.push([['💬 Message customer', `od:msg:${o.id}`], ['↩️ Refund', `od:rf:${o.id}`]])
  for (const aid of cfg.adminIds) await sendMessageSafe(aid, text, { reply_markup: kb(...rows) })
}
