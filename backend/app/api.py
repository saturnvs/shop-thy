"""REST API consumed by the Mini App. Every route (except media) requires verified Telegram initData."""
import html
import mimetypes
from pathlib import Path

from aiogram.types import LabeledPrice
from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .botinstance import bot, notify_admins
from .config import settings
from .db import get_db
from . import loyalty
from .models import Category, Favorite, Order, PointsLedger, Product, Reward, Ticket, User
from .rules import referral_link
from .security import RateLimiter, validate_init_data
from .services import (LIVE, ShopError, availability, create_order, effective_price, is_new, resend_order, units_taken,
                       redeem_reward, upsert_user, validate_promo)

router = APIRouter(prefix="/api")
order_limiter = RateLimiter(settings.orders_per_10min, 600)
support_limiter = RateLimiter(5, 3600)


async def auth(authorization: str = Header(default=""), db: AsyncSession = Depends(get_db)) -> User:
    if not authorization.startswith("tma "):
        raise HTTPException(401, "Open this app from Telegram.")
    try:
        data = validate_init_data(authorization[4:], settings.bot_token, settings.init_data_max_age)
    except Exception:
        raise HTTPException(401, "Invalid Telegram session. Reopen the app.")
    user = await upsert_user(db, data)
    await db.commit()
    if user.is_banned:
        raise HTTPException(403, "Your account is suspended.")
    return user


def product_dto(p: Product, favs: set[int], owned: dict[int, str], taken: int = 0) -> dict:
    price, list_price, on_sale = effective_price(p)
    state, left = availability(p, taken)
    return dict(
        id=p.id, title=p.title, description=p.description, category_id=p.category_id,
        price=price, original_price=list_price if on_sale else None,
        discount_percent=round((1 - price / list_price) * 100) if on_sale and list_price else 0, on_sale=on_sale,
        is_new=is_new(p), media_type=p.media_type, deliverable=bool(p.file_id or p.delivery_text),
        media_url=f"/api/products/{p.id}/media?v={p.media_unique_id}" if p.media_file_id else None,
        favorite=p.id in favs, owned=p.id in owned, order_status=owned.get(p.id),
        availability=state, stock_left=left,
        available_from=p.available_from.isoformat() if p.available_from else None,
        available_until=p.available_until.isoformat() if p.available_until else None)


async def _dtos(db: AsyncSession, rows, uid: int) -> list[dict]:
    favs, owned = await _user_sets(db, uid)
    taken = await units_taken(db, [p.id for p in rows if p.stock is not None])
    return [product_dto(p, favs, owned, taken.get(p.id, 0)) for p in rows]


async def _user_sets(db: AsyncSession, uid: int):
    favs = set((await db.scalars(select(Favorite.product_id).where(Favorite.user_id == uid))).all())
    rows = (await db.execute(select(Order.product_id, Order.status).where(Order.user_id == uid, Order.status.in_(LIVE))
                             .order_by(Order.id))).all()
    owned = {pid: status for pid, status in rows}  # latest order wins
    return favs, owned


