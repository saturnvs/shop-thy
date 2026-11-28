"""Loyalty ledger details, Lucky Wheel, referrals, listed promo codes.

Existing data is kept. Every step first checks whether it is already there, so the migration also works on a fresh
database (where revision 0001 already created everything from the models).

Revision ID: 0003
Revises: 0002
"""
import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

# default wheel: probabilities are weights (sum = 100) and can be edited in /admin -> Lucky Wheel
PRIZES = [("discount", 5, 22), ("points", 10, 30), ("discount", 10, 14), ("points", 25, 14),
          ("discount", 15, 8), ("points", 50, 6), ("discount", 20, 4), ("points", 100, 2)]


def _cols(insp, table):
    return {c["name"] for c in insp.get_columns(table)}


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())

    # --- points ledger: kind / ref / balance_after + uniqueness so a reward can't be granted twice
    cols = _cols(insp, "points_ledger")
    if "kind" not in cols:
        op.add_column("points_ledger", sa.Column("kind", sa.String(32), nullable=False, server_default="misc"))
    if "ref" not in cols:
        op.add_column("points_ledger", sa.Column("ref", sa.String(64), nullable=True))
    if "balance_after" not in cols:
        op.add_column("points_ledger", sa.Column("balance_after", sa.Integer(), nullable=True))
    uniques = {u["name"] for u in sa.inspect(bind).get_unique_constraints("points_ledger")}
    if "uq_points_ledger_kind_ref" not in uniques:
        op.create_unique_constraint("uq_points_ledger_kind_ref", "points_ledger", ["user_id", "kind", "ref"])

    # --- balances can never be negative
    checks = {c["name"] for c in insp.get_check_constraints("users")}
    if "ck_users_points_nonneg" not in checks:
        op.execute("UPDATE users SET points = 0 WHERE points < 0")
        op.create_check_constraint("ck_users_points_nonneg", "users", "points >= 0")

    # --- promo codes: shown in the app / per-customer limit (existing codes stay hidden and unlimited)
    cols = _cols(insp, "promo_codes")
    if "listed" not in cols:
        op.add_column("promo_codes", sa.Column("listed", sa.Boolean(), nullable=False, server_default=sa.false()))
    if "max_uses_per_user" not in cols:
        op.add_column("promo_codes", sa.Column("max_uses_per_user", sa.Integer(), nullable=True))

    # --- new tables (checked individually)
    if "wheel_prizes" not in tables:
        op.create_table("wheel_prizes",
                        sa.Column("id", sa.Integer(), primary_key=True),
                        sa.Column("kind", sa.String(12), nullable=False), sa.Column("value", sa.Integer(), nullable=False),
                        sa.Column("weight", sa.Integer(), nullable=False, server_default="10"),
                        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
                        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()))
    if "wheel_spins" not in tables:
        op.create_table("wheel_spins",
                        sa.Column("id", sa.Integer(), primary_key=True),
                        sa.Column("user_id", sa.BigInteger(), nullable=False, index=True),
                        sa.Column("request_id", sa.String(64), nullable=False),
                        sa.Column("source", sa.String(12), nullable=False),
                        sa.Column("spin_day", sa.Date(), nullable=True),
                        sa.Column("prize_id", sa.Integer(), sa.ForeignKey("wheel_prizes.id", ondelete="SET NULL")),
                        sa.Column("prize_kind", sa.String(12), nullable=False), sa.Column("prize_value", sa.Integer(), nullable=False),
                        sa.Column("promo_id", sa.Integer(), sa.ForeignKey("promo_codes.id", ondelete="SET NULL")),
                        sa.Column("points_awarded", sa.Integer(), nullable=False, server_default="0"),
                        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                        sa.UniqueConstraint("user_id", "request_id", name="uq_spin_request"),
                        sa.UniqueConstraint("user_id", "spin_day", name="uq_spin_daily"))
    if "spin_credits" not in tables:
        op.create_table("spin_credits",
                        sa.Column("id", sa.Integer(), primary_key=True),
                        sa.Column("user_id", sa.BigInteger(), nullable=False, index=True),
                        sa.Column("delta", sa.Integer(), nullable=False), sa.Column("kind", sa.String(24), nullable=False),
                        sa.Column("ref", sa.String(64), nullable=False),
                        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                        sa.UniqueConstraint("user_id", "kind", "ref", name="uq_spin_credit_kind_ref"))
    if "referrals" not in tables:
        op.create_table("referrals",
                        sa.Column("id", sa.Integer(), primary_key=True),
                        sa.Column("referrer_id", sa.BigInteger(), nullable=False, index=True),
                        sa.Column("referred_id", sa.BigInteger(), nullable=False, unique=True),
                        sa.Column("status", sa.String(12), nullable=False, server_default="pending"),
                        sa.Column("welcome_points", sa.Integer(), nullable=False, server_default="0"),
                        sa.Column("reward_points", sa.Integer(), nullable=False, server_default="0"),
                        sa.Column("rewarded_order_id", sa.Integer(), nullable=True),
                        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                        sa.Column("rewarded_at", sa.DateTime(timezone=True), nullable=True),
                        sa.CheckConstraint("referrer_id <> referred_id", name="ck_referral_not_self"))

    # --- seed the 8 required wheel prizes once
    if not bind.execute(sa.text("SELECT 1 FROM wheel_prizes LIMIT 1")).first():
        for pos, (kind, value, weight) in enumerate(PRIZES):
            bind.execute(sa.text("INSERT INTO wheel_prizes (kind, value, weight, position, active) VALUES (:k, :v, :w, :p, true)"),
                         dict(k=kind, v=value, w=weight, p=pos))


def downgrade() -> None:
    for t in ("referrals", "spin_credits", "wheel_spins", "wheel_prizes"):
        op.drop_table(t)
    op.drop_column("promo_codes", "max_uses_per_user")
    op.drop_column("promo_codes", "listed")
    op.drop_constraint("ck_users_points_nonneg", "users", type_="check")
    op.drop_constraint("uq_points_ledger_kind_ref", "points_ledger", type_="unique")
    for c in ("balance_after", "ref", "kind"):
        op.drop_column("points_ledger", c)
