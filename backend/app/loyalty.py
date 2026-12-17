"""Loyalty points, Lucky Wheel, referrals and the customer view of promo codes.
Every function expects an open session and does NOT commit: the caller commits, so each request is one transaction.
Concurrency: operations that change a balance first lock the user's row (SELECT ... FOR UPDATE)."""
import secrets
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .config import settings
from .models import (Order, PointsLedger, Product, PromoCode, Referral, SpinCredit, User, WheelPrize, WheelSpin, utcnow)
from .rules import pick_prize, promo_state
from .services import LIVE, ShopError, add_points


async def lock_user(s: AsyncSession, user_id: int) -> User:
    u = await s.scalar(select(User).where(User.id == user_id).with_for_update())
    if not u:
        raise ShopError("User not found.")
    return u


# ---------- spin credits ----------
async def spin_balance(s: AsyncSession, user_id: int) -> int:
    return int(await s.scalar(select(func.coalesce(func.sum(SpinCredit.delta), 0)).where(SpinCredit.user_id == user_id)) or 0)


async def grant_spin(s: AsyncSession, user_id: int, n: int, kind: str, ref: str) -> bool:
    """Idempotent: (user, kind, ref) can only be granted once. Returns False if it already existed."""
    if await s.scalar(select(SpinCredit.id).where(SpinCredit.user_id == user_id, SpinCredit.kind == kind, SpinCredit.ref == ref)):
        return False
    s.add(SpinCredit(user_id=user_id, delta=n, kind=kind, ref=ref))
    await s.flush()
    return True


async def revoke_bonus_spin(s: AsyncSession, order: Order):
    """A refunded order takes back its bonus spin, if it is still unused."""
    if not settings.bonus_spins_per_order:
        return
    had = await s.scalar(select(SpinCredit.id).where(SpinCredit.user_id == order.user_id, SpinCredit.kind == "bonus",
                                                    SpinCredit.ref == f"order:{order.id}"))
    if had and await spin_balance(s, order.user_id) >= settings.bonus_spins_per_order:
        await grant_spin(s, order.user_id, -settings.bonus_spins_per_order, "bonus_revoked", f"order:{order.id}")


# ---------- lucky wheel ----------
async def active_prizes(s: AsyncSession) -> list[WheelPrize]:
    return list(await s.scalars(select(WheelPrize).where(WheelPrize.active).order_by(WheelPrize.position, WheelPrize.id)))


async def free_spin_available(s: AsyncSession, user_id: int) -> bool:
    return not await s.scalar(select(WheelSpin.id).where(WheelSpin.user_id == user_id, WheelSpin.spin_day == utcnow().date()))


def _result(spin: WheelSpin, prizes: list[WheelPrize], code: str | None, expires, balance: int, extra: int, free: bool) -> dict:
    ids = [p.id for p in prizes]
    return dict(spin_id=spin.id, prize=dict(id=spin.prize_id, kind=spin.prize_kind, value=spin.prize_value),
                index=ids.index(spin.prize_id) if spin.prize_id in ids else 0, code=code,
                expires=expires.isoformat() if expires else None, points_awarded=spin.points_awarded,
                balance=balance, extra_spins=extra, free_available=free)


async def wheel_state(s: AsyncSession, user: User) -> dict:
    prizes = await active_prizes(s)
    spins = (await s.execute(select(WheelSpin).where(WheelSpin.user_id == user.id).order_by(WheelSpin.id.desc()).limit(10))).scalars().all()
    return dict(prizes=[dict(id=p.id, kind=p.kind, value=p.value) for p in prizes],
                free_available=await free_spin_available(s, user.id), extra_spins=await spin_balance(s, user.id),
                balance=user.points, spin_cost=settings.spin_cost_points, bonus_per_order=settings.bonus_spins_per_order,
                history=[dict(kind=x.prize_kind, value=x.prize_value, at=x.created_at.isoformat()) for x in spins])


async def spin(s: AsyncSession, user_id: int, request_id: str) -> dict:
    """Server-side spin. The prize is drawn here (CSPRNG), never by the client. A repeated request_id returns the
    original result instead of spinning again."""
    user = await lock_user(s, user_id)
    prizes = await active_prizes(s)
    prev = await s.scalar(select(WheelSpin).where(WheelSpin.user_id == user_id, WheelSpin.request_id == request_id))
    if prev:
        promo = await s.get(PromoCode, prev.promo_id) if prev.promo_id else None
        return _result(prev, prizes, promo.code if promo else None, promo.ends_at if promo else None, user.points,
                       await spin_balance(s, user_id), await free_spin_available(s, user_id))
    if not prizes or not any(p.weight > 0 for p in prizes):
        raise ShopError("The wheel is not available right now.")
    today = utcnow().date()
    if await free_spin_available(s, user_id):
        source, day = "daily", today
    elif await spin_balance(s, user_id) > 0:
        source, day = "credit", None
        await grant_spin(s, user_id, -1, "spin_used", request_id)
    else:
        raise ShopError("No spins available. Come back tomorrow or buy a spin with points.")
    prize = pick_prize(prizes)
    row = WheelSpin(user_id=user_id, request_id=request_id, source=source, spin_day=day, prize_id=prize.id,
                    prize_kind=prize.kind, prize_value=prize.value)
    s.add(row)
    await s.flush()
    promo = None
    if prize.kind == "discount":
        promo = PromoCode(code="W" + secrets.token_hex(4).upper(), percent=prize.value, max_uses=1, owner_user_id=user_id,
                          listed=False, ends_at=utcnow() + timedelta(days=settings.wheel_code_days))
        s.add(promo)
        await s.flush()
        row.promo_id = promo.id
    else:
        await add_points(s, user, prize.value, f"Lucky Wheel: {prize.value} points", kind="wheel", ref=f"spin:{row.id}")
        row.points_awarded = prize.value
    await s.flush()
    return _result(row, prizes, promo.code if promo else None, promo.ends_at if promo else None, user.points,
                   await spin_balance(s, user_id), await free_spin_available(s, user_id))


