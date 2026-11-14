import hashlib
import hmac
import json
import time
from datetime import timedelta
from urllib.parse import urlencode

import pytest

from app.models import Product, utcnow
from app.security import RateLimiter, validate_init_data
from app.services import apply_percent, effective_price

TOKEN = "123456:TEST"


def sign(user: dict, auth_date: int, token=TOKEN) -> str:
    data = {"user": json.dumps(user), "auth_date": str(auth_date), "query_id": "x"}
    check = "\n".join(f"{k}={v}" for k, v in sorted(data.items()))
    secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    data["hash"] = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    return urlencode(data)


def test_init_data_valid():
    assert validate_init_data(sign({"id": 42}, int(time.time())), TOKEN)["id"] == 42


def test_init_data_tampered_or_wrong_token_or_old():
    good = sign({"id": 42}, int(time.time()))
    with pytest.raises(ValueError):
        validate_init_data(good.replace("42", "43"), TOKEN)
    with pytest.raises(ValueError):
        validate_init_data(sign({"id": 1}, int(time.time()), token="9:OTHER"), TOKEN)
    with pytest.raises(ValueError):
        validate_init_data(sign({"id": 1}, int(time.time()) - 10**6), TOKEN)


def test_price_sale_window():
    now = utcnow()
    p = Product(title="x", price=100, sale_price=60, created_at=now)
    assert effective_price(p) == (60, 100, True)
    p.sale_ends_at = now - timedelta(days=1)
    assert effective_price(p) == (100, 100, False)
    p.sale_ends_at, p.sale_starts_at = None, now + timedelta(days=1)
    assert effective_price(p)[2] is False


def test_percent_min_one_star():
    assert apply_percent(100, 25) == 75
    assert apply_percent(1, 100) == 1


def test_rate_limiter():
    r = RateLimiter(2, 60)
    assert r.hit(1) and r.hit(1) and not r.hit(1) and r.hit(2)
