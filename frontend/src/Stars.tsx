import { useEffect, useState } from 'react'
import { api, tg } from './api'
import { Key } from './i18n'
import { usePrefs } from './prefs'
import { Sheet } from './ui'

/* "How to get Stars": the shop takes Telegram Stars (⭐). This sheet shows how a buyer gets Stars and how the
   payment reaches the bot, where the bot owner takes the Stars out as money (Fragment / TON). */

/** "Get Stars" opens Telegram's own Stars screen; other builds (or a plain browser) open @PremiumBot. */
async function openStarsScreen() {
  try {
    if (tg?.openStarsBalance && tg.isVersionAtLeast?.('7.6')) { tg.openStarsBalance(); return }
  } catch { /* older client */ }
  const url = 'https://t.me/PremiumBot'
  if (tg?.openTelegramLink) tg.openTelegramLink(url); else window.open(url, '_blank', 'noopener')
}

/** Small banner at the top of the Shop page. Opens the guide. */
export function StarsBanner({ onOpen }: { onOpen: () => void }) {
  const { t } = usePrefs()
  return (
    <button type="button" className="btn-ghost stars-btn" onClick={onOpen}>
      <span>⭐ {t('stars_get')}</span>
      <span aria-hidden>›</span>
    </button>
  )
}

/** The guide itself. Admin steps are shown only to admin IDs (the server says who is an admin). */
export default function StarsGuide({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = usePrefs()
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => {
    if (!open) return
    api<{ is_admin?: boolean }>('/me').then((m) => setIsAdmin(!!m.is_admin)).catch(() => undefined)
  }, [open])
  return (
    <Sheet open={open} onClose={onClose} title={t('stars_title')}>
      <ol className="stars-steps">
        {(['stars_step1', 'stars_step2', 'stars_step3', 'stars_step4', 'stars_step5'] as Key[]).map((k) => <li key={k}>{t(k)}</li>)}
      </ol>
      <button type="button" className="btn mt-4 w-full" onClick={openStarsScreen}>⭐ {t('stars_get')}</button>
      {isAdmin && (
        <div className="stars-admin">
          <h4>{t('stars_admin_title')}</h4>
          <ul>
            {[1, 2, 3, 4, 5].map((n) => <li key={n}>{t(('stars_admin' + n) as Key)}</li>)}

          </ul>
        </div>
      )}
    </Sheet>
  )
}
