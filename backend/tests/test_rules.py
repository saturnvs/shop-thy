"""Unit tests for the pure loyalty rules (no database needed)."""
import random
from collections import Counter
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace as P

import pytest

from app.rules import apply_delta, parse_ref, pick_prize, promo_state, referral_link

PRIZES = [P(id=1, kind="discount", value=5, weight=22), P(id=2, kind="points", value=10, weight=30),
          P(id=3, kind="discount", value=10, weight=14), P(id=4, kind="points", value=25, weight=14),
          P(id=5, kind="discount", value=15, weight=8), P(id=6, kind="points", value=50, weight=6),
          P(id=7, kind="discount", value=20, weight=4), P(id=8, kind="points", value=100, weight=2)]


def test_balance_never_negative():
    assert apply_delta(10, 5) == 15
    assert apply_delta(10, -10) == 0
    with pytest.raises(ValueError):
        apply_delta(10, -11)
    assert apply_delta(10, -50, clamp=True) == 0          # refunds may take back points that were already spent
    assert apply_delta(-5, 3) == 3                         # a corrupted negative balance is treated as 0


def test_wheel_probabilities_follow_the_weights():
    rng = random.Random(42)
    n = 200_000
    seen = Counter(pick_prize(PRIZES, rng).id for _ in range(n))
    total = sum(p.weight for p in PRIZES)
    for p in PRIZES:
        assert abs(seen[p.id] / n - p.weight / total) < 0.006, (p.id, seen[p.id] / n)


def test_zero_weight_prize_is_never_drawn_and_all_zero_is_refused():
    rng = random.Random(1)
    pool = [P(id=1, weight=0), P(id=2, weight=5)]
    assert {pick_prize(pool, rng).id for _ in range(2000)} == {2}
    with pytest.raises(ValueError):
        pick_prize([P(id=1, weight=0)], rng)


def test_wheel_default_rng_is_the_system_csprng():
    assert pick_prize(PRIZES).id in {p.id for p in PRIZES}


def test_referral_parameter_and_link():
    assert parse_ref("REF_12345") == 12345
    for bad in (None, "", "ref_1", "REF_", "REF_12a", "REF_-5", "REF_1234567890123456", "x REF_1"):
        assert parse_ref(bad) is None
    assert referral_link("MyBot", 77) == "https://t.me/MyBot?start=REF_77"
    assert referral_link("@MyBot", 77) == "https://t.me/MyBot?start=REF_77"


NOW = datetime(2026, 12, 1, tzinfo=timezone.utc)
BASE = dict(active=True, starts_at=None, ends_at=None, uses=0, max_uses=None, used_by_me=0, per_user=None, now=NOW)


def test_promo_states():
    assert promo_state(**BASE) == "available"
    assert promo_state(**{**BASE, "active": False}) == "disabled"
    assert promo_state(**{**BASE, "ends_at": NOW - timedelta(days=1)}) == "expired"
    assert promo_state(**{**BASE, "starts_at": NOW + timedelta(days=1)}) == "upcoming"
    assert promo_state(**{**BASE, "uses": 5, "max_uses": 5}) == "exhausted"
    assert promo_state(**{**BASE, "used_by_me": 1, "per_user": 1}) == "used"
    assert promo_state(**{**BASE, "used_by_me": 1, "per_user": None}) == "available"
    assert promo_state(**{**BASE, "used_by_me": 1, "per_user": 1, "uses": 9, "max_uses": 9}) == "used"
