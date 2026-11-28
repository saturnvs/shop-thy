from functools import lru_cache
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    bot_token: str
    database_url: str
    webapp_url: str                       # public HTTPS URL of the Mini App
    admin_ids: str = ""                   # comma separated Telegram user IDs
    shop_name: str = "Shop - Thy"
    support_username: str = ""            # optional, without @
    media_dir: str = "/data/media"
    log_dir: str = "/data/logs"
    cors_origins: str = ""                # comma separated origins allowed to call /api (e.g. the Vercel Mini App)
    db_ssl: bool = False                  # true for managed Postgres reached over the internet (Neon, Supabase, Railway proxy)

    # Security
    init_data_max_age: int = 86400        # seconds Telegram initData stays valid
    order_ttl_minutes: int = 30           # unpaid orders expire after this
    orders_per_10min: int = 8             # anti-abuse rate limit per user
    protect_deliveries: bool = False      # protect_content on delivered files

    # Rewards
    points_per_star: float = 1.0
    checkin_points: int = 5
    loyalty_every_n_orders: int = 5
    loyalty_bonus_points: int = 50
    # Lucky wheel & referrals (all tunable from .env)
    spin_cost_points: int = 50           # price of an extra spin, in loyalty points
    bonus_spins_per_order: int = 1       # bonus spins granted after every paid order (0 = off)
    wheel_code_days: int = 14            # validity of discount codes won on the wheel
    referral_welcome_points: int = 20    # given to the invited user (0 = off)
    referral_reward_points: int = 100    # given to the referrer after the friend's first completed order
    referral_min_stars: int = 1          # minimum order size (in Stars) for a referral reward
    bot_username: str = ""               # optional; fetched from Telegram automatically if empty
    new_badge_days: int = 7

    @field_validator("database_url", mode="after")
    @classmethod
    def _normalize_database_url(cls, v: str) -> str:
        """Accept the URLs hosting providers hand out (postgres://…) and drop libpq-only params."""
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                v = "postgresql+asyncpg://" + v[len(prefix):]
                break
        parts = urlsplit(v)
        if parts.query:
            kept = [(k, val) for k, val in parse_qsl(parts.query, keep_blank_values=True)
                    if k not in {"sslmode", "ssl", "channel_binding"}]
            v = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(kept), parts.fragment))
        return v

    @property
    def cors_origin_list(self) -> list[str]:
        return [x.strip().rstrip("/") for x in self.cors_origins.split(",") if x.strip()]

    @property
    def admin_id_list(self) -> list[int]:
        return [int(x) for x in self.admin_ids.replace(" ", "").split(",") if x.strip().lstrip("-").isdigit()]


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]


settings = get_settings()


def asyncpg_connect_args() -> dict:
    """asyncpg needs ssl as a connect argument, not as a URL parameter."""
    return {"ssl": True} if settings.db_ssl else {}
