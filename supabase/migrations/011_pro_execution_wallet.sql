-- =============================================================================
-- Arc Hash Index: Dual-Mode TideHash Execution ($500 Hard Cap)
-- =============================================================================
-- Supports BOTH execution paths for Pro users while protecting the operator:
--   1. Pay-Per-Order Exact Invoice (zero stored balance, BTC / XBT / USDC)
--   2. Capped Prepaid Balance (strictly pre-funded, $500.00 hard max balance)
-- Both paths enforce a $500 max per order and per user 24h cap, unique
-- (asset, txid) replay protection, and server-side service-role-only access.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.pro_partner_accounts (
  xbt_address      TEXT PRIMARY KEY,
  passphrase_hash  TEXT NOT NULL,
  balance_usd      NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (balance_usd >= 0 AND balance_usd <= 500),
  default_pool_url TEXT NOT NULL DEFAULT 'stratum+tcp://pool.arcxbt.com:3333',
  default_worker   TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Pre-fund deposits toward a user's capped ($500 max) prepaid balance
CREATE TABLE IF NOT EXISTS public.pro_partner_deposits (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  xbt_address           TEXT NOT NULL REFERENCES public.pro_partner_accounts(xbt_address) ON DELETE CASCADE,
  asset                 TEXT NOT NULL CHECK (asset IN ('BTC', 'XBT', 'USDC')),
  network               TEXT,
  deposit_address       TEXT NOT NULL,
  quoted_usd            NUMERIC(12, 2) NOT NULL CHECK (quoted_usd > 0 AND quoted_usd <= 500),
  expected_asset_amount NUMERIC(20, 8) NOT NULL CHECK (expected_asset_amount > 0),
  spot_rate_usd         NUMERIC(16, 4) NOT NULL CHECK (spot_rate_usd > 0),
  txid                  TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'credited', 'rejected')),
  review_note           TEXT,
  reviewed_at           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (asset, txid)
);

CREATE INDEX IF NOT EXISTS idx_pro_partner_deposits_addr_created
  ON public.pro_partner_deposits (xbt_address, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pro_partner_deposits_status_created
  ON public.pro_partner_deposits (status, created_at DESC);

-- Unified order records covering BOTH Pay-Per-Order invoices and Prepaid Balance instant orders
CREATE TABLE IF NOT EXISTS public.pro_order_invoices (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  xbt_address              TEXT NOT NULL REFERENCES public.pro_partner_accounts(xbt_address) ON DELETE CASCADE,
  payment_mode             TEXT NOT NULL DEFAULT 'pay_per_order' CHECK (payment_mode IN ('pay_per_order', 'prepaid_balance')),
  fill_mode                TEXT NOT NULL DEFAULT 'custom' CHECK (fill_mode IN ('one_click', 'custom')),
  price_usd_th_day         NUMERIC(12, 4) NOT NULL CHECK (price_usd_th_day > 0),
  speed_ths                NUMERIC(12, 4) NOT NULL CHECK (speed_ths > 0),
  duration_hours           INTEGER NOT NULL DEFAULT 24 CHECK (duration_hours >= 1 AND duration_hours <= 720),
  pool_url                 TEXT NOT NULL,
  worker                   TEXT NOT NULL DEFAULT '',
  total_usd                NUMERIC(12, 2) NOT NULL CHECK (total_usd > 0 AND total_usd <= 500),
  asset                    TEXT CHECK (asset IN ('BTC', 'XBT', 'USDC')),
  network                  TEXT,
  deposit_address          TEXT,
  expected_asset_amount    NUMERIC(20, 8),
  spot_rate_usd            NUMERIC(16, 4),
  txid                     TEXT,
  status                   TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK (
    status IN ('awaiting_payment', 'payment_submitted', 'dispatched', 'cancelled', 'rejected', 'refunded')
  ),
  tidehash_order_id        TEXT,
  dispatch_idempotency_key TEXT NOT NULL UNIQUE,
  refund_owed_usd          NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (refund_owed_usd >= 0),
  review_note              TEXT,
  reviewed_at              TIMESTAMPTZ,
  dispatched_at            TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pro_order_invoices_addr_created
  ON public.pro_order_invoices (xbt_address, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pro_order_invoices_status_created
  ON public.pro_order_invoices (status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pro_order_invoices_asset_txid_unique
  ON public.pro_order_invoices (asset, txid)
  WHERE txid IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pro_order_invoices_tidehash_order_id
  ON public.pro_order_invoices (tidehash_order_id)
  WHERE tidehash_order_id IS NOT NULL;

-- Immutable prepaid balance ledger (deposit credits, instant order debits, cancel refunds)
CREATE TABLE IF NOT EXISTS public.pro_partner_ledger (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  xbt_address       TEXT NOT NULL REFERENCES public.pro_partner_accounts(xbt_address) ON DELETE CASCADE,
  entry_type        TEXT NOT NULL CHECK (entry_type IN ('deposit_credit', 'order_debit', 'cancel_refund', 'adjustment')),
  amount_usd        NUMERIC(12, 2) NOT NULL,
  balance_after_usd NUMERIC(12, 2) NOT NULL CHECK (balance_after_usd >= 0 AND balance_after_usd <= 500),
  order_id          TEXT,
  reference         TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pro_partner_ledger_addr_created
  ON public.pro_partner_ledger (xbt_address, created_at DESC);

ALTER TABLE public.pro_partner_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pro_partner_deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pro_order_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pro_partner_ledger ENABLE ROW LEVEL SECURITY;
