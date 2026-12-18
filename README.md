# Shop - Thy · digital assets on Telegram

Telegram bot + Mini App (React/Tailwind) + FastAPI backend + PostgreSQL. **Nothing is free**: users tap *Get it free* and the bot sends the file to their chat. No prices, no Stars payments, no points.
The bot speaks **English**; the Mini App speaks **English (default), Russian and Portuguese** and ships **24 themes and 15 fonts**. Everything runs 24/7 in Docker with automatic restarts and backups.

```
Telegram ──► aiogram bot (polling) ─┐
Mini App (React, black/neon red) ──► FastAPI /api ─► PostgreSQL
                                     └─ Telegram Bot API (file delivery)
Caddy (HTTPS) ► app │ backup container (pg_dump every 6h)
```

## What is implemented

| Area | Details |
|---|---|
| Shop | Catalog, categories, search, product page, NEW badge, favorites |
| Profile | Telegram ID, downloads (re-send any file), favorites, support tickets, language / theme / font |
| Delivery | Atomic claim prevents double delivery; failed deliveries retried every minute |
| Admin (in the bot) | `/admin`: products (add/edit/enable/delete, media, file, delivery text), categories (order/rename/hide), downloads (search, re-send), users (lookup, ban), stats, support replies |
| Ops | Auto-restart, healthchecks, rotating logs (`/data/logs`), DB backups every 6 h (14 days kept), polling auto-recovery |

## 1. Create the bot (@BotFather)

1. `/newbot` → choose a name (`Shop - Thy`) and a username ending in `bot`. Copy the **token** → `BOT_TOKEN`.
2. `/setcommands` → paste:
   ```
   start - Open the shop
   orders - My downloads
   support - Contact support
   terms - Terms of service
   help - Help
   ```
3. Optional polish: `/setuserpic`, `/setdescription`, `/setabouttext`.
4. The Mini App menu button is set automatically by the app at startup. For a shareable direct link, also run `/newapp` and use your domain as the Web App URL.
5. Get your numeric Telegram ID from @userinfobot → `ADMIN_IDS`.

## 2. Deploy on a server (24/7)

Any Linux VPS (1 vCPU / 1 GB RAM is enough) with Docker + Docker Compose and ports 80/443 open.

```bash
# 1. DNS: create an A record  shop.example.com -> your server IP
# 2. Upload the project, then:
cp .env.example .env
nano .env                      # fill BOT_TOKEN, ADMIN_IDS, DOMAIN, POSTGRES_PASSWORD
docker compose up -d --build   # builds the Mini App, migrates the DB, starts everything
docker compose logs -f app     # you should see "Shop - Thy started" and get a "🟢 online" message from the bot
```
All services use `restart: unless-stopped`, so the shop comes back after crashes and server reboots (make sure Docker starts on boot: `sudo systemctl enable docker`).

## 2b. Host the Mini App on Vercel (optional)

The React Mini App is a static build, so it can live on Vercel. The FastAPI backend and the
bot **cannot** run there (long polling, PostgreSQL, persistent media) – keep them on the
server from §2 and let Vercel serve only the UI.

1. Import the repository in Vercel and deploy. `vercel.json` already runs the build from
   `frontend/` (`vite build` → `frontend/dist`) and rewrites every path to `/index.html`.
   Keep the project's **Root Directory empty** (the repo root) – pointing it at a
   subdirectory makes Vercel fail with “The specified Root Directory … does not exist”.
2. **Settings → Environment Variables** → `VITE_API_URL` = your backend’s public HTTPS URL
   (`https://shop.example.com`, no trailing slash, no `/api`), then redeploy. Without it the
   Mini App calls `/api` on its own origin, which is correct for the Docker deployment only.
3. On the server add `CORS_ORIGINS=https://your-shop.vercel.app` to `.env` and
   `docker compose up -d` – otherwise the browser blocks the cross-origin API calls.
4. Point `WEBAPP_URL` in `.env` (and the bot’s Web App URL in @BotFather → `/newapp`) at the
   Vercel domain so the Mini App opens from the bot.

## 2c. Deploy everything on Netlify (free, no server)

Netlify can host the whole shop: the static Mini App and a Node.js version of the backend
(`netlify/functions/` + `netlify/lib/`, a port of `backend/app`). The bot uses a Telegram
**webhook** instead of polling. The database is a free Postgres such as Neon (no card).

