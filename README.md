# Shop - Thy · Telegram Stars digital shop

Telegram bot + Mini App (React/Tailwind) + FastAPI backend + PostgreSQL. Payments are **Telegram Stars (XTR) only**.
The bot and Mini App speak **English**. Everything runs 24/7 in Docker with automatic restarts and backups.

```
Telegram ──► aiogram bot (polling) ─┐
Mini App (React, black/neon red) ──► FastAPI /api ─► PostgreSQL
                                     └─ Telegram Bot API (invoices, delivery, refunds)
Caddy (HTTPS) ► app │ backup container (pg_dump every 6h)
```

## What is implemented

| Area | Details |
|---|---|
| Shop | Catalog, categories, search, product page, NEW / SALE badges, strikethrough price, favorites, promo code field |
| Rewards | Points per ⭐ spent, daily check-in, loyalty bonus every N orders, redeemable offers → personal single-use discount codes, points history |
| Profile | Telegram ID, orders, re-download of purchased files (sent by the bot), favorites, points, transactions, support tickets |
| Payments | Server-side price calculation, Stars invoice link, `pre_checkout_query` validation, `successful_payment` confirmation, transaction log, refunds, duplicate protection |
| Delivery | Automatic after confirmed payment; atomic claim prevents double delivery; failed deliveries retried every minute |
| Admin (in the bot) | `/admin`: products (add/edit/enable/delete, media, file, delivery text, sale), categories (order/rename/hide), promo codes, rewards, orders (search, refund, re-send), users (lookup, ban), stats, support replies |
| Ops | Auto-restart, healthchecks, rotating logs (`/data/logs`), DB backups every 6 h (14 days kept), polling auto-recovery |

## 1. Create the bot (@BotFather)

1. `/newbot` → choose a name (`Shop - Thy`) and a username ending in `bot`. Copy the **token** → `BOT_TOKEN`.
2. `/setcommands` → paste:
   ```
   start - Open the shop
   orders - My orders
   support - Contact support
   paysupport - Payment help
   terms - Terms of service
   help - Help
   ```
   (`/paysupport` and `/terms` are required by Telegram for bots that take payments.)
3. Optional polish: `/setuserpic`, `/setdescription`, `/setabouttext`.
4. No payment provider is needed: Stars invoices use an empty provider token.
5. The Mini App menu button is set automatically by the app at startup. For a shareable direct link, also run `/newapp` and use your domain as the Web App URL.
6. Get your numeric Telegram ID from @userinfobot → `ADMIN_IDS`.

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

Until step 2 is done the deployment answers `/api/*` with a JSON 503 from
`api/[...path].js`, so the Mini App explains that the API is missing instead of
showing a JSON parse error.

## 3. Add your first products

Open the bot as an admin and send `/admin`.
1. **Categories → Add category**.
2. **Products → Add product** – a 7-step wizard: category, title, description, price (⭐), preview photo/video, the **file to deliver** (send as *File/Document*), optional delivery text (licence key, link…). A product needs a file or a delivery text.
3. **Set sale** on a product: `20%` · `150` · `20% 7` (7 days) · `20% 2026-12-01 2026-12-31`.
4. **Promo codes**: `CODE PERCENT [MAX_USES] [END] [START]`, e.g. `BLACKFRIDAY 30 100 2026-12-01`. Use `-` to skip a value.
5. **Rewards**: `NAME | COST_POINTS | PERCENT | DESCRIPTION`, e.g. `10% off | 100 | 10 | Valid 30 days`.
6. **Orders**: open an order to refund (Stars returned by Telegram) or re-send the delivery. **Users**: lookup by ID/@username, ban abusive accounts.
7. Support tickets from customers arrive in your chat with a **Reply** button.

Deliverable files are stored on Telegram's servers and sent by file_id; they are **never exposed through a public URL**.

## 4. Test the full chain (do this before launch)

1. Create a product at ⭐ 1, open the Mini App from the bot with a normal account and buy it.
2. You should get the file within seconds, a "💰 New sale" admin message, points in Rewards, and the order in Profile.
3. In `/admin → Orders` refund it; the Stars return to the buyer.
Automated unit tests (initData signature, pricing, rate limit): `cd backend && pip install -r requirements.txt && pytest`.

## 5. Operations

| Task | Command |
|---|---|
| Logs | `docker compose logs -f app` · files in volume `appdata:/data/logs` |
| Update | upload new code → `docker compose up -d --build` (migrations run automatically) |
| Backups | `./backups/shop_YYYYMMDD_HHMM.sql.gz` |
| Restore | `gunzip -c backups/FILE.sql.gz \| docker compose exec -T db psql -U $POSTGRES_USER $POSTGRES_DB` (on an empty DB) |
| Restart | `docker compose restart app` |

Copy `./backups` off the server regularly (rsync / object storage) – a backup on the same disk doesn't protect against disk loss.

## 6. Payment, security and compliance notes

* Prices are **always computed on the server**; the frontend only sends a product id and an optional code.
* Mini App requests carry Telegram `initData`, verified with HMAC-SHA256 using the bot token (max age 24 h).
* `pre_checkout_query` re-checks owner, amount, currency (`XTR`), order status, TTL (30 min), product availability and promo limits.
* `charge_id` is unique; repeated webhook/payment events are ignored; a payment that cannot be matched to a valid order is **refunded automatically**.
* One live order per product per user: users cannot buy something they already own.
* Rate limits on orders and support messages; ban switch in the admin panel; admin commands only for `ADMIN_IDS`.
* Secrets only in `.env` (never committed). The container runs as a non-root user.
* Telegram rules: digital goods and services sold inside bots must be paid in Stars. Don't sell anything prohibited by Telegram's Terms, and respect copyright of the assets you sell. Stars you earn can be withdrawn through Telegram's official channels after their holding period (see Telegram's Stars documentation).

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

`SHOP_NAME`, `SUPPORT_USERNAME`, `POINTS_PER_STAR`, `CHECKIN_POINTS`, `LOYALTY_EVERY_N_ORDERS`, `LOYALTY_BONUS_POINTS`, `NEW_BADGE_DAYS`, `ORDER_TTL_MINUTES`, `ORDERS_PER_10MIN`, `PROTECT_DELIVERIES`. Colors live in `frontend/tailwind.config.js` and `frontend/src/index.css`.

## 9. Known limits / next steps

* Bot conversation state (admin wizards) is kept in memory: a restart cancels a wizard in progress – just restart it.
* Migration `0001` is a snapshot of the v1 schema; use `alembic revision --autogenerate` for later changes.
* Single app instance (long polling). For several replicas, switch to webhooks.
* Telegram bots can download files up to 20 MB for previews; delivered files can be larger because they are re-sent by file_id.
