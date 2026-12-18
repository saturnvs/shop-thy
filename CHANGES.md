# Changes in this update

New files
- backend/app/loyalty.py, backend/app/rules.py, backend/migrations/versions/0003_loyalty.py, backend/tests/test_rules.py
- frontend/src/pages/Wheel.tsx, pages/Promos.tsx, LoyaltyPanel.tsx, loyalty.css, background.css
- frontend/public/brand/cosmic-chrome.webp (+ .jpg)

Modified files (merge by hand if you changed them)
- backend/app: models.py, services.py, api.py, bot.py (/start REF_), admin.py (menu + Lucky Wheel + promo options), config.py
- frontend/src: App.tsx (4 tabs), api.ts (types), i18n.ts (EN/RU/PT keys), brand.ts (backgroundImage), Background.tsx,
  ui.tsx (2 icons), pages/Profile.tsx (loyalty panel), pages/Product.tsx (promo field)
- .env.example, README.md

# Netlify version (Node.js backend)
New files
- netlify/functions/api.mjs: one Netlify Function for /api/*, /health, /telegram/webhook, /api/setup
- netlify/lib/*.mjs: Node.js port of backend/app (api, shop, loyalty, bot, admin, Telegram, Postgres)
- migrations/0004_netlify.sql: schema for a fresh Postgres (Neon, Supabase) + bot_state table
- netlify/test/local.mjs: local end-to-end test with a fake Telegram API
- scripts/netlify_deploy.sh: build + deploy with the Netlify CLI
Modified
- netlify.toml: root build (frontend) + functions from netlify/functions (Node 24)
- package.json: pg dependency for the functions
- README.md: section 2c "Deploy everything on Netlify"