Steps:

1. **Database (Neon):** neon.com → New project → copy the connection string
   (`postgresql://…neon.tech/…?sslmode=require`). Open the SQL editor (or `psql`) and run
   `migrations/0004_netlify.sql` once. It creates the same tables as the Python migrations.
2. **Netlify site:** app.netlify.com → Add new site → Import an existing project →
   GitHub → `saturnvs/shop-thy`. `netlify.toml` already sets the build and functions.
3. **Environment variables** (Site configuration → Environment variables, scope **Functions**):

   | Name | Value |
   |---|---|
   | `BOT_TOKEN` | token from @BotFather (type it in Netlify, never in chat) |
   | `DATABASE_URL` | the Neon connection string |
   | `DB_SSL` | `true` (already the default) |
   | `WEBAPP_URL` | `https://<your-site>.netlify.app` (no trailing slash) |
   | `ADMIN_IDS` | `7745963289,5468592449` |
   | `SHOP_NAME`, `SUPPORT_USERNAME`, `POINTS_PER_STAR`, … | optional, see `.env.example` |

   Then **Deploys → Trigger deploy → Deploy site** (variables apply after a new deploy).
4. **One-time setup:** open `https://<your-site>.netlify.app/api/setup` in a browser. It sets the
   Telegram webhook (`/telegram/webhook`), the “Shop” menu button and the bot commands.
   The answer must show `"ok": true` and `"database_ok": true`.
5. **BotFather:** `/newapp` (or `/setmenubutton`) → Mini App URL = `https://<your-site>.netlify.app`.
6. Test: `/start` in the bot, open the shop, buy a product, check the admin ticket arrives.

Notes:
- No server is needed: `/api/*`, `/health` and `/telegram/webhook` are one Netlify Function (`api`).
- The webhook is protected by the bot token (Telegram sends it in `X-Telegram-Bot-Api-Secret-Token`).
- Admin panel (`/admin` in the bot) works the same; its waiting steps are stored in the `bot_state` table.
- Media previews are streamed from Telegram through `/api/products/<id>/media` (no disk storage needed).
- Netlify Free has 300 credits/month; a low-traffic shop fits easily. If credits run out the site pauses until next month.
- Deploy from a terminal instead: `NETLIFY_AUTH_TOKEN=… scripts/netlify_deploy.sh` (add `SET_ENV=1` to upload variables from `.env`).
- Local test of the Netlify code: `TEST_PG_URL=postgres://… node netlify/test/local.mjs` (uses a throw-away database).

## 3. Add your first products

Open the bot as an admin and send `/admin`.
1. **Categories → Add category**.
2. **Products → Add product** – a 6-step wizard: category, title, description, preview photo/video,price in telegram stars
4. Support tickets from customers arrive in your chat with a **Reply** button.

## 4. Test the full chain (do this before launch)

1. Create a product, open the Mini App from the bot with a normal account and tap pay and in the admin panel refund it.
2. You should get the file in the bot chat within seconds, and the item under Profile → Downloads.
Automated unit tests (initData signature, free downloads, rate limit): `cd backend && pip install -r requirements.txt && pytest`.

## 5. Operations

| Task | Command |
|---|---|
| Logs | `docker compose logs -f app` · files in volume `appdata:/data/logs` |
| Update | upload new code → `docker compose up -d --build` (migrations run automatically) |
| Backups | `./backups/shop_YYYYMMDD_HHMM.sql.gz` |
| Restore | `gunzip -c backups/FILE.sql.gz \| docker compose exec -T db psql -U $POSTGRES_USER $POSTGRES_DB` (on an empty DB) |
| Restart | `docker compose restart app` |

Copy `./backups` off the server regularly (rsync / object storage) – a backup on the same disk doesn't protect against disk loss.

## 6. Security notes

* Mini App requests carry Telegram `initData`, verified with HMAC-SHA256 using the bot token (max age 24 h).
* One download record per product per user; tapping again only re-sends the file.
* Rate limits on orders and support messages; ban switch in the admin panel; admin commands only for `ADMIN_IDS`.
* Secrets only in `.env` (never committed). The container runs as a non-root user.
* Respect the copyright of the assets you share and Telegram's Terms of Service.
* The old Stars payment code is still in `services.py` / `bot.py` but nothing in the Mini App or API can start a payment any more.

