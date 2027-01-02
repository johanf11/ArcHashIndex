-- Add payment_asset and payment_amount_sats to pro_subscriptions so Sat Pass
-- unlocks can be verified and audited on either XBT (Blake2b) or BTC (Bitcoin).

ALTER TABLE public.pro_subscriptions
  ADD COLUMN IF NOT EXISTS payment_asset text NOT NULL DEFAULT 'XBT',
  ADD COLUMN IF NOT EXISTS payment_amount_sats bigint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'pro_subscriptions_payment_asset_chk'
  ) THEN
    ALTER TABLE public.pro_subscriptions
      ADD CONSTRAINT pro_subscriptions_payment_asset_chk
      CHECK (payment_asset IN ('XBT', 'BTC'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'pro_subscriptions_payment_amount_sats_chk'
  ) THEN
    ALTER TABLE public.pro_subscriptions
      ADD CONSTRAINT pro_subscriptions_payment_amount_sats_chk
      CHECK (payment_amount_sats IS NULL OR payment_amount_sats > 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pro_subscriptions_payment_asset_txid
  ON public.pro_subscriptions (payment_asset, payment_txid);
