"""Business logic: pricing, promos, orders, payments, delivery, refunds, rewards, stats."""
import html
import logging
import secrets
from datetime import timedelta

from aiogram import Bot
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .config import settings
from .db import Session
from .rules import apply_delta
from .models import (Category, Order, PointsLedger, Product, PromoCode, Reward, Transaction, User, utcnow)

log = logging.getLogger("shop")
LIVE = ("paid", "delivering", "delivered")


class ShopError(Exception):
    """Error whose message is safe to show to the customer."""


# ---------- pricing ----------
def effective_price(p: Product, now=None) -> tuple[int, int, bool]:
    """Returns (price_to_pay, list_price, on_sale). Prices never come from the client."""
    now = now or utcnow()
    if (p.sale_price is not None and p.sale_price < p.price
            and (p.sale_starts_at is None or p.sale_starts_at <= now)
            and (p.sale_ends_at is None or now <= p.sale_ends_at)):
        return p.sale_price, p.price, True
    return p.price, p.price, False


def availability(p: Product, taken: int = 0, now=None) -> tuple[str, int | None]:
    """('ok'|'soon'|'ended'|'sold_out', units_left). Everything is unlimited unless a stock or dates are set."""
    now = now or utcnow()
    left = None if p.stock is None else max(0, p.stock - taken)
    if p.available_from and now < p.available_from:
        return "soon", left
    if p.available_until and now > p.available_until:
        return "ended", left
    if left is not None and left <= 0:
        return "sold_out", left
    return "ok", left


async def units_taken(s: AsyncSession, product_ids: list[int]) -> dict[int, int]:
    """Units sold or reserved (paid/completed orders + unpaid orders still inside their payment window)."""
    if not product_ids:
        return {}
    cutoff = utcnow() - timedelta(minutes=settings.order_ttl_minutes)
    rows = await s.execute(
        select(Order.product_id, func.count(Order.id)).where(
            Order.product_id.in_(product_ids),
            or_(Order.status.in_(LIVE), and_(Order.status == "pending", Order.created_at > cutoff)))
        .group_by(Order.product_id))
    return {pid: n for pid, n in rows}


def is_new(p: Product, now=None) -> bool:
    return ((now or utcnow()) - p.created_at) < timedelta(days=settings.new_badge_days)


def apply_percent(price: int, percent: int) -> int:
    return max(1, int(price * (100 - percent) / 100 + 0.5))  # Telegram Stars minimum is 1


async def validate_promo(s: AsyncSession, code: str, user_id: int, product: Product, price: int):
    pc = await s.scalar(select(PromoCode).where(PromoCode.code == code.strip().upper()))
    now = utcnow()
    if not pc or not pc.active or (pc.owner_user_id and pc.owner_user_id != user_id):
        raise ShopError("Invalid promo code.")
    if pc.starts_at and now < pc.starts_at:
        raise ShopError("This code is not active yet.")
    if pc.ends_at and now > pc.ends_at:
        raise ShopError("This code has expired.")
    if pc.max_uses is not None and pc.uses >= pc.max_uses:
        raise ShopError("This code has reached its usage limit.")
    if pc.product_id and pc.product_id != product.id:
        raise ShopError("This code doesn't apply to this product.")
    if pc.max_uses_per_user is not None:
        used = await s.scalar(select(func.count()).select_from(Order).where(
            Order.user_id == user_id, Order.promo_id == pc.id, Order.status.in_(LIVE)))
        if (used or 0) >= pc.max_uses_per_user:
            raise ShopError("You already used this code.")
    return pc, apply_percent(price, pc.percent)


# ---------- users / points ----------
async def upsert_user(s: AsyncSession, data: dict) -> User:
    u = await s.get(User, int(data["id"]))
    if not u:
        u = User(id=int(data["id"]))
        s.add(u)
    u.username, u.first_name = data.get("username"), data.get("first_name")
    u.last_name, u.language_code = data.get("last_name"), data.get("language_code")
    u.last_seen = utcnow()
    await s.flush()
    return u


