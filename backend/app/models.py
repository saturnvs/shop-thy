from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


TZ = DateTime(timezone=True)


class User(Base):
    __tablename__ = "users"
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
    __tablename__ = "points_ledger"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, index=True)
    delta: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(160))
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
