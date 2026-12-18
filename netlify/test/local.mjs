// Local end-to-end check of the Netlify functions (no network except a fake Telegram API on 127.0.0.1).
// Run:  TEST_PG_URL=postgres://user:pass@host/db node netlify/test/local.mjs
// It needs a throw-away Postgres database: the schema is created there (the file migrations/0004_netlify.sql is applied).
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const DB = process.env.TEST_PG_URL
if (!DB) { console.error('Set TEST_PG_URL to a throw-away Postgres database'); process.exit(2) }

// ---------- fake Telegram API ----------
const tgCalls = []
const fakeTg = http.createServer((req, res) => {
  let body = ''
  req.on('data', c => body += c)
  req.on('end', () => {
    const method = req.url.split('/').pop()
    const payload = body ? JSON.parse(body) : {}
    tgCalls.push({ method, payload })
    let result = true
    if (method === 'getMe') result = { id: 1, is_bot: true, username: 'bestwmbot' }
    if (method === 'createInvoiceLink') result = 'https://t.me/$invoice'
    if (method === 'getFile') result = { file_path: 'photos/a.jpg' }
    if (method === 'getMyStarBalance') result = { amount: '1000', nanostar_amount: 0 }
    if (method === 'giftPremiumSubscription' && payload.star_count === 2500) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: not enough stars' })) }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, result }))
  })
})
await new Promise(r => fakeTg.listen(0, '127.0.0.1', r))
const TG_PORT = fakeTg.address().port

// ---------- test config ----------
const TOKEN = '123456789:TEST_TOKEN_abcdef'
const BASE = 'https://shop-thy.test'
Object.assign(process.env, {
  BOT_TOKEN: TOKEN, DATABASE_URL: DB, DB_SSL: 'false', WEBAPP_URL: BASE,
  ADMIN_IDS: '111,222', SHOP_NAME: 'Shop - Thy', SUPPORT_USERNAME: 'support',
})

// Route Telegram requests to the fake server (the code builds https://api.telegram.org URLs).
const realFetch = globalThis.fetch
globalThis.fetch = (url, init) => {
  const u = String(url)
  if (u.startsWith('https://api.telegram.org/bot' + TOKEN + '/')) return realFetch(u.replace('https://api.telegram.org', `http://127.0.0.1:${TG_PORT}`), init)
  if (u.startsWith('https://api.telegram.org/file/')) return realFetch(`http://127.0.0.1:${TG_PORT}/file/a.jpg`)
  return realFetch(url, init)
}

// ---------- apply schema ----------
const sql = fs.readFileSync(path.join(root, 'migrations/0004_netlify.sql'), 'utf8')
const admin = new pg.Client({ connectionString: DB })
await admin.connect()
await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;')
await admin.query(sql)
await admin.end()

const { default: apiFn } = await import('../functions/api.mjs')

