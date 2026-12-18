// Minimal Telegram Bot API client (only the methods this shop uses).
import { cfg } from './env.mjs'

export const api = async (method, payload = {}, { signal } = {}) => {
  const token = cfg.botToken
  if (!token) throw new Error('BOT_TOKEN is not set. Add it in Netlify: Project configuration > Environment variables (scope: Functions).')
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
  const data = await res.json().catch(() => null)
  if (!data?.ok) {
    const err = new Error(`Telegram ${method} failed: ${data?.description || res.status}`)
    err.tgCode = data?.error_code
    err.tgDescription = data?.description
    // On start a bot may have a negative Star balance (orders and refunds paid earlier by the previous owner).
    err.tgParameters = data?.parameters
    throw err
  }
  return data.result
}

/** Sends one message. Returns false instead of throwing (for notifications that must not break the request). */
export async function sendMessageSafe(chatId, text, extra = {}) {
  try {
    return await api('sendMessage', { chat_id: chatId, text, ...extra })
  } catch (err) {
    console.warn('sendMessage failed', chatId, err.message)
    return null
  }
}

export async function notifyAdmins(text) {
  for (const id of cfg.adminIds) await sendMessageSafe(id, text)
}

/** Short answer for a button. When the same text does not change (e.g. "Loading…"), the edit gives an error; that is fine. */
export async function editMessageSafe(chatId, messageId, text, replyMarkup) {
  try {
    return await api('editMessageText', { chat_id: chatId, message_id: messageId, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) })
  } catch (err) {
    if (!/not modified/i.test(err.tgDescription || '')) console.warn('editMessageText failed', err.message)
    return null
  }
}

// inline keyboard helpers: [[[label, url|callbackData], ...], ...]
export const kb = (...rows) => ({
  inline_keyboard: rows.filter(r => r && r.length).map(row => row.map(([text, data]) =>
    typeof data === 'string' && /^(https?:|tg:)/.test(data)
      ? { text, url: data }
      : { text, callback_data: data })),
})

export function webAppButton(text, url) {
  return { text, web_app: { url } }
}

export const mainKeyboard = () => ({
  inline_keyboard: [
    cfg.webappUrl ? [{ text: '🛍 Open shop', web_app: { url: cfg.webappUrl } }] : [],
    [{ text: '📦 My orders', callback_data: 'u:orders' }, { text: '🆘 Support', callback_data: 'u:support' }],
  ].filter(r => r.length),
})

export const ticketKeyboard = (ticketId) => kb([['💬 Reply', `tk:${ticketId}`]])

export const answerCallback = (id, text, showAlert = false) =>
  api('answerCallbackQuery', { callback_query_id: id, ...(text ? { text: String(text).slice(0, 190), show_alert: showAlert } : {}) }).catch(() => null)

export const editMessage = (chatId, messageId, text, replyMarkup) =>
  api('editMessageText', { chat_id: chatId, message_id: messageId, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) }).catch(() => null)
