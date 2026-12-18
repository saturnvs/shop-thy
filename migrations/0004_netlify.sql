-- Run once on a fresh database (Neon, Supabase, any Postgres). Safe to run a second time.
-- Same schema as backend/migrations 0001 + 0002 + 0003, plus bot_state for the Netlify version's admin panel.

CREATE TABLE IF NOT EXISTS users (
  id bigint PRIMARY KEY,
  username varchar(64),
  first_name varchar(128),
  last_name varchar(128),
  language_code varchar(16),
  points integer NOT NULL DEFAULT 0,
  last_checkin timestamptz,
  is_banned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_users_username ON users (username);
ALTER TABLE users DROP CONSTRAINT IF EXISTS ck_users_points_nonneg;
ALTER TABLE users ADD CONSTRAINT ck_users_points_nonneg CHECK (points >= 0);

CREATE TABLE IF NOT EXISTS categories (
  id serial PRIMARY KEY,
  name varchar(64) NOT NULL,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS products (
  id serial PRIMARY KEY,
  category_id integer REFERENCES categories (id) ON DELETE SET NULL,
  title varchar(120) NOT NULL,
  description text NOT NULL DEFAULT '',
  price integer NOT NULL,
  sale_price integer,
  sale_starts_at timestamptz,
  sale_ends_at timestamptz,
  media_file_id varchar(256),
  media_unique_id varchar(128),
  media_type varchar(16),
  file_id varchar(256),
  file_kind varchar(16),
  file_name varchar(256),
  delivery_text text,
  stock integer,
  available_from timestamptz,
  available_until timestamptz,
  active boolean NOT NULL DEFAULT true,
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS promo_codes (
  id serial PRIMARY KEY,
  code varchar(40) NOT NULL UNIQUE,
  percent integer NOT NULL,
  max_uses integer,
  max_uses_per_user integer,
  listed boolean NOT NULL DEFAULT false,
  uses integer NOT NULL DEFAULT 0,
  starts_at timestamptz,
  ends_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  owner_user_id bigint,
  product_id integer REFERENCES products (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id serial PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users (id),
  product_id integer NOT NULL REFERENCES products (id),
  list_price integer NOT NULL,
  price_paid integer NOT NULL,
  promo_id integer REFERENCES promo_codes (id),
  status varchar(16) NOT NULL DEFAULT 'pending',
  charge_id varchar(256) UNIQUE,
  points_earned integer NOT NULL DEFAULT 0,
  delivery_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  delivered_at timestamptz,
  refunded_at timestamptz
);
CREATE INDEX IF NOT EXISTS ix_orders_user_id ON orders (user_id);
CREATE INDEX IF NOT EXISTS ix_orders_product_id ON orders (product_id);
CREATE INDEX IF NOT EXISTS ix_orders_status ON orders (status);

CREATE TABLE IF NOT EXISTS transactions (
  id serial PRIMARY KEY,
  order_id integer REFERENCES orders (id),
  user_id bigint NOT NULL,
  kind varchar(16) NOT NULL,
  amount integer NOT NULL,
  charge_id varchar(256) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_tx_charge_kind UNIQUE (charge_id, kind)
);
CREATE INDEX IF NOT EXISTS ix_transactions_order_id ON transactions (order_id);
CREATE INDEX IF NOT EXISTS ix_transactions_user_id ON transactions (user_id);

CREATE TABLE IF NOT EXISTS points_ledger (
  id serial PRIMARY KEY,
  user_id bigint NOT NULL,
  delta integer NOT NULL,
  reason varchar(160) NOT NULL,
  kind varchar(32) NOT NULL DEFAULT 'misc',
  ref varchar(64),
  balance_after integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_points_ledger_kind_ref UNIQUE (user_id, kind, ref)
);
CREATE INDEX IF NOT EXISTS ix_points_ledger_user_id ON points_ledger (user_id);

CREATE TABLE IF NOT EXISTS favorites (
  user_id bigint NOT NULL,
  product_id integer NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, product_id)
);

CREATE TABLE IF NOT EXISTS rewards (
  id serial PRIMARY KEY,
  name varchar(80) NOT NULL,
  description text NOT NULL DEFAULT '',
  cost_points integer NOT NULL,
  percent integer NOT NULL,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS tickets (
  id serial PRIMARY KEY,
  user_id bigint NOT NULL,
  message text NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_tickets_user_id ON tickets (user_id);

CREATE TABLE IF NOT EXISTS wheel_prizes (
  id serial PRIMARY KEY,
  kind varchar(12) NOT NULL,
  value integer NOT NULL,
  weight integer NOT NULL DEFAULT 10,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS wheel_spins (
  id serial PRIMARY KEY,
  user_id bigint NOT NULL,
  request_id varchar(64) NOT NULL,
  source varchar(12) NOT NULL,
  spin_day date,
  prize_id integer REFERENCES wheel_prizes (id) ON DELETE SET NULL,
  prize_kind varchar(12) NOT NULL,
  prize_value integer NOT NULL,
  promo_id integer REFERENCES promo_codes (id) ON DELETE SET NULL,
  points_awarded integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_spin_request UNIQUE (user_id, request_id),
  CONSTRAINT uq_spin_daily UNIQUE (user_id, spin_day)
);
CREATE INDEX IF NOT EXISTS ix_wheel_spins_user_id ON wheel_spins (user_id);

CREATE TABLE IF NOT EXISTS spin_credits (
  id serial PRIMARY KEY,
  user_id bigint NOT NULL,
  delta integer NOT NULL,
  kind varchar(24) NOT NULL,
  ref varchar(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_spin_credit_kind_ref UNIQUE (user_id, kind, ref)
);
CREATE INDEX IF NOT EXISTS ix_spin_credits_user_id ON spin_credits (user_id);

CREATE TABLE IF NOT EXISTS referrals (
  id serial PRIMARY KEY,
  referrer_id bigint NOT NULL,
  referred_id bigint NOT NULL UNIQUE,
  status varchar(12) NOT NULL DEFAULT 'pending',
  welcome_points integer NOT NULL DEFAULT 0,
  reward_points integer NOT NULL DEFAULT 0,
  rewarded_order_id integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  rewarded_at timestamptz,
  CONSTRAINT ck_referral_not_self CHECK (referrer_id <> referred_id)
);
CREATE INDEX IF NOT EXISTS ix_referrals_referrer_id ON referrals (referrer_id);

-- Text or media the bot waits for (admin panel steps, "write your support message")
CREATE TABLE IF NOT EXISTS bot_state (
  user_id bigint PRIMARY KEY,
  step varchar(32) NOT NULL,
  data jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- default Lucky Wheel: probabilities are weights (sum = 100), editable in /admin -> Lucky Wheel
INSERT INTO wheel_prizes (kind, value, weight, position, active)
SELECT v.kind, v.value, v.weight, v.position, true FROM (VALUES
  ('discount', 5, 22, 0), ('points', 10, 30, 1), ('discount', 10, 14, 2), ('points', 25, 14, 3),
  ('discount', 15, 8, 4), ('points', 50, 6, 5), ('discount', 20, 4, 6), ('points', 100, 2, 7)
) AS v(kind, value, weight, position)
WHERE NOT EXISTS (SELECT 1 FROM wheel_prizes);
