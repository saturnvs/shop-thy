import os
import sys
from pathlib import Path

os.environ.setdefault("BOT_TOKEN", "123456:TEST")
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("WEBAPP_URL", "https://example.com")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
