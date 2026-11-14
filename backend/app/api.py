"""REST API consumed by the Mini App. Every route (except media) requires verified Telegram initData."""
import html
import mimetypes
from pathlib import Path

from aiogram.types import LabeledPrice
from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .botinstance import bot, notify_admins
from .config import settings
from .db import get_db
from .models import (Category, Favorite, Order, PointsLedger, Product, PromoCode, Reward, Ticket, Transaction, User,
                     utcnow)
from .security import RateLimiter, validate_init_data
from .services import (LIVE, ShopError, create_order, daily_checkin, effective_price, is_new, redeem_reward,
                       resend_order, upsert_user, validate_promo)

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


def product_dto(p: Product, favs: set[int], owned: set[int]) -> dict:
    price, list_price, on_sale = effective_price(p)
    return dict(
        id=p.id, title=p.title, description=p.description, category_id=p.category_id,
        price=price, original_price=list_price if on_sale else None,
        discount_percent=round((1 - price / list_price) * 100) if on_sale else 0,
        is_new=is_new(p), on_sale=on_sale, media_type=p.media_type,
        media_url=f"/api/products/{p.id}/media?v={p.media_unique_id}" if p.media_file_id else None,
        favorite=p.id in favs, owned=p.id in owned)


async def _user_sets(db: AsyncSession, uid: int):
    favs = set((await db.scalars(select(Favorite.product_id).where(Favorite.user_id == uid))).all())
    owned = set((await db.scalars(select(Order.product_id).where(Order.user_id == uid, Order.status.in_(LIVE)))).all())
    return favs, owned


@router.get("/me")
async def me(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    n, spent = (await db.execute(select(func.count(Order.id), func.coalesce(func.sum(Order.price_paid), 0))
                                 .where(Order.user_id == user.id, Order.status.in_(LIVE)))).one()
    return dict(id=user.id, username=user.username, first_name=user.first_name, points=user.points,
                orders=n, spent=spent, shop_name=settings.shop_name, support_username=settings.support_username)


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
    favs, owned = await _user_sets(db, user.id)
    return [product_dto(p, favs, owned) for p in rows]


@router.get("/products/{pid}")
async def product(pid: int, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    p = await db.get(Product, pid)
    if not p or not p.active or p.deleted:
        raise HTTPException(404, "Product not found.")
    favs, owned = await _user_sets(db, user.id)
    return product_dto(p, favs, owned)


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


class PromoIn(BaseModel):
    product_id: int
    code: str = Field(max_length=40)


@router.post("/promo/check")
async def promo_check(body: PromoIn, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    p = await db.get(Product, body.product_id)
    if not p or not p.active or p.deleted:
        raise HTTPException(404, "Product not found.")
    price, _, _ = effective_price(p)
    try:
        pc, final = await validate_promo(db, body.code, user.id, p, price)
    except ShopError as e:
        raise HTTPException(400, str(e))
    return dict(percent=pc.percent, price=final)


class OrderIn(BaseModel):
    product_id: int
    promo_code: str | None = Field(default=None, max_length=40)


@router.post("/orders")
async def new_order(body: OrderIn, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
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
                 created_at=o.created_at.isoformat(), points=o.points_earned) for o, t in rows]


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
    favs, owned = await _user_sets(db, user.id)
    return [product_dto(p, favs, owned) for p in rows]


@router.post("/favorites/{pid}")
async def toggle_favorite(pid: int, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    fav = await db.get(Favorite, (user.id, pid))
    if fav:
        await db.delete(fav)
    elif await db.get(Product, pid):
        db.add(Favorite(user_id=user.id, product_id=pid))
    await db.commit()
    return {"favorite": not fav}


@router.get("/rewards")
async def rewards(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    items = await db.scalars(select(Reward).where(Reward.active).order_by(Reward.cost_points))
    ledger = await db.scalars(select(PointsLedger).where(PointsLedger.user_id == user.id)
                              .order_by(PointsLedger.id.desc()).limit(40))
    now = utcnow()
    codes = await db.scalars(select(PromoCode).where(PromoCode.owner_user_id == user.id, PromoCode.active,
                                                     PromoCode.uses < func.coalesce(PromoCode.max_uses, 1),
                                                     PromoCode.ends_at > now))
    return dict(
        points=user.points, points_per_star=settings.points_per_star,
        checkin_available=not (user.last_checkin and user.last_checkin.date() == now.date()),
        checkin_points=settings.checkin_points, loyalty_every=settings.loyalty_every_n_orders,
        loyalty_bonus=settings.loyalty_bonus_points,
        rewards=[dict(id=r.id, name=r.name, description=r.description, cost=r.cost_points, percent=r.percent) for r in items],
        ledger=[dict(delta=l.delta, reason=l.reason, at=l.created_at.isoformat()) for l in ledger],
        codes=[dict(code=c.code, percent=c.percent, expires=c.ends_at.isoformat()) for c in codes])


@router.post("/rewards/{rid}/redeem")
async def redeem(rid: int, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    try:
        code = await redeem_reward(db, user.id, rid)
    except ShopError as e:
        raise HTTPException(400, str(e))
    await db.commit()
    return {"code": code}


@router.post("/checkin")
async def checkin(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    try:
        pts = await daily_checkin(db, user.id)
    except ShopError as e:
        raise HTTPException(400, str(e))
    await db.commit()
    return {"points": pts}


@router.get("/transactions")
async def transactions(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    rows = await db.scalars(select(Transaction).where(Transaction.user_id == user.id)
                            .order_by(Transaction.id.desc()).limit(100))
    return [dict(id=t.id, kind=t.kind, amount=t.amount, order_id=t.order_id, at=t.created_at.isoformat()) for t in rows]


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
