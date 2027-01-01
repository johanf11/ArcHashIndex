-- Point Pro execution defaults at the live hosted Stratum endpoint (arc-standard).

ALTER TABLE public.pro_partner_accounts
  ALTER COLUMN default_pool_url SET DEFAULT 'stratum+tcp://stratum.arcxbt.com:23334';

UPDATE public.pro_partner_accounts
SET default_pool_url = 'stratum+tcp://stratum.arcxbt.com:23334',
    updated_at = NOW()
WHERE default_pool_url = 'stratum+tcp://pool.arcxbt.com:3333';