## 7. Local development

```bash
# backend (needs a local PostgreSQL)
cd backend && pip install -r requirements.txt
export BOT_TOKEN=... DATABASE_URL=postgresql+asyncpg://user:pw@localhost/shop WEBAPP_URL=https://<tunnel> ADMIN_IDS=<id>
alembic upgrade head && uvicorn app.main:app --reload
# frontend
cd frontend && npm install && npm run dev      # proxies /api to :8000
```
Telegram requires HTTPS for Mini Apps: expose the dev server with a tunnel (e.g. `cloudflared tunnel --url http://localhost:5173`) and use that URL as `WEBAPP_URL`.

## 8. Settings you can customize (`.env`)

`SHOP_NAME`, `SUPPORT_USERNAME`, `NEW_BADGE_DAYS`, `ORDERS_PER_10MIN` (free downloads per user per 10 min), `PROTECT_DELIVERIES`. 
### Mini App languages, themes & fonts

* Users switch language, theme and font from the **🎨 EN** button in the header or **Profile → Language, theme & font**.
  English is the default. The choice is saved on the device and in Telegram CloudStorage (follows the user to other devices).
* Languages: English, Русский, Português. All texts are in `frontend/src/i18n.ts`; server error messages
  are translated in the Mini App too. To add a language, add a dictionary there and an entry to `LANGS`.
* Themes (24): Neon Red (default), Cyber Blue, Toxic Green, Royal Gold, Sakura, Ultraviolet, Sunset, Lava, Ocean, Vaporwave,
  Matrix, Amber Terminal, Forest, Midnight, Dracula, Nord, Rose Gold, Monochrome, and light ones: Arctic, Paper, Coffee, Candy, Lavender, Mint.
  Colors are defined per theme in `frontend/src/index.css` (`[data-theme="…"]` blocks); to add one, copy a block,
  add its id to `frontend/src/themes.ts` and its name to `i18n.ts` (`theme_<id>`). Telegram's header color follows the theme.
* Fonts (15): Chakra Petch (default), Unbounded, Russo One, Pixelify Sans, Oswald, Comfortaa, Exo 2, Montserrat Alternates, Jura,
  JetBrains Mono, Playfair Display, Philosopher, Caveat, Lobster, System. Defined in `frontend/src/fonts.ts` + `[data-font="…"]` blocks
  in `index.css`; files load from Google Fonts only when chosen. All support Cyrillic (Chakra Petch titles fall back for Russian).

## 9. Known limits / next steps

* Bot conversation state (admin wizards) is kept in memory: a restart cancels a wizard in progress – just restart it.
* Migration `0001` is a snapshot of the v1 schema; use `alembic revision --autogenerate` for later changes.
* Single app instance (long polling). For several replicas, switch to webhooks.
* Telegram bots can download files up to 20 MB for previews; delivered files can be larger because they are re-sent by file_id.

## Loyalty points, Lucky Wheel, referrals and promo codes

* **Points**: earned on paid orders (`POINTS_PER_STAR`), loyalty bonus, wheel prizes and referrals. Every change is a row in `points_ledger`
  (unique per `kind` + `ref`, so a reward can't be granted twice) and a balance can never go below 0 (DB check + server validation).
* **Lucky Wheel** (tab *Wheel*): 1 free spin per UTC day, extra spins bought with points (`SPIN_COST_POINTS`) or granted after an order
  (`BONUS_SPINS_PER_ORDER`). The prize is drawn on the server with a CSPRNG; a retried request returns the same result. Prizes and
  probabilities (weights) are editable in `/admin -> Lucky Wheel`. Discount prizes create a personal single-use code (valid `WHEEL_CODE_DAYS`).
* **Referrals**: link `https://t.me/BOT_USERNAME?start=REF_<user id>`. Valid only for a brand-new user, never yourself, one referrer per user.
  The friend gets welcome points; the referrer is rewarded when the friend's **first order is completed** (marked done in `/admin`).
* **Promo codes** (tab *Promos*): codes created in `/admin -> Promo codes` are hidden from customers unless you add `public`
  (e.g. `VIP20 20 100 2026-12-31 - public peruser=1`) or press *Show in app*. Personal codes (wheel / rewards) always show to their owner.
* Database: run `alembic upgrade head` (migration `0003`, non-destructive; seeds the 8 default wheel prizes once).
