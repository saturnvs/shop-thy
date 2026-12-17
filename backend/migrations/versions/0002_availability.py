"""Optional stock and availability dates on products (NULL = unlimited).

Revision ID: 0002
Revises: 0001
"""
import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

NEW = {
    "stock": sa.Integer(),
    "available_from": sa.DateTime(timezone=True),
    "available_until": sa.DateTime(timezone=True),
}


def upgrade() -> None:
    existing = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("products")}
    for name, typ in NEW.items():
        if name not in existing:
            op.add_column("products", sa.Column(name, typ, nullable=True))


def downgrade() -> None:
    for name in NEW:
        op.drop_column("products", name)