async def buy_spin(s: AsyncSession, user_id: int, request_id: str) -> dict:
    """Pay SPIN_COST_POINTS for one extra spin. Retrying the same request_id never charges twice."""
    user = await lock_user(s, user_id)
    row = await add_points(s, user, -settings.spin_cost_points, "Bought a wheel spin", kind="spin_purchase", ref=request_id[:64])
    if row is not None:
        await grant_spin(s, user_id, 1, "bought", request_id[:64])
    return dict(balance=user.points, extra_spins=await spin_balance(s, user_id), bought=row is not None)


# ---------- referrals ----------
async def register_referral(s: AsyncSession, referrer_id: int, referred_id: int, is_new_user: bool) -> bool:
    """Called from /start REF_<id>. Valid only for a brand-new user, never for yourself, only once per user."""
    if not is_new_user or referrer_id == referred_id:
        return False
    referrer = await s.get(User, referrer_id)
    if not referrer or referrer.is_banned:
        return False
    if await s.scalar(select(Referral.id).where(Referral.referred_id == referred_id)):
        return False
    if await s.scalar(select(Order.id).where(Order.user_id == referred_id).limit(1)):
        return False
    try:
        async with s.begin_nested():
            ref = Referral(referrer_id=referrer_id, referred_id=referred_id)
            s.add(ref)
            await s.flush()
    except IntegrityError:  # two simultaneous /start: the unique index keeps only one
        return False
    if settings.referral_welcome_points > 0:
        friend = await lock_user(s, referred_id)
        row = await add_points(s, friend, settings.referral_welcome_points, "Welcome bonus", kind="referral_welcome", ref=f"user:{referred_id}")
        if row:
            ref.welcome_points = settings.referral_welcome_points
    return True


async def reward_referrer(s: AsyncSession, order: Order):
    """Called when an order becomes 'delivered'. Rewards the referrer once, on the friend's first completed order."""
    ref = await s.scalar(select(Referral).where(Referral.referred_id == order.user_id, Referral.status == "pending").with_for_update())
    if not ref or order.price_paid < settings.referral_min_stars or settings.referral_reward_points <= 0:
        return
    earlier = await s.scalar(select(Order.id).where(Order.user_id == order.user_id, Order.status == "delivered",
                                                    Order.id != order.id).limit(1))
    if earlier:
        return
    referrer = await lock_user(s, ref.referrer_id)
    row = await add_points(s, referrer, settings.referral_reward_points, "Referral reward", kind="referral_bonus", ref=f"referral:{ref.id}")
    ref.status, ref.rewarded_order_id, ref.rewarded_at = "rewarded", order.id, utcnow()
    ref.reward_points = settings.referral_reward_points if row else 0


async def referral_stats(s: AsyncSession, user_id: int) -> dict:
    invited = await s.scalar(select(func.count()).select_from(Referral).where(Referral.referrer_id == user_id))
    done = await s.scalar(select(func.count()).select_from(Referral).where(Referral.referrer_id == user_id, Referral.status == "rewarded"))
    pts = await s.scalar(select(func.coalesce(func.sum(PointsLedger.delta), 0)).where(PointsLedger.user_id == user_id, PointsLedger.kind == "referral_bonus"))
    return dict(invited=invited or 0, purchased=done or 0, points=int(pts or 0),
                welcome_points=settings.referral_welcome_points, reward_points=settings.referral_reward_points)


# ---------- customer view of promo codes ----------
async def promos_for_user(s: AsyncSession, user_id: int) -> list[dict]:
    now = utcnow()
    codes = list(await s.scalars(select(PromoCode).where(
        (PromoCode.owner_user_id == user_id) | ((PromoCode.owner_user_id.is_(None)) & PromoCode.listed)
    ).order_by(PromoCode.id.desc()).limit(200)))
    used = dict((await s.execute(select(Order.promo_id, func.count(Order.id)).where(
        Order.user_id == user_id, Order.promo_id.in_([c.id for c in codes] or [0]), Order.status.in_(LIVE)).group_by(Order.promo_id))).all())
    titles = {p.id: p.title for p in await s.scalars(select(Product).where(Product.id.in_([c.product_id for c in codes if c.product_id] or [0])))}
    out = []
    for c in codes:
        # personal single-use codes are "used" once spent
        per_user = c.max_uses_per_user if c.max_uses_per_user is not None else (1 if c.owner_user_id else None)
        state = promo_state(active=c.active, starts_at=c.starts_at, ends_at=c.ends_at, uses=c.uses, max_uses=c.max_uses,
                            used_by_me=used.get(c.id, 0), per_user=per_user, now=now)
        if state == "disabled":
            continue
        out.append(dict(code=c.code, percent=c.percent, state=state, personal=c.owner_user_id is not None,
                        starts_at=c.starts_at.isoformat() if c.starts_at else None, ends_at=c.ends_at.isoformat() if c.ends_at else None,
                        uses_left=(c.max_uses - c.uses) if c.max_uses is not None else None, per_user=per_user,
                        product=titles.get(c.product_id)))
    return out
