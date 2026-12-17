"""Pure rules (no database, no framework) so they can be unit-tested anywhere."""
import random
import re
from datetime import datetime
from typing import Optional, Sequence


def apply_delta(balance: int, delta: int, clamp: bool = False) -> int:
    """New balance after a change. A balance can never go negative: raises ValueError unless clamp=True."""
    if balance < 0:
        balance = 0
    new = balance + delta
    if new < 0:
        if not clamp:
            raise ValueError("insufficient balance")
        return 0
    return new


def pick_prize(prizes: Sequence, rng: Optional[random.Random] = None):
    """Weighted draw. Default RNG is the OS CSPRNG, so results cannot be predicted by a client."""
    rng = rng or random.SystemRandom()
    pool = [p for p in prizes if getattr(p, "weight", 0) > 0]
    if not pool:
        raise ValueError("no prize with a positive weight")
    total = sum(p.weight for p in pool)
    r = rng.uniform(0, total)
    acc = 0.0
    for p in pool:
        acc += p.weight
        if r < acc:
            return p
    return pool[-1]


def parse_ref(arg: Optional[str]) -> Optional[int]:
    """'REF_12345' -> 12345 (the /start parameter of a referral link)."""
    m = re.fullmatch(r"REF_(\d{1,15})", (arg or "").strip())
    return int(m.group(1)) if m else None


def referral_link(bot_username: str, user_id: int) -> str:
    return f"https://t.me/{bot_username.lstrip('@')}?start=REF_{user_id}"


def promo_state(*, active: bool, starts_at: Optional[datetime], ends_at: Optional[datetime], uses: int,
                max_uses: Optional[int], used_by_me: int, per_user: Optional[int], now: datetime) -> str:
    """'available' | 'upcoming' | 'expired' | 'exhausted' | 'used' | 'disabled' for the customer's view."""
    if not active:
        return "disabled"
    if per_user is not None and used_by_me >= per_user:
        return "used"
    if ends_at and now > ends_at:
        return "expired"
    if max_uses is not None and uses >= max_uses:
        return "exhausted"
    if starts_at and now < starts_at:
        return "upcoming"
    return "available"
