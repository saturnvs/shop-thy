#!/usr/bin/env bash
# Build and deploy the whole shop to Netlify: the Mini App (frontend) and the functions (API + bot webhook).
# Needs NETLIFY_AUTH_TOKEN: Freebuff -> Settings -> Project settings -> Secrets (or set it in your shell).
# Usage: scripts/netlify_deploy.sh [site-id-or-name]
#   no argument  -> reuse scripts/.netlify-site, else create a new site
#   site id/name -> deploy to that site
# Optional: pass SET_ENV=1 to also upload the variables from your shell / .env to the site (see ENV_KEYS).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SITE_FILE="$ROOT/scripts/.netlify-site"
CLI="npx --yes netlify-cli@latest"

if [ -z "${NETLIFY_AUTH_TOKEN:-}" ]; then
  echo "NETLIFY_AUTH_TOKEN is not set." >&2
  echo "Create a token at https://app.netlify.com/user/applications#personal-access-tokens" >&2
  echo "and save it in Freebuff under Settings -> Project settings -> Secrets." >&2
  exit 1
fi
if [ -f "$ROOT/.env" ]; then set -a; . "$ROOT/.env"; set +a; fi  # local only, never committed

SITE="${1:-}"
if [ -z "$SITE" ] && [ -f "$SITE_FILE" ]; then SITE="$(tr -d '[:space:]' < "$SITE_FILE")"; fi

cd "$ROOT"
npm ci --no-audit --no-fund >/dev/null 2>&1 || npm install --no-audit --no-fund   # pg for the functions

if [ -z "$SITE" ]; then
  echo "== Creating a Netlify site"
  SITE="$($CLI sites:create --name "shop-thy-$(date +%s | tail -c 5)" --manual --disable-linking --json 2>/dev/null \
        | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d.get("site_id") or d.get("id") or "")' || true)"
  if [ -z "$SITE" ]; then SITE="$($CLI sites:create --manual --disable-linking --json | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d.get("site_id") or d.get("id"))')"; fi
  echo "$SITE" > "$SITE_FILE"
fi
echo "== Site: $SITE"

if [ "${SET_ENV:-0}" = "1" ]; then
  # Variables the functions read: scope "functions". WEBAPP_URL defaults to the site URL.
  export NETLIFY_SITE_ID="$SITE"
  URL="$($CLI api getSite --data "{\"site_id\":\"$SITE\"}" 2>/dev/null | python3 -c 'import sys,json; print(json.load(sys.stdin).get("ssl_url",""))' || true)"
  : "${WEBAPP_URL:=${URL%/}}"
  for key in BOT_TOKEN DATABASE_URL DB_SSL WEBAPP_URL ADMIN_IDS SHOP_NAME SUPPORT_USERNAME; do
    val="${!key:-}"
    [ -z "$val" ] && continue
    case "$key" in
      BOT_TOKEN|DATABASE_URL) $CLI env:set "$key" "$val" --scope functions >/dev/null ;;
      *) $CLI env:set "$key" "$val" --scope functions --scope builds --scope post-processing >/dev/null ;;
    esac
    echo "   set $key"
  done
fi

echo "== Build + deploy (functions are bundled by Netlify)"
export NETLIFY_SITE_ID="$SITE"
$CLI deploy --build --prod --site "$SITE" --message "shop-thy $(date -u +%FT%TZ)"
echo
echo "Open the site, then run one-time setup (sets the Telegram webhook + menu button):"
echo "  curl ${WEBAPP_URL:-https://<your-site>.netlify.app}/api/setup"
