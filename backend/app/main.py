import asyncio
import logging
import logging.handlers
import os
from contextlib import asynccontextmanager
from datetime import timedelta
from pathlib import Path

from aiogram.types import MenuButtonWebApp, WebAppInfo
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select, text, update

from .api import router as api_router
from .bot import dp
from .botinstance import bot, notify_admins
from .config import settings
from .db import Session
from .models import Order, utcnow
from .services import deliver_order


def setup_logging():
    Path(settings.log_dir).mkdir(parents=True, exist_ok=True)
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    handlers = [logging.StreamHandler(),
                logging.handlers.RotatingFileHandler(Path(settings.log_dir) / "shop.log", maxBytes=5_000_000, backupCount=5)]
    for h in handlers:
        h.setFormatter(fmt)
    logging.basicConfig(level=logging.INFO, handlers=handlers)


log = logging.getLogger("main")


async def run_polling():
    """Keeps the bot alive: a crash or a redeploy conflict restarts polling.

    During a rolling redeploy the old and new container both long-poll, and
    Telegram terminates one of them with a TelegramConflictError. aiogram then
    stops polling and returns normally, so returning here would leave the bot
    deaf until the next restart.
    """
    while True:
        try:
            await dp.start_polling(bot, handle_signals=False)
            log.warning("Polling stopped, restarting in 5s")
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("Polling crashed, restarting in 5s")
        await asyncio.sleep(5)


async def maintenance_loop():
    """Every minute: retry stuck deliveries, expire unpaid orders."""
    while True:
        try:
            async with Session() as s:
                await s.execute(update(Order).where(Order.status == "pending",
                                                    Order.created_at < utcnow() - timedelta(minutes=settings.order_ttl_minutes))
                                .values(status="expired"))
                ids = list(await s.scalars(select(Order.id).where(Order.status == "paid",
                                                                  Order.paid_at < utcnow() - timedelta(seconds=20))))
                await s.commit()
            for oid in ids:
                if not await deliver_order(bot, oid):
                    log.warning("Retry delivery failed for order %s", oid)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("maintenance loop error")
        await asyncio.sleep(60)


@asynccontextmanager
async def lifespan(app: FastAPI):
    setup_logging()
    async with Session() as s:  # orders interrupted mid-delivery by a restart go back to the queue
        await s.execute(update(Order).where(Order.status == "delivering").values(status="paid"))
        await s.commit()
    await bot.delete_webhook(drop_pending_updates=False)
    await bot.set_chat_menu_button(menu_button=MenuButtonWebApp(text="Shop", web_app=WebAppInfo(url=settings.webapp_url)))
    tasks = [asyncio.create_task(run_polling()), asyncio.create_task(maintenance_loop())]
    log.info("%s started", settings.shop_name)
    await notify_admins(f"🟢 {settings.shop_name} is online.")
    yield
    for t in tasks:
        t.cancel()
    await bot.session.close()


app = FastAPI(title=settings.shop_name, lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
if settings.cors_origin_list:  # only needed when the Mini App is hosted on another origin (e.g. Vercel)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
        max_age=86400,
    )
app.include_router(api_router)


@app.get("/health")
async def health():
    try:
        async with Session() as s:
            await s.execute(text("select 1"))
        return {"ok": True}
    except Exception:
        return JSONResponse({"ok": False}, status_code=503)


STATIC = Path(__file__).resolve().parent.parent / "static"
if STATIC.exists():
    app.mount("/assets", StaticFiles(directory=STATIC / "assets"), name="assets")

    @app.get("/{path:path}")
    async def spa(path: str):
        f = (STATIC / path).resolve()
        if path and f.is_file() and STATIC in f.parents:
            return FileResponse(f)
        return FileResponse(STATIC / "index.html")
