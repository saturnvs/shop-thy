from functools import lru_cache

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
    new_badge_days: int = 7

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