@router.get("/me")
async def me(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    n = await db.scalar(select(func.count(Order.id)).where(Order.user_id == user.id, Order.status.in_(LIVE)))
    return dict(id=user.id, username=user.username, first_name=user.first_name,
                downloads=n or 0, points=user.points, shop_name=settings.shop_name, support_username=settings.support_username)


@router.get("/categories")
async def categories(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    rows = await db.scalars(select(Category).where(Category.active).order_by(Category.position, Category.id))
    return [dict(id=c.id, name=c.name) for c in rows]


@router.get("/products")
async def products(category: int | None = None, q: str | None = None, user: User = Depends(auth),
                   db: AsyncSession = Depends(get_db)):
    stmt = select(Product).where(Product.active, ~Product.deleted)
    if category:
        stmt = stmt.where(Product.category_id == category)
    if q:
        stmt = stmt.where(Product.title.ilike(f"%{q.strip()[:60]}%"))
    rows = (await db.scalars(stmt.order_by(Product.created_at.desc()).limit(200))).all()
    return await _dtos(db, rows, user.id)


@router.get("/products/{pid}")
async def product(pid: int, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    p = await db.get(Product, pid)
    if not p or not p.active or p.deleted:
        raise HTTPException(404, "Product not found.")
    return (await _dtos(db, [p], user.id))[0]


@router.get("/products/{pid}/media")
async def media(pid: int, db: AsyncSession = Depends(get_db)):
    """Preview media only (public catalog content). Deliverable files are never served over HTTP."""
    p = await db.get(Product, pid)
    if not p or p.deleted or not p.media_file_id:
        raise HTTPException(404)
    path = Path(settings.media_dir) / (p.media_unique_id or str(p.id))
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        await bot.download(p.media_file_id, destination=path)
    mime = "video/mp4" if p.media_type == "video" else (mimetypes.guess_type(p.file_name or "")[0] or "image/jpeg")
    return FileResponse(path, media_type=mime, headers={"Cache-Control": "public, max-age=604800"})


class OrderIn(BaseModel):
    product_id: int
    promo_code: str | None = Field(default=None, max_length=40)


@router.post("/orders")
async def new_order(body: OrderIn, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    """Creates an order with a server-side price and returns a Telegram Stars invoice link."""
    if not order_limiter.hit(user.id):
        raise HTTPException(429, "Too many attempts. Please wait a few minutes.")
    try:
        order, p = await create_order(db, user, body.product_id, body.promo_code)
    except ShopError as e:
        raise HTTPException(400, str(e))
    await db.commit()
    link = await bot.create_invoice_link(
        title=p.title[:32], description=(p.description or p.title)[:255], payload=f"order:{order.id}",
        currency="XTR", prices=[LabeledPrice(label=p.title[:32], amount=order.price_paid)])
    return dict(order_id=order.id, invoice_link=link, price=order.price_paid)


@router.get("/orders")
async def my_orders(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Order, Product.title).join(Product, Product.id == Order.product_id)
                             .where(Order.user_id == user.id, Order.status != "expired")
                             .order_by(Order.id.desc()).limit(100))).all()
    return [dict(id=o.id, product_id=o.product_id, title=t, price=o.price_paid, status=o.status,
                 created_at=o.created_at.isoformat()) for o, t in rows]


@router.get("/orders/{oid}")
async def order_status(oid: int, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    o = await db.get(Order, oid)
    if not o or o.user_id != user.id:
        raise HTTPException(404)
    return dict(id=o.id, status=o.status)


@router.post("/orders/{oid}/resend")
async def resend(oid: int, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    try:
        await resend_order(bot, db, user.id, oid)
    except ShopError as e:
        raise HTTPException(400, str(e))
    except Exception:
        raise HTTPException(502, "Couldn't send the file. Start the bot chat first, then try again.")
    return {"ok": True}


@router.get("/favorites")
async def favorites(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    rows = (await db.scalars(select(Product).join(Favorite, Favorite.product_id == Product.id)
                             .where(Favorite.user_id == user.id, Product.active, ~Product.deleted))).all()
    return await _dtos(db, rows, user.id)


@router.post("/favorites/{pid}")
async def toggle_favorite(pid: int, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    fav = await db.get(Favorite, (user.id, pid))
    if fav:
        await db.delete(fav)
    elif await db.get(Product, pid):
        db.add(Favorite(user_id=user.id, product_id=pid))
    await db.commit()
    return {"favorite": not fav}


class SupportIn(BaseModel):
    message: str = Field(min_length=3, max_length=1500)


@router.post("/support")
async def support(body: SupportIn, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    if not support_limiter.hit(user.id):
        raise HTTPException(429, "Too many messages. Please wait.")
    t = Ticket(user_id=user.id, message=body.message)
    db.add(t)
    await db.commit()
    from .bot import ticket_keyboard  # local import avoids a cycle
    for aid in settings.admin_id_list:
        try:
            await bot.send_message(aid, f"🆘 <b>Ticket #{t.id}</b> from {user.id} (@{user.username or '-'})\n\n"
                                        f"{html.escape(body.message)}", reply_markup=ticket_keyboard(t.id))
        except Exception:
            pass
    return {"ticket": t.id}


# ====================== loyalty points, Lucky Wheel, referrals, promo codes ======================
loyalty_limiter = RateLimiter(30, 60)
RequestId = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class RequestIn(BaseModel):
    request_id: str = RequestId   # client-generated UUID: a retried request can never be applied twice


async def _commit_or_400(db: AsyncSession, work):
    """Runs one loyalty operation as a single transaction."""
    try:
        result = await work()
        await db.commit()
        return result
    except ShopError as e:
        await db.rollback()
        raise HTTPException(400, str(e))
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Something went wrong. Please try again.")


@router.get("/points")
async def points(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    rows = await db.scalars(select(PointsLedger).where(PointsLedger.user_id == user.id).order_by(PointsLedger.id.desc()).limit(100))
    return dict(balance=user.points, per_star=settings.points_per_star, bonus_spins=settings.bonus_spins_per_order,
                history=[dict(delta=r.delta, kind=r.kind, reason=r.reason, ref=r.ref, balance=r.balance_after, at=r.created_at.isoformat()) for r in rows])


@router.get("/rewards")
async def rewards(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    items = await db.scalars(select(Reward).where(Reward.active).order_by(Reward.cost_points))
    return dict(balance=user.points, rewards=[dict(id=r.id, name=r.name, description=r.description, cost=r.cost_points, percent=r.percent) for r in items])


@router.post("/rewards/{rid}/redeem")
async def redeem(rid: int, body: RequestIn, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    if not loyalty_limiter.hit(user.id):
        raise HTTPException(429, "Too many attempts. Please wait a few minutes.")
    code = await _commit_or_400(db, lambda: redeem_reward(db, user.id, rid, body.request_id))
    return dict(code=code)


@router.get("/wheel")
async def wheel(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    return await loyalty.wheel_state(db, user)


@router.post("/wheel/spin")
async def wheel_spin(body: RequestIn, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    if not loyalty_limiter.hit(user.id):
        raise HTTPException(429, "Too many attempts. Please wait a few minutes.")
    return await _commit_or_400(db, lambda: loyalty.spin(db, user.id, body.request_id))


@router.post("/wheel/buy-spin")
async def wheel_buy(body: RequestIn, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    if not loyalty_limiter.hit(user.id):
        raise HTTPException(429, "Too many attempts. Please wait a few minutes.")
    return await _commit_or_400(db, lambda: loyalty.buy_spin(db, user.id, body.request_id))


_bot_username: str | None = None


async def _username() -> str:
    global _bot_username
    if settings.bot_username:
        return settings.bot_username
    if not _bot_username:
        _bot_username = (await bot.get_me()).username or ""
    return _bot_username


@router.get("/referral")
async def referral(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    stats = await loyalty.referral_stats(db, user.id)
    return dict(link=referral_link(await _username(), user.id), **stats)


@router.get("/promos")
async def promos(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    return await loyalty.promos_for_user(db, user.id)


class PromoCheckIn(BaseModel):
    product_id: int
    code: str = Field(max_length=40)


@router.post("/promo/check")
async def promo_check(body: PromoCheckIn, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    p = await db.get(Product, body.product_id)
    if not p or not p.active or p.deleted:
        raise HTTPException(404, "Product not found.")
    price, _, _ = effective_price(p)
    try:
        pc, final = await validate_promo(db, body.code, user.id, p, price)
    except ShopError as e:
        raise HTTPException(400, str(e))
    return dict(percent=pc.percent, price=final)
