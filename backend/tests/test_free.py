"""Everything in the shop is free: getting an item creates a 0-star order that is ready to send."""
import asyncio

import pytest

from app.models import Order, Product, User
from app.services import ShopError, claim_free


class FakeSession:
    def __init__(self, product=None, existing=None):
        self.product, self.existing, self.added = product, existing, []

    async def get(self, model, pk):
        return self.product

    async def scalar(self, stmt):
        return self.existing

    def add(self, obj):
        self.added.append(obj)

    async def flush(self):
        pass


def run(coro):
    return asyncio.run(coro)


def product(**kw):
    return Product(id=7, title="Pack", active=True, deleted=False, file_id="F", **kw)


def test_get_item_is_free_and_ready_to_send():
    s = FakeSession(product())
    o = run(claim_free(s, User(id=1), 7))
    assert o.price_paid == 0 and o.list_price == 0
    assert o.status == "paid" and o.paid_at is not None
    assert s.added == [o]


def test_getting_again_reuses_the_same_order():
    old = Order(id=3, user_id=1, product_id=7, list_price=0, price_paid=0, status="delivered")
    s = FakeSession(product(), existing=old)
    assert run(claim_free(s, User(id=1), 7)) is old
    assert s.added == []


def test_hidden_or_empty_items_cannot_be_got():
    with pytest.raises(ShopError):
        run(claim_free(FakeSession(Product(id=7, title="x", active=False, deleted=False, file_id="F")), User(id=1), 7))
    with pytest.raises(ShopError):
        run(claim_free(FakeSession(Product(id=7, title="x", active=True, deleted=False)), User(id=1), 7))


def test_availability_unlimited_by_default_and_limits_are_optional():
    from datetime import timedelta
    from app.models import Product, utcnow
    from app.services import availability
    now = utcnow()
    p = Product(title="x", price=10)
    assert availability(p, taken=10_000) == ("ok", None)          # no stock, no dates = unlimited
    p.stock = 3
    assert availability(p, taken=2) == ("ok", 1)
    assert availability(p, taken=3) == ("sold_out", 0)
    p.stock, p.available_until = None, now - timedelta(days=1)
    assert availability(p)[0] == "ended"
    p.available_until, p.available_from = None, now + timedelta(days=1)
    assert availability(p)[0] == "soon"