async def add_points(s: AsyncSession, user: User, delta: int, reason: str, kind: str = "misc",
                     ref: str | None = None, clamp: bool = False) -> PointsLedger | None:
    """The only place a points balance changes (the caller must hold the user's row lock).
    Never goes negative (ShopError, or clamped to 0 when clamp=True). Returns the ledger row,
    or None when this (kind, ref) reward was already granted -> rewards can't be duplicated."""
    if ref is not None and await s.scalar(select(PointsLedger.id).where(
            PointsLedger.user_id == user.id, PointsLedger.kind == kind, PointsLedger.ref == ref)):
        return None
    before = user.points or 0
    try:
        user.points = apply_delta(before, delta, clamp)
    except ValueError:
        raise ShopError("Not enough points.")
    row = PointsLedger(user_id=user.id, delta=user.points - before, reason=reason[:160], kind=kind, ref=ref,
                       balance_after=user.points)
    s.add(row)
    await s.flush()
    return row


async def daily_checkin(s: AsyncSession, user_id: int) -> int:
    u = await s.scalar(select(User).where(User.id == user_id).with_for_update())
    now = utcnow()
    if u.last_checkin and u.last_checkin.date() == now.date():
        raise ShopError("You already claimed today's bonus. Come back tomorrow.")
    u.last_checkin = now
    await add_points(s, u, settings.checkin_points, "Daily check-in bonus", kind="checkin", ref=now.date().isoformat())
    return settings.checkin_points


async def redeem_reward(s: AsyncSession, user_id: int, reward_id: int, request_id: str) -> str:
    """Spend points on a reward (a personal single-use discount code). request_id makes retries harmless."""
    u = await s.scalar(select(User).where(User.id == user_id).with_for_update())
    r = await s.get(Reward, reward_id)
    if not r or not r.active:
        raise ShopError("This reward is no longer available.")
    row = await add_points(s, u, -r.cost_points, f"Reward: {r.name}", kind="reward", ref=request_id[:64])
    if row is None:
        raise ShopError("This request was already processed.")
    code = "R" + secrets.token_hex(4).upper()
    s.add(PromoCode(code=code, percent=r.percent, max_uses=1, owner_user_id=u.id, listed=False,
                    ends_at=utcnow() + timedelta(days=30)))
    return code


# ---------- free downloads ----------
async def claim_free(s: AsyncSession, user: User, product_id: int) -> Order:
    """Everything is free: returns the user's order for this product, creating a free one if needed."""
    p = await s.get(Product, product_id)
    if not p or not p.active or p.deleted:
        raise ShopError("This product is not available.")
    if not p.file_id and not p.delivery_text:
        raise ShopError("This product is not ready yet.")
    existing = await s.scalar(select(Order).where(Order.user_id == user.id, Order.product_id == p.id,
                                                  Order.status.in_(LIVE)).order_by(Order.id.desc()).limit(1))
    if existing:
        return existing
    order = Order(user_id=user.id, product_id=p.id, list_price=0, price_paid=0, status="paid", paid_at=utcnow())
    s.add(order)
    await s.flush()
    return order


# ---------- orders (legacy paid flow, no longer reachable from the Mini App) ----------
async def create_order(s: AsyncSession, user: User, product_id: int, promo_code: str | None):
    # lock the product row so two buyers can't take the last unit at the same time
    p = await s.scalar(select(Product).where(Product.id == product_id).with_for_update())
    if not p or not p.active or p.deleted:
        raise ShopError("This product is not available.")
    owned = await s.scalar(select(Order.id).where(Order.user_id == user.id, Order.product_id == p.id,
                                                  Order.status.in_(LIVE)).limit(1))
    if owned:
        raise ShopError("You already own this product. Find it in Profile → Orders.")
    # one pending order per product: older invoices become invalid
    await s.execute(update(Order).where(Order.user_id == user.id, Order.product_id == p.id,
                                        Order.status == "pending").values(status="expired"))
    price, list_price, _ = effective_price(p)
    if price < 1:
        raise ShopError("This product is not for sale yet.")
    state, _ = availability(p, (await units_taken(s, [p.id])).get(p.id, 0))
    if state != "ok":
        raise ShopError({"soon": "This product is not on sale yet.", "ended": "This product is no longer available.",
                         "sold_out": "This product is sold out."}[state])
    promo = None
    if promo_code and promo_code.strip():
        promo, price = await validate_promo(s, promo_code, user.id, p, price)
    order = Order(user_id=user.id, product_id=p.id, list_price=list_price, price_paid=price,
                  promo_id=promo.id if promo else None)
    s.add(order)
    await s.flush()
    return order, p


