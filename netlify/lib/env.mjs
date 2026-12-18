// Settings for the Netlify Functions backend (Node.js port of backend/app).
// Variables are read at runtime; Netlify only gives a function the variables whose scope includes "Functions".

const e = globalThis.Netlify?.env
export const env = (name, fallback = '') => e ? (e.get(name) ?? fallback) : (process.env[name] ?? fallback)

const num = (name, def) => {
  const v = Number(env(name))
  return env(name) !== '' && Number.isFinite(v) ? v : def
}
const bool = (name, def = false) => (['1', 'true', 'yes', 'on'].includes(env(name).trim().toLowerCase()) || (env(name) === '' && def))

export const cfg = {
  get botToken() { return env('BOT_TOKEN') },
  get initDataMaxAge() { return num('INIT_DATA_MAX_AGE', 86400) },
  get ordersPer10Min() { return num('ORDERS_PER_10MIN', 8) },
  get orderTtlMinutes() { return num('ORDER_TTL_MINUTES', 30) },
  get webappUrl() { return env('WEBAPP_URL').trim() },
  get databaseUrl() { return env('DATABASE_URL').trim() },
  get dbSsl() { return bool('DB_SSL', true) },
  get shopName() { return env('SHOP_NAME', 'Shop - Thy') },
  get supportUsername() { return env('SUPPORT_USERNAME') },
  get adminIds() { return env('ADMIN_IDS').split(',').map(s => s.trim()).filter(s => /^-?\d+$/.test(s)).map(Number) },

  // rewards
  get pointsPerStar() { return num('POINTS_PER_STAR', 1) },
  get checkinPoints() { return num('CHECKIN_POINTS', 5) },
  get loyaltyEveryN() { return num('LOYALTY_EVERY_N_ORDERS', 5) },
  get loyaltyBonusPoints() { return num('LOYALTY_BONUS_POINTS', 50) },
  get newBadgeDays() { return num('NEW_BADGE_DAYS', 7) },
  get spinCost() { return num('SPIN_COST_POINTS', 50) },
  get bonusSpinsPerOrder() { return num('BONUS_SPINS_PER_ORDER', 1) },
  get wheelCodeDays() { return num('WHEEL_CODE_DAYS', 14) },
  get referralWelcomePoints() { return num('REFERRAL_WELCOME_POINTS', 20) },
  get referralRewardPoints() { return num('REFERRAL_REWARD_POINTS', 100) },
  get referralMinStars() { return num('REFERRAL_MIN_STARS', 1) },
  get botUsername() { return env('BOT_USERNAME').trim() },
  get protectDeliveries() { return bool('PROTECT_DELIVERIES', false) },
}
