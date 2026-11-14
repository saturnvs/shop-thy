import hashlib
import hmac
import json
import time
from collections import defaultdict, deque
from urllib.parse import parse_qsl


def validate_init_data(init_data: str, bot_token: str, max_age: int = 86400, now: float | None = None) -> dict:
    """Verify Telegram Mini App initData (HMAC-SHA256) and return the user dict."""
    parsed = dict(parse_qsl(init_data, keep_blank_values=True))
    received = parsed.pop("hash", None)
    if not received:
        raise ValueError("missing hash")
    check = "\n".join(f"{k}={v}" for k, v in sorted(parsed.items()))
    secret = hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()
    expected = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, received):
        raise ValueError("bad signature")
    auth_date = int(parsed.get("auth_date", "0"))
    if (now or time.time()) - auth_date > max_age:
        raise ValueError("initData expired")
    user = json.loads(parsed.get("user", "{}"))
    if "id" not in user:
        raise ValueError("no user")
    return user


class RateLimiter:
    def __init__(self, limit: int, window: int):
        self.limit, self.window = limit, window
        self.hits: dict[int, deque] = defaultdict(deque)

    def hit(self, key: int) -> bool:
        """Returns False when the key exceeded the limit."""
        t, q = time.monotonic(), self.hits[key]
        while q and t - q[0] > self.window:
            q.popleft()
        if len(q) >= self.limit:
            return False
        q.append(t)
        return True