async def check_pre_checkout(s: AsyncSession, order_id: int, user_id: int, amount: int, currency: str) -> str | None:
    """Returns an error message if the payment must be rejected, else None."""
    o = await s.get(Order, order_id)
    if not o or o.user_id != user_id:
        return "Order not found."
    if currency != "XTR" or o.price_paid != amount:
        return "Price mismatch. Please reopen the product and try again."
    if o.status != "pending":
        return "This order is no longer payable."
    if utcnow() - o.created_at > timedelta(minutes=settings.order_ttl_minutes):
        return "This invoice expired. Please start a new order."
    p = await s.get(Product, o.product_id)
    if not p or not p.active or p.deleted:
        return "This product is no longer available."
    if p.available_until and utcnow() > p.available_until:
        return "This product is no longer available."
    if o.promo_id:
        pc = await s.get(PromoCode, o.promo_id)
        if pc and pc.max_uses is not None and pc.uses >= pc.max_uses:
            return "The promo code reached its usage limit."
    return None


async def confirm_payment(s: AsyncSession, order_id: int, user_id: int, amount: int, currency: str, charge_id: str):
    """Idempotent. Returns ('ok'|'duplicate'|'invalid', order)."""
    if await s.scalar(select(Transaction.id).where(Transaction.charge_id == charge_id, Transaction.kind == "payment")):
        return "duplicate", None
    o = await s.scalar(select(Order).where(Order.id == order_id).with_for_update())
    if (not o or o.user_id != user_id or o.price_paid != amount or currency != "XTR"
            or o.status not in ("pending", "expired")):
        s.add(Transaction(order_id=o.id if o else None, user_id=user_id, kind="payment",
                          amount=amount, charge_id=charge_id))
        await s.flush()
        return "invalid", o
    o.status, o.charge_id, o.paid_at = "paid", charge_id, utcnow()
    s.add(Transaction(order_id=o.id, user_id=user_id, kind="payment", amount=amount, charge_id=charge_id))
    if o.promo_id:
        pc = await s.get(PromoCode, o.promo_id)
        if pc:
            pc.uses += 1
    u = await s.scalar(select(User).where(User.id == user_id).with_for_update())
    o.points_earned = int(amount * settings.points_per_star)
    if o.points_earned:
        await add_points(s, u, o.points_earned, f"Order #{o.id}", kind="order", ref=f"order:{o.id}")
    n = await s.scalar(select(func.count()).select_from(Order).where(Order.user_id == user_id, Order.status.in_(LIVE)))
    n = (n or 0) + 1
    if settings.loyalty_every_n_orders and n % settings.loyalty_every_n_orders == 0:
        await add_points(s, u, settings.loyalty_bonus_points, f"Loyalty bonus ({n} orders)", kind="loyalty_bonus", ref=f"n:{n}")
    if settings.bonus_spins_per_order > 0:
        from .loyalty import grant_spin  # local import: loyalty imports this module
        await grant_spin(s, user_id, settings.bonus_spins_per_order, "bonus", f"order:{o.id}")
    await s.flush()
    return "ok", o


# ---------- delivery ----------
async def _send_product(bot: Bot, user_id: int, p: Product, order_id: int):
    head = f"✅ <b>Order #{order_id}</b>\n{html.escape(p.title)}"
    if p.file_id:
        kind = p.file_kind or "document"
        await getattr(bot, f"send_{kind}")(chat_id=user_id, **{kind: p.file_id}, caption=head,
                                           protect_content=settings.protect_deliveries)
        if p.delivery_text:
            await bot.send_message(user_id, html.escape(p.delivery_text))
    else:
        await bot.send_message(user_id, f"{head}\n\n{html.escape(p.delivery_text or '')}")


async def deliver_order(bot: Bot, order_id: int) -> bool:
    """Atomic claim (paid -> delivering) guarantees a single delivery even with retries."""
    async with Session() as s:
        r = await s.execute(update(Order).where(Order.id == order_id, Order.status == "paid").values(status="delivering"))
        await s.commit()
        if r.rowcount != 1:
            return False
        o = await s.get(Order, order_id)
        p = await s.get(Product, o.product_id)
    try:
        await _send_product(bot, o.user_id, p, o.id)
    except Exception:
        log.exception("Delivery failed for order %s", order_id)
        async with Session() as s:
            await s.execute(update(Order).where(Order.id == order_id, Order.status == "delivering").values(status="paid"))
            await s.commit()
        return False
    async with Session() as s:
        await s.execute(update(Order).where(Order.id == order_id).values(
            status="delivered", delivered_at=utcnow(), delivery_count=Order.delivery_count + 1))
        await s.commit()
    log.info("Order %s delivered", order_id)
    return True


