from datetime import date, datetime, timezone
from typing import Optional

from sqlalchemy import (BigInteger, Boolean, CheckConstraint, Date, DateTime, ForeignKey, Integer, String, Text,
                        UniqueConstraint)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


TZ = DateTime(timezone=True)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint("points >= 0", name="ck_users_points_nonneg"),)
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)  # Telegram user id
    username: Mapped[Optional[str]] = mapped_column(String(64), index=True)
    first_name: Mapped[Optional[str]] = mapped_column(String(128))
    last_name: Mapped[Optional[str]] = mapped_column(String(128))
    language_code: Mapped[Optional[str]] = mapped_column(String(16))
    points: Mapped[int] = mapped_column(Integer, default=0)
    last_checkin: Mapped[Optional[datetime]] = mapped_column(TZ)
    is_banned: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(TZ, default=utcnow)
    last_seen: Mapped[datetime] = mapped_column(TZ, default=utcnow)


class Category(Base):
    __tablename__ = "categories"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(64))
    position: Mapped[int] = mapped_column(Integer, default=0)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    category_id: Mapped[Optional[int]] = mapped_column(ForeignKey("categories.id", ondelete="SET NULL"))
    title: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text, default="")
    price: Mapped[int] = mapped_column(Integer)                       # Telegram Stars
    sale_price: Mapped[Optional[int]] = mapped_column(Integer)
    sale_starts_at: Mapped[Optional[datetime]] = mapped_column(TZ)
    sale_ends_at: Mapped[Optional[datetime]] = mapped_column(TZ)
    media_file_id: Mapped[Optional[str]] = mapped_column(String(256))  # preview image/video
    media_unique_id: Mapped[Optional[str]] = mapped_column(String(128))
    media_type: Mapped[Optional[str]] = mapped_column(String(16))      # photo | video
    file_id: Mapped[Optional[str]] = mapped_column(String(256))        # deliverable (never exposed over HTTP)
    file_kind: Mapped[Optional[str]] = mapped_column(String(16))       # document | video | audio | photo
    file_name: Mapped[Optional[str]] = mapped_column(String(256))
    delivery_text: Mapped[Optional[str]] = mapped_column(Text)         # key / link / instructions
    # Availability: NULL = unlimited (default). stock = total units for sale, dates are UTC.
    stock: Mapped[Optional[int]] = mapped_column(Integer)
    available_from: Mapped[Optional[datetime]] = mapped_column(TZ)
    available_until: Mapped[Optional[datetime]] = mapped_column(TZ)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(TZ, default=utcnow)