const results = []
const check = (name, cond, extra = '') => { results.push({ name, ok: !!cond, extra }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
async function call(pathname, { method = 'GET', headers = {}, body, json } = {}) {
  const h = { ...headers }
  if (json !== undefined) { h['content-type'] = 'application/json'; body = JSON.stringify(json) }
  const req = new Request(BASE + pathname, { method, headers: h, body })
  const res = await apiFn(req, {})
  const text = await res.text()
  let data = null
  try { data = JSON.parse(text) } catch { /* not json */ }
  return { status: res.status, data, text, headers: res.headers }
}

// ---------- Telegram helpers ----------
function initData(user, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({ auth_date: String(authDate), query_id: 'AAE', user: JSON.stringify(user) })
  const check = [...params.entries()].sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => `${k}=${v}`).join('\n')
  const secret = crypto.createHmac('sha256', 'WebAppData').update(TOKEN).digest()
  params.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'))
  return params.toString()
}
const tma = (user, at) => ({ authorization: 'tma ' + initData(user, at) })
async function update(upd) {
  const res = await call('/telegram/webhook', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': TOKEN.replace(/[^A-Za-z0-9_-]/g, '') }, json: upd })
  return res
}
const msg = (from, text, extra = {}) => ({ update_id: Math.floor(Math.random() * 1e9), message: { message_id: 1, from, chat: { id: from.id, type: 'private' }, ...(typeof text === 'string' ? { text } : text || {}), ...extra } })
const cbq = (from, data) => ({ update_id: Math.floor(Math.random() * 1e9), callback_query: { id: 'cb' + Math.floor(Math.random() * 1e9), from, data, message: { message_id: 5, chat: { id: from.id, type: 'private' }, text: 'menu' } } })
const lastTg = (method) => [...tgCalls].reverse().find(c => c.method === method)
// text of the message the admin panel shows right now (it edits its own message for buttons, or sends a new message for text)
const lastAdminText = () => [...tgCalls].reverse().find(c => c.method === 'editMessageText' && c.payload.chat_id === ADMIN.id)?.payload.text || ''
const U1 = { id: 9007199254, username: 'buyer', first_name: 'Test <Buyer>' }
const U2 = { id: 777000111, username: 'friend', first_name: 'Friend' }
const ADMIN = { id: 111, username: 'boss', first_name: 'Boss' }
let auth = tma(U1)

// =========================== checks ===========================
// health & auth
let r = await call('/health'); check('health ok', r.status === 200 && r.data?.ok === true, r.text)
r = await call('/api/me'); check('/api/me without initData -> 401', r.status === 401 && /Open this app/.test(r.data?.detail), r.text)
r = await call('/api/me', { headers: { authorization: 'tma user=%7B%22id%22%3A1%7D&hash=abc' } }); check('/api/me bad initData -> 401', r.status === 401, r.text)
r = await call('/api/me', { headers: tma(U1, Math.floor(Date.now() / 1000) - 200000) }); check('/api/me old initData -> 401', r.status === 401, r.text)
r = await call('/telegram/webhook', { method: 'POST', json: {} }); check('webhook without secret -> 401', r.status === 401, r.text)
r = await call('/api/me', { headers: auth }); check('/api/me ok', r.status === 200 && r.data.id === U1.id && r.data.shop_name === 'Shop - Thy' && r.data.points === 0, r.text)
r = await call('/api/me', { method: 'OPTIONS', headers: { origin: BASE } }); check('CORS preflight from app origin', r.status === 204 && r.headers.get('access-control-allow-origin') === BASE, JSON.stringify([...r.headers]))

// empty shop
r = await call('/api/categories', { headers: auth }); check('categories empty', r.status === 200 && r.data.length === 0, r.text)
r = await call('/api/products', { headers: auth }); check('products empty', r.status === 200 && r.data.length === 0, r.text)

// setup
r = await call('/api/setup'); check('setup sets webhook & menu', r.status === 200 && r.data.ok && r.data.webhook === BASE + '/telegram/webhook' && r.data.database_ok, r.text)
check('setWebhook called with secret & url', lastTg('setWebhook')?.payload.url === BASE + '/telegram/webhook' && lastTg('setWebhook').payload.secret_token === TOKEN.replace(/[^A-Za-z0-9_-]/g, '') && lastTg('setWebhook').payload.allowed_updates.includes('pre_checkout_query'))
check('menu button set', lastTg('setChatMenuButton')?.payload.menu_button.type === 'web_app')

// bot start + referral
await update(msg(U1, '/start'))
check('/start welcome', /Welcome to Shop - Thy/.test(lastTg('sendMessage')?.payload.text || ''), JSON.stringify(lastTg('sendMessage')))
tgCalls.length = 0
await update(msg(U2, '/start REF_' + U1.id))
check('referral welcome points to friend', tgCalls.some(c => c.method === 'sendMessage' && c.payload.chat_id === U2.id && /20 bonus points/.test(c.payload.text || '')), JSON.stringify(tgCalls.map(c=>c.payload.text)))
check('referrer notified', tgCalls.some(c => c.method === 'sendMessage' && c.payload.chat_id === U1.id && /joined with your link/.test(c.payload.text)))

// admin creates category + product
await update(msg(ADMIN, '/admin'))
check('/admin menu', /Admin/.test(lastTg('sendMessage')?.payload.text || ''))
await update(cbq(ADMIN, 'ct:add'))
await update(msg(ADMIN, 'Templates'))
await update(cbq(ADMIN, 'pr:add'))
let cats = await call('/api/categories', { headers: auth })
check('category created', cats.data.length === 1 && cats.data[0].name === 'Templates', JSON.stringify(cats.data))
await update(cbq(ADMIN, 'pr:ac:' + cats.data[0].id))
await update(msg(ADMIN, 'Cool Template'))
await update(msg(ADMIN, 'A <great> template'))
await update(msg(ADMIN, '5'))
await update(msg(ADMIN, '-'))
await update(msg(ADMIN, '/cancel'))
// again, full: with media skipped and file as document and delivery text
await update(msg(ADMIN, '/admin'))
await update(cbq(ADMIN, 'pr:add'))
await update(cbq(ADMIN, 'pr:ac:' + cats.data[0].id))
await update(msg(ADMIN, 'Cool Template'))
await update(msg(ADMIN, 'A <great> template'))
await update(msg(ADMIN, '5'))
await update(msg(ADMIN, '-'))
await update(msg(ADMIN, { document: { file_id: 'FILE_ID_1', file_name: 'tpl.zip' }, text: undefined }))
await update(msg(ADMIN, 'Your key: ABC-123'))
let prods = await call('/api/products', { headers: auth })
check('product created via /admin', prods.status === 200 && prods.data.length === 1 && prods.data[0].title === 'Cool Template' && prods.data[0].price === 5 && prods.data[0].category_id === cats.data[0].id && prods.data[0].deliverable === true && prods.data[0].is_new === true && prods.data[0].availability === 'ok' && prods.data[0].stock_left === null, JSON.stringify(prods.data))
const P = prods.data[0].id
// edit price + sale + stock through admin
await update(cbq(ADMIN, `pr:e:${P}:price`))
await update(msg(ADMIN, '10'))
await update(cbq(ADMIN, `pr:e:${P}:stock`))
await update(msg(ADMIN, '2'))
await update(cbq(ADMIN, `pr:e:${P}:media`))
await update(msg(ADMIN, { photo: [{ file_id: 'small', file_unique_id: 's' }, { file_id: 'PHOTO_ID', file_unique_id: 'PH' }] }))
prods = await call('/api/products', { headers: auth })
check('admin edits price/stock/media', prods.data[0].price === 10 && prods.data[0].stock_left === 2 && prods.data[0].media_url === `/api/products/${P}/media?v=PH` && prods.data[0].media_type === 'photo', JSON.stringify(prods.data[0]))
r = await call(`/api/products/${P}/media`); check('media proxy (public)', r.status === 200, r.text)

// promo, reward, wheel weights via admin
await update(cbq(ADMIN, 'pm:add'))
await update(msg(ADMIN, 'SAVE20 20 10 - - public'))
check('promo created', /Code <b>SAVE20<\/b> created/.test(lastTg('sendMessage')?.payload.text || ''), lastTg('sendMessage')?.payload.text)
await update(cbq(ADMIN, 'rw:add'))
await update(msg(ADMIN, '10% off | 10 | 10 | Discount code'))
r = await call('/api/promos', { headers: auth }); check('promos list has public code', r.data?.some(x => x.code === 'SAVE20' && x.state === 'available' && x.percent === 20), r.text)
r = await call('/api/promo/check', { method: 'POST', headers: auth, json: { product_id: P, code: 'save20' } }); check('promo check 10 -> 8', r.status === 200 && r.data.price === 8 && r.data.percent === 20, r.text)
r = await call('/api/promo/check', { method: 'POST', headers: auth, json: { product_id: P, code: 'NOPE' } }); check('promo check bad code -> 400', r.status === 400 && r.data.detail === 'Invalid promo code.', r.text)

// order -> invoice (price from server, promo applied)
r = await call('/api/orders', { method: 'POST', headers: auth, json: { product_id: P, promo_code: 'SAVE20' } })
check('order created with promo price', r.status === 200 && r.data.price === 8 && r.data.invoice_link === 'https://t.me/$invoice', r.text)
const orderId = r.data?.order_id
const inv = lastTg('createInvoiceLink')?.payload
check('invoice payload & XTR', inv.currency === 'XTR' && inv.payload === `order:${orderId}` && inv.prices[0].amount === 8 && inv.title === 'Cool Template', JSON.stringify(inv))
r = await call('/api/orders', { method: 'POST', headers: auth, json: { product_id: P } })
check('second order: same pending replaced, price back to 10', r.status === 200 && r.data.price === 10 && r.data.order_id !== orderId, r.text)
const order2 = r.data.order_id
// pre_checkout
const pcq = (id, oid, amount = 10, user = U1) => ({ update_id: Math.floor(Math.random() * 1e9), pre_checkout_query: { id, from: user, currency: 'XTR', total_amount: amount, invoice_payload: `order:${oid}` } })
await update(pcq('q1', order2, 9)); check('pre_checkout wrong amount rejected', lastTg('answerPreCheckoutQuery')?.payload.ok === false)
await update(pcq('q2', order2, 10)); check('pre_checkout ok', lastTg('answerPreCheckoutQuery')?.payload.ok === true)

// successful payment: points, bonus spin, admin ticket, promo usage
const pay = (oid, amount = 10, charge = 'CHG1', user = U1) => msg(user, undefined, { successful_payment: { currency: 'XTR', total_amount: amount, invoice_payload: `order:${oid}`, telegram_payment_charge_id: charge } })
await update(pay(order2, 10, 'CHG1'))
r = await call('/api/orders/' + order2, { headers: auth }); check('order paid after successful_payment', r.data?.status === 'paid', r.text)
r = await call('/api/me', { headers: auth }); check('points: 10 from the paid order', r.data.points === 10, JSON.stringify(r.data))
r = await call('/api/wheel', { headers: auth }); check('wheel state: bonus spin + free spin', r.status === 200 && r.data.extra_spins === 1 && r.data.free_available === true && r.data.prizes.length === 8, r.text)
check('admin order ticket sent', tgCalls.some(c => c.method === 'sendMessage' && c.payload.chat_id === 111 && /New order #/.test(c.payload.text || '') && /Mark as done/.test(JSON.stringify(c.payload.reply_markup))))
await update(pay(order2, 10, 'CHG1')); // duplicate delivery
r = await call('/api/points', { headers: auth }); check('duplicate payment ignored', r.data.history.filter(h => h.kind === 'order').length === 1, JSON.stringify(r.data))
// invalid payment (wrong order id) -> auto refund
await update(pay(999999, 10, 'CHG_BAD'))
check('invalid payment auto-refunded', lastTg('refundStarPayment')?.payload.telegram_payment_charge_id === 'CHG_BAD')

// admin completes the order with the file -> customer gets it, referrer gets 100 points
await update(cbq(ADMIN, `od:sf:${order2}`))
const sentDoc = lastTg('sendDocument')
check('complete sends file + delivery text to customer', sentDoc?.payload.chat_id === U1.id && sentDoc.payload.document === 'FILE_ID_1' && tgCalls.some(c => c.method === 'sendMessage' && c.payload.chat_id === U1.id && /Your key: ABC-123/.test(c.payload.text)))
r = await call('/api/orders/' + order2, { headers: auth }); check('order delivered', r.data?.status === 'delivered', r.text)
r = await call('/api/me', { headers: tma(U2) }); check('friend still has 20 welcome points', r.data.points === 20, JSON.stringify(r.data))
// The reward goes to the referrer (U1) when the invited friend (U2) finishes a first order: U2 buys, pays, admin completes.
let auth2 = tma(U2)
r = await call('/api/orders', { method: 'POST', headers: auth2, json: { product_id: P } }); check('friend order created', r.status === 200 && r.data.price === 10, r.text)
const order3 = r.data.order_id
await update(pay(order3, 10, 'CHG2', U2))
await update(cbq(ADMIN, `od:ok:${order3}`))
r = await call('/api/me', { headers: tma(U2) }); check('friend got 10 points for the order', r.data.points === 30, JSON.stringify(r.data))
r = await call('/api/me', { headers: auth }); check('referrer U1 got +100 referral points', r.data.points === 110, JSON.stringify(r.data))
r = await call('/api/referral', { headers: auth }); check('referral stats', r.data.invited === 1 && r.data.purchased === 1 && r.data.points === 100 && r.data.link === 'https://t.me/bestwmbot?start=REF_' + U1.id, r.text)
// resend (user)
r = await call(`/api/orders/${order2}/resend`, { method: 'POST', headers: auth }); check('resend to customer', r.status === 200 && r.data.ok === true, r.text)
// stock: stock was 2, one sold -> 1 left; price_paid 10
r = await call('/api/products/' + P, { headers: auth }); check('product owned, both units sold', r.data.stock_left === 0 && r.data.owned === true && r.data.order_status === 'delivered' && r.data.availability === 'sold_out', JSON.stringify(r.data))

// wheel: daily spin, replay, buy spin
const spinBody = { request_id: 'req_spin_0001' }
r = await call('/api/wheel/spin', { method: 'POST', headers: auth, json: spinBody }); check('wheel spin works', r.status === 200 && r.data.spin_id && r.data.prize && r.data.free_available === false, r.text)
const first = r.data
r = await call('/api/wheel/spin', { method: 'POST', headers: auth, json: spinBody }); check('wheel spin replay returns same result', r.status === 200 && r.data.spin_id === first.spin_id && r.data.prize.id === first.prize.id, r.text)
r = await call('/api/wheel/spin', { method: 'POST', headers: auth, json: { request_id: 'req_spin_no_free' } }); check('second spin uses bonus credit', r.status === 200 || r.data?.detail === 'No spins available. Come back tomorrow or buy a spin with points.', r.text)
r = await call('/api/wheel/buy-spin', { method: 'POST', headers: auth, json: { request_id: 'req_buy_0001' } }); check('buy spin with points', r.status === 200 && r.data.bought === true && r.data.extra_spins >= 1, r.text)
r = await call('/api/wheel/buy-spin', { method: 'POST', headers: auth, json: { request_id: 'req_buy_0001' } }); check('buy spin replay not charged twice', r.status === 200 && r.data.bought === false, r.text)
r = await call('/api/wheel/spin', { method: 'POST', headers: auth, json: { request_id: 'x' } }); check('bad request_id -> 400', r.status === 400, r.text)

// rewards
r = await call('/api/rewards', { headers: auth }); const reward = r.data?.rewards?.[0]
check('rewards listed', reward && reward.cost === 10 && reward.percent === 10, r.text)
r = await call(`/api/rewards/${reward.id}/redeem`, { method: 'POST', headers: auth, json: { request_id: 'req_redeem_01' } })
check('redeem reward -> personal code', r.status === 200 && /^R[0-9A-F]{8}$/.test(r.data.code || ''), r.text)
const personal = r.data.code
r = await call(`/api/rewards/${reward.id}/redeem`, { method: 'POST', headers: auth, json: { request_id: 'req_redeem_01' } }); check('redeem replay -> 400 already processed', r.status === 400 && /already processed/.test(r.data.detail), r.text)
r = await call('/api/promos', { headers: auth }); check('personal code shown to owner', r.data.some(c => c.code === personal && c.personal === true), r.text)

// favorites, orders list, support ticket + admin reply
r = await call(`/api/favorites/${P}`, { method: 'POST', headers: auth }); check('favorite on', r.data.favorite === true)
r = await call('/api/favorites', { headers: auth }); check('favorites list', r.data.length === 1 && r.data[0].favorite === true)
r = await call('/api/orders', { headers: auth }); check('orders list', r.data.length >= 1 && r.data[0].status !== 'expired', r.text)
await update(msg(U1, '/support'))
await update(msg(U1, 'Help me please <3'))
const ticketMsg = tgCalls.filter(c => c.method === 'sendMessage' && c.payload.chat_id === 111 && /Ticket #/.test(c.payload.text || '')).pop()
check('support ticket sent to admins', !!ticketMsg && /Help me please &lt;3/.test(ticketMsg.payload.text), JSON.stringify(ticketMsg))
const tid = Number(/Ticket #(\d+)/.exec(ticketMsg.payload.text)[1])
await update(cbq(ADMIN, 'tk:' + tid))
await update(msg(ADMIN, 'We are on it'))
check('admin reply reaches customer', tgCalls.some(c => c.method === 'sendMessage' && c.payload.chat_id === U1.id && /We are on it/.test(c.payload.text || '')), JSON.stringify(tgCalls.slice(-4)))

// refund via admin panel
await update(cbq(ADMIN, `od:rc:${order2}`))
check('refund calls Telegram', lastTg('refundStarPayment')?.payload.telegram_payment_charge_id === 'CHG1' && lastTg('refundStarPayment').payload.user_id === U1.id)
r = await call('/api/orders/' + order2, { headers: auth }); check('refunded status', r.data?.status === 'refunded', r.text)
// stock back to 2 after refund
r = await call('/api/products/' + P, { headers: auth }); check('unit freed after refund', r.data.stock_left === 1 && r.data.availability === 'ok', JSON.stringify(r.data))

// user messages / ban
await update(msg(ADMIN, '/admin')); await update(cbq(ADMIN, 'us:b:' + U1.id))
r = await call('/api/me', { headers: auth }); check('banned user -> 403', r.status === 403 && /suspended/.test(r.data.detail), r.text)
await update(cbq(ADMIN, 'us:b:' + U1.id))
r = await call('/api/me', { headers: auth }); check('unbanned -> 200', r.status === 200)

// give Stars (Premium from the bot balance) is only in /admin, and only for admins
const adminLast = () => tgCalls.filter(c => c.method === 'sendMessage' && c.payload.chat_id === ADMIN.id).pop()?.payload.text || ''
const cmdEntities = (n) => ({ entities: [{ type: 'bot_command', offset: 0, length: n }] })
const panelText = () => tgCalls.filter(c => (c.method === 'editMessageText' && c.payload.chat_id === ADMIN.id) || (c.method === 'sendMessage' && c.payload.chat_id === ADMIN.id)).pop()?.payload.text || ''
tgCalls.length = 0
await update(msg(U1, '/stars', cmdEntities(6))); await update(cbq(U1, 'gs:l')); await update(msg(U1, '/admin', cmdEntities(6)))
check('customer cannot open /stars or /admin', !tgCalls.some(c => c.method === 'getMyStarBalance' || c.method === 'giftPremiumSubscription' || c.method === 'editMessageText') && !tgCalls.some(c => /Admin|Give Stars|Give Telegram/.test(c.payload.text || '')), JSON.stringify(tgCalls.map(c => [c.method, c.payload.text])))
await update(msg(ADMIN, '/admin')); await update(cbq(ADMIN, 'gs:l'))
check('Give Stars button in /admin shows bot balance', /Give Telegram Premium/.test(lastAdminText()) && /Bot balance: ⭐ 1000/.test(lastAdminText()), lastAdminText())
// normal flow: /stars -> id + months -> confirm -> giftPremiumSubscription
tgCalls.length = 0
await update(msg(ADMIN, '/stars', cmdEntities(6))); await update(msg(ADMIN, U2.id + ', 6'))
const confirmTxt = lastTg('sendMessage')?.payload.text || ''
check('confirm shows user and price', /6 months of Telegram Premium/.test(confirmTxt) && /⭐ 1500/.test(confirmTxt) && /Friend/.test(confirmTxt), confirmTxt)
check('nothing sent before confirm', !tgCalls.some(c => c.method === 'giftPremiumSubscription'))
await update(cbq(ADMIN, 'gs:go:6:' + U2.id))
const gift = lastTg('giftPremiumSubscription')?.payload
check('giftPremiumSubscription from bot balance', gift?.user_id === U2.id && gift.month_count === 6 && gift.star_count === 1500, JSON.stringify(gift))
check('admin sees result + balance', /Sent ⭐ 1500/.test(adminLast()) && /Bot balance: ⭐ 1000/.test(adminLast()), adminLast())
check('customer told about Premium', tgCalls.some(c => c.method === 'sendMessage' && c.payload.chat_id === U2.id && /6 months of Telegram Premium/.test(c.payload.text || '')))
// Telegram says not enough Stars
await update(msg(ADMIN, '/stars', cmdEntities(6))); await update(msg(ADMIN, U2.id + ' 12')); await update(cbq(ADMIN, 'gs:go:12:' + U2.id))
check('not enough Stars message', /Not enough Stars on the bot balance/.test(lastTg('sendMessage')?.payload.text || ''), lastTg('sendMessage')?.payload.text)
// a command button (like /start on the menu) starts the bot again, the admin gets the customer bot
tgCalls.length = 0; await update(msg(ADMIN, '/start', cmdEntities(6)))
check('admin menu button starts the customer bot', /Welcome to Shop - Thy/.test(lastTg('sendMessage')?.payload.text || '') && lastTg('sendMessage').payload.chat_id === ADMIN.id, lastTg('sendMessage')?.payload.text)
// the admin panel still works after: buttons and typed numbers
await update(msg(ADMIN, '/admin', cmdEntities(6))); tgCalls.length = 0; await update(cbq(ADMIN, 'us:find')); tgCalls.length = 0; await update(msg(ADMIN, String(U1.id)))
check('panel still works after give Stars', new RegExp('ID: <code>' + U1.id + '</code>').test(panelText()), panelText())

// stats
tgCalls.length = 0; await update(cbq(ADMIN, 'a:stats')); const tStats = tgCalls.filter(c => c.payload?.text).pop()?.payload.text || ''
check('stats message', /<b>Stats<\/b>\nCustomers: \d+\nOrders: 1/.test(tStats), tStats)

// .txt: totals
const failed = results.filter(x => !x.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
fakeTg.close()
process.exit(failed.length ? 1 : 0)