async def resend_order(bot: Bot, s: AsyncSession, user_id: int, order_id: int):
    o = await s.get(Order, order_id)
    if not o or o.user_id != user_id or o.status not in ("paid", "delivering", "delivered"):
        raise ShopError("Order not found.")
    if o.status in ("paid", "delivering"):
        raise ShopError("Your order is still being processed. An admin will complete it soon.")
    if o.delivery_count >= 20:
        raise ShopError("Download limit reached. Contact support.")
    p = await s.get(Product, o.product_id)
    if not p.file_id and not p.delivery_text:
        raise ShopError("This order has no file to send.")
    await _send_product(bot, user_id, p, o.id)
    o.delivery_count += 1
    await s.commit()


async def complete_order(bot: Bot, order_id: int, send_file: bool = False) -> Order:
    """An admin fulfils a paid order by hand; optionally the product's file/text is sent too."""
    async with Session() as s:
        o = await s.scalar(select(Order).where(Order.id == order_id).with_for_update())
        if not o or o.status != "paid":
            raise ShopError("This order is not waiting for processing.")
        p = await s.get(Product, o.product_id)
        if send_file:
            if not p.file_id and not p.delivery_text:
                raise ShopError("This product has no file to send.")
            await _send_product(bot, o.user_id, p, o.id)
            o.delivery_count += 1
        o.status, o.delivered_at = "delivered", utcnow()
        from .loyalty import reward_referrer
        await reward_referrer(s, o)   # first completed order of an invited friend -> points for the referrer
        await s.commit()
    if not send_file:
        try:
            await bot.send_message(o.user_id, f"✅ <b>Order #{o.id} is complete!</b>\n{html.escape(p.title)}")
        except Exception:
            log.warning("Could not notify user %s about order %s", o.user_id, o.id)
    return o


# ---------- refunds ----------
async def refund_order(bot: Bot, order_id: int) -> Order:
    async with Session() as s:
        o = await s.scalar(select(Order).where(Order.id == order_id).with_for_update())
        if not o or o.status not in LIVE or not o.charge_id:
            raise ShopError("This order cannot be refunded.")
        await bot.refund_star_payment(user_id=o.user_id, telegram_payment_charge_id=o.charge_id)
        o.status, o.refunded_at = "refunded", utcnow()
        s.add(Transaction(order_id=o.id, user_id=o.user_id, kind="refund", amount=o.price_paid, charge_id=o.charge_id))
        u = await s.scalar(select(User).where(User.id == o.user_id).with_for_update())
        if o.points_earned:
            await add_points(s, u, -o.points_earned, f"Refund of order #{o.id}", kind="order_refund", ref=f"order:{o.id}", clamp=True)
        from .loyalty import revoke_bonus_spin
        await revoke_bonus_spin(s, o)
        await s.commit()
    try:
        await bot.send_message(o.user_id, f"↩️ Order #{o.id} was refunded: ⭐ {o.price_paid} returned to your balance.")
    except Exception:
        pass
    return o


# ---------- stats ----------
async def get_stats(s: AsyncSession) -> dict:
    users = await s.scalar(select(func.count()).select_from(User))
    sold = Order.status.in_(LIVE)
    orders = await s.scalar(select(func.count()).select_from(Order).where(sold))
    revenue = await s.scalar(select(func.coalesce(func.sum(Order.price_paid), 0)).where(sold))
    refunded = await s.scalar(select(func.coalesce(func.sum(Order.price_paid), 0)).where(Order.status == "refunded"))
    top = (await s.execute(
        select(Product.title, func.count(Order.id).label("n")).join(Order, Order.product_id == Product.id)
        .where(sold).group_by(Product.id).order_by(func.count(Order.id).desc()).limit(5))).all()
    day = func.date_trunc("day", Order.paid_at)
    daily = (await s.execute(
        select(day, func.count(Order.id), func.sum(Order.price_paid)).where(sold, Order.paid_at > utcnow() - timedelta(days=14))
        .group_by(day).order_by(day.desc()))).all()
    return dict(users=users, orders=orders, revenue=revenue, refunded=refunded, top=top, daily=daily)