class PromoCode(Base):
    __tablename__ = "promo_codes"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(40), unique=True)
    percent: Mapped[int] = mapped_column(Integer)
    max_uses: Mapped[Optional[int]] = mapped_column(Integer)
    max_uses_per_user: Mapped[Optional[int]] = mapped_column(Integer)  # NULL = unlimited per customer
    listed: Mapped[bool] = mapped_column(Boolean, default=False)       # shown in the Mini App's Promo Codes tab
    uses: Mapped[int] = mapped_column(Integer, default=0)
    starts_at: Mapped[Optional[datetime]] = mapped_column(TZ)
    ends_at: Mapped[Optional[datetime]] = mapped_column(TZ)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    owner_user_id: Mapped[Optional[int]] = mapped_column(BigInteger)   # personal codes (rewards)
    product_id: Mapped[Optional[int]] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(TZ, default=utcnow)


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), index=True)
    list_price: Mapped[int] = mapped_column(Integer)
    price_paid: Mapped[int] = mapped_column(Integer)                   # computed server-side only
    promo_id: Mapped[Optional[int]] = mapped_column(ForeignKey("promo_codes.id"))
    # pending | paid | delivering | delivered | refunded | expired
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    charge_id: Mapped[Optional[str]] = mapped_column(String(256), unique=True)
    points_earned: Mapped[int] = mapped_column(Integer, default=0)
    delivery_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(TZ, default=utcnow)
    paid_at: Mapped[Optional[datetime]] = mapped_column(TZ)
    delivered_at: Mapped[Optional[datetime]] = mapped_column(TZ)
    refunded_at: Mapped[Optional[datetime]] = mapped_column(TZ)


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (UniqueConstraint("charge_id", "kind", name="uq_tx_charge_kind"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[Optional[int]] = mapped_column(ForeignKey("orders.id"), index=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    kind: Mapped[str] = mapped_column(String(16))                      # payment | refund
    amount: Mapped[int] = mapped_column(Integer)
    charge_id: Mapped[str] = mapped_column(String(256))
    created_at: Mapped[datetime] = mapped_column(TZ, default=utcnow)


class PointsLedger(Base):
    """Every change of a points balance. (user_id, kind, ref) is unique, so a reward can never be granted twice."""
    __tablename__ = "points_ledger"
    __table_args__ = (UniqueConstraint("user_id", "kind", "ref", name="uq_points_ledger_kind_ref"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    delta: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(160))
    kind: Mapped[str] = mapped_column(String(32), default="misc", server_default="misc")
    ref: Mapped[Optional[str]] = mapped_column(String(64))
    balance_after: Mapped[Optional[int]] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(TZ, default=utcnow)


class Favorite(Base):
    __tablename__ = "favorites"
    user_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), primary_key=True)


class Reward(Base):
    __tablename__ = "rewards"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(Text, default="")
    cost_points: Mapped[int] = mapped_column(Integer)
    percent: Mapped[int] = mapped_column(Integer)                      # discount code percent granted
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class Ticket(Base):
    __tablename__ = "tickets"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    message: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="open")
    created_at: Mapped[datetime] = mapped_column(TZ, default=utcnow)


class WheelPrize(Base):
    """A segment of the Lucky Wheel. Probability = weight / sum(weights of active prizes). Editable in /admin."""
    __tablename__ = "wheel_prizes"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(12))            # discount | points
    value: Mapped[int] = mapped_column(Integer)              # percent or points
    weight: Mapped[int] = mapped_column(Integer, default=10)
    position: Mapped[int] = mapped_column(Integer, default=0)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class WheelSpin(Base):
    """One row per spin. request_id makes a retried request return the same result (replay protection);
    uq_spin_daily allows a single free spin per user and UTC day."""
    __tablename__ = "wheel_spins"
    __table_args__ = (UniqueConstraint("user_id", "request_id", name="uq_spin_request"),
                      UniqueConstraint("user_id", "spin_day", name="uq_spin_daily"))
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    request_id: Mapped[str] = mapped_column(String(64))
    source: Mapped[str] = mapped_column(String(12))          # daily | credit
    spin_day: Mapped[Optional[date]] = mapped_column(Date)  # set only for free daily spins
    prize_id: Mapped[Optional[int]] = mapped_column(ForeignKey("wheel_prizes.id", ondelete="SET NULL"))
    prize_kind: Mapped[str] = mapped_column(String(12))
    prize_value: Mapped[int] = mapped_column(Integer)
    promo_id: Mapped[Optional[int]] = mapped_column(ForeignKey("promo_codes.id", ondelete="SET NULL"))
    points_awarded: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(TZ, default=utcnow)


class SpinCredit(Base):
    """Extra-spin balance = SUM(delta). +1 bonus after a purchase / bought with points, -1 when used."""
    __tablename__ = "spin_credits"
    __table_args__ = (UniqueConstraint("user_id", "kind", "ref", name="uq_spin_credit_kind_ref"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    delta: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(24))
    ref: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(TZ, default=utcnow)


class Referral(Base):
    __tablename__ = "referrals"
    __table_args__ = (CheckConstraint("referrer_id <> referred_id", name="ck_referral_not_self"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    referrer_id: Mapped[int] = mapped_column(BigInteger, index=True)
    referred_id: Mapped[int] = mapped_column(BigInteger, unique=True)   # a user can only ever have one referrer
    status: Mapped[str] = mapped_column(String(12), default="pending")  # pending | rewarded
    welcome_points: Mapped[int] = mapped_column(Integer, default=0)
    reward_points: Mapped[int] = mapped_column(Integer, default=0)
    rewarded_order_id: Mapped[Optional[int]] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(TZ, default=utcnow)
    rewarded_at: Mapped[Optional[datetime]] = mapped_column(TZ)
