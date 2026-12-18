// One function serves the shop API, the Telegram webhook, the admin setup call and /health.
//   /api/*        -> REST API for the Mini App (Telegram initData auth)
//   /telegram/webhook -> Telegram updates (Telegram makes this route reach the function; see netlify.toml)
//   /api/setup    -> one-time setup from a browser: sets the Telegram webhook, menu button and bot commands
//   /health       -> {"ok": true} when the database answers
import { apiFunction } from '../lib/api.mjs'
import { handleUpdate } from '../lib/bot.mjs'
import { cfg } from '../lib/env.mjs'
import { withDb } from '../lib/db.mjs'
import { json, errorResponse } from '../lib/http.mjs'
import { api } from '../lib/tg.mjs'

const webhookSecret = () => cfg.botToken.replace(/[^A-Za-z0-9_-]/g, '')
const timingSafeEqual = (a, b) => {
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0 && a.length === b.length
}

const BOT_COMMANDS = [
  { command: 'start', description: 'Open the shop' },
  { command: 'orders', description: 'My orders' },
  { command: 'support', description: 'Contact support' },
  { command: 'paysupport', description: 'Payment & refund help' },
]

async function webhook(req, ctx) {
  // Telegram sends this header when the webhook was set with our secret token (bot token, reduced to [A-Za-z0-9_-]).
  const secret = req.headers.get('x-telegram-bot-api-secret-token') || ''
  const expected = webhookSecret()
  if (!expected || secret.length !== expected.length || !timingSafeEqual(secret, expected)) return new Response('forbidden', { status: 401 })
  const update = await req.json().catch(() => null)
  if (!update) return new Response('bad request', { status: 400 })
  const result = await handleUpdate(update)
  // On 'retry' Telegram sends the update again later (non-2xx), so a failed payment is never lost.
  return new Response(result === 'ok' ? 'ok' : 'retry', { status: result === 'ok' ? 200 : 500 })
}

/** Sets what the old polling version set at startup: webhook, menu button, commands. */
async function setup(req, ctx) {
  const url = new URL(req.url)
  const base = cfg.webappUrl || `${url.origin}`
  if (!cfg.botToken) return json({ ok: false, error: 'BOT_TOKEN is not set in Netlify environment variables (scope: Functions).' }, 500)
  if (!/^https?:\/\//.test(base)) return json({ ok: false, error: 'WEBAPP_URL is not set or not a URL.' }, 500)
  const hook = `${base.replace(/\/+$/, '')}/telegram/webhook`
  const me = await api('getMe')
  const secretToken = webhookSecret()
  await api('setWebhook', { url: hook, secret_token: secretToken, allowed_updates: ['message', 'callback_query', 'pre_checkout_query'],
    drop_pending_updates: false })
  if (cfg.webappUrl) {
    await api('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Shop', web_app: { url: cfg.webappUrl } } })
  }
  await api('setMyCommands', { commands: BOT_COMMANDS })
  let db = false
  try { await withDb((d) => d.val('SELECT 1')); db = true } catch (err) { console.error('db check failed', err.message) }
  return json({ ok: true, bot: me.username, webhook: hook, webhook_set: true, menu_button: cfg.webappUrl || null, database_ok: db })
}

const setupFunction = async (req, ctx) => {
  try { return await setup(req, ctx) } catch (err) { return errorResponse(err) }
}

export default async (req, ctx) => {
  const path = new URL(req.url).pathname
  if (path === '/telegram/webhook') return webhook(req, ctx)
  if (path === '/api/setup') return setupFunction(req, ctx)
  return apiFunction(req, ctx)
}

export const config = { path: ['/api/*', '/telegram/webhook', '/health'] }
