"""Initial schema (users, catalog, orders, transactions, rewards, promos, tickets).

Revision ID: 0001
Revises:
"""
from alembic import op

from app.models import Base

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Snapshot of the v1 schema. Future changes: `alembic revision --autogenerate -m "..."`.
    Base.metadata.create_all(bind=op.get_bind())


def downgrade() -> None:
    Base.metadata.drop_all(bind=op.get_bind())
