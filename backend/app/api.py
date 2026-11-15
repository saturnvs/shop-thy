"""REST API consumed by the Mini App. Every route (except media) requires verified Telegram initData."""
import html
import mimetypes
from pathlib import Path

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .botinstance import bot, notify_admins
from .config import settings
from .db import get_db
from .models import Category, Favorite, Order, Product, Ticket, User
from .security import RateLimiter, validate_init_data
from .services import LIVE, ShopError, claim_free, deliver_order, is_new, resend_order, upsert_user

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
    return dict(
        id=p.id, title=p.title, description=p.description, category_id=p.category_id,
        is_new=is_new(p), media_type=p.media_type,
        media_url=f"/api/products/{p.id}/media?v={p.media_unique_id}" if p.media_file_id else None,
        favorite=p.id in favs, owned=p.id in owned)


async def _user_sets(db: AsyncSession, uid: int):
    favs = set((await db.scalars(select(Favorite.product_id).where(Favorite.user_id == uid))).all())
    owned = set((await db.scalars(select(Order.product_id).where(Order.user_id == uid, Order.status.in_(LIVE)))).all())
    return favs, owned


@router.get("/me")
async def me(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    n = await db.scalar(select(func.count(Order.id)).where(Order.user_id == user.id, Order.status.in_(LIVE)))
    return dict(id=user.id, username=user.username, first_name=user.first_name,
                downloads=n or 0, shop_name=settings.shop_name, support_username=settings.support_username)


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


@router.post("/products/{pid}/get")
async def get_free(pid: int, user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    """Free download: sends the product's file to the user's bot chat. No payment involved."""
    if not order_limiter.hit(user.id):
        raise HTTPException(429, "Too many attempts. Please wait a few minutes.")
    try:
        order = await claim_free(db, user, pid)
    except ShopError as e:
        raise HTTPException(400, str(e))
    await db.commit()
    fail = HTTPException(502, "Couldn't send the file. Start the bot chat first, then try again.")
    if order.status == "paid":
        if not await deliver_order(bot, order.id):
            raise fail
    else:
        try:
            await resend_order(bot, db, user.id, order.id)
        except ShopError as e:
            raise HTTPException(400, str(e))
        except Exception:
            raise fail
    return dict(order_id=order.id, delivered=True)


@router.get("/orders")
async def my_orders(user: User = Depends(auth), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Order, Product.title).join(Product, Product.id == Order.product_id)
                             .where(Order.user_id == user.id, Order.status != "expired")
                             .order_by(Order.id.desc()).limit(100))).all()
    return [dict(id=o.id, product_id=o.product_id, title=t, status=o.status,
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
