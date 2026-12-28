-- =============================================================================
-- Migration: 004_ahi_v2_data_lake.sql
-- Description:
--   Establishes the isolated Arc Hash Index 2.0 Data Lake (`ahi_v2` schema)
--   strictly scoped to `chain_id = 'xbt_blake2b'` with zero modifications to
--   `public.survey_snapshots`, `public.raw_listings`, or the 22-column A-V CSV
--   contract in `/api/v1/arc-hash-index.csv`.
--
--   Tables created:
--     1. ahi_v2.hashprice_series
--     2. ahi_v2.onchain_epochs
--     3. ahi_v2.market_microstructure
--     4. ahi_v2.pool_telemetry
--
--   Security:
--     - RLS enabled on all 4 tables
--     - All privileges revoked from public, anon, and authenticated
--     - Full access granted strictly to service_role
-- =============================================================================

begin;

create schema if not exists ahi_v2;

-- -----------------------------------------------------------------------------
-- 1. ahi_v2.hashprice_series
-- -----------------------------------------------------------------------------
create table if not exists ahi_v2.hashprice_series (
  id           bigint generated always as identity primary key,
  chain_id     text not null default 'xbt_blake2b',
  snapshot_ts  timestamptz not null,
  usd_th_day   numeric,
  btc_th_day   numeric,
  sats_th_day  numeric,
  vol_24h_pct  numeric,
  vol_7d_pct   numeric,
  vol_30d_pct  numeric,
  eff_75_sats  numeric,
  eff_80_sats  numeric,
  eff_85_sats  numeric,
  eff_90_sats  numeric,
  created_at   timestamptz not null default now(),

  constraint hashprice_series_chain_id_chk
    check (chain_id ~ '^[a-z0-9_]+$'),
  constraint uq_hashprice_series_chain_ts
    unique (chain_id, snapshot_ts)
);

comment on table ahi_v2.hashprice_series is
  'Arc Hash Index 2.0 time-series hashprice benchmarks, rolling realized volatility, and delivered-efficiency tiers (75/80/85/90% with 3% fee). Service-role only.';

create index if not exists idx_hashprice_series_chain_ts_desc
  on ahi_v2.hashprice_series (chain_id, snapshot_ts desc);

-- -----------------------------------------------------------------------------
-- 2. ahi_v2.onchain_epochs
-- -----------------------------------------------------------------------------
create table if not exists ahi_v2.onchain_epochs (
  id                   bigint generated always as identity primary key,
  chain_id             text not null default 'xbt_blake2b',
  snapshot_ts          timestamptz not null,
  block_height         bigint,
  difficulty           numeric,
  block_reward         numeric,
  network_hashrate_ths numeric,
  avg_block_time_sec   numeric,
  epoch_progress_pct   numeric,
  est_retarget_pct     numeric,
  est_retarget_ts      timestamptz,
  fee_share_pct        numeric,
  mempool_tx_count     integer,
  created_at           timestamptz not null default now(),

  constraint onchain_epochs_chain_id_chk
    check (chain_id ~ '^[a-z0-9_]+$'),
  constraint uq_onchain_epochs_chain_ts
    unique (chain_id, snapshot_ts)
);

comment on table ahi_v2.onchain_epochs is
  'Arc Hash Index 2.0 on-chain difficulty epoch, block time, retarget, and mempool telemetry. Service-role only.';

create index if not exists idx_onchain_epochs_chain_ts_desc
  on ahi_v2.onchain_epochs (chain_id, snapshot_ts desc);

-- -----------------------------------------------------------------------------
-- 3. ahi_v2.market_microstructure
-- -----------------------------------------------------------------------------
create table if not exists ahi_v2.market_microstructure (
  id                           bigint generated always as identity primary key,
  chain_id                     text not null default 'xbt_blake2b',
  snapshot_ts                  timestamptz not null,
  rent_p10                     numeric,
  rent_p25                     numeric,
  rent_p50_available           numeric,
  rent_p50_rented              numeric,
  rent_p75                     numeric,
  rent_p90                     numeric,
  bid_ask_spread_sats          numeric,
  newly_rented_th              numeric,
  released_th                  numeric,
  turnover_rate_pct            numeric,
  implied_vol_usd_24h          numeric,
  spot_vol_usd_24h             numeric,
  unique_owners_count          integer,
  owner_concentration_top5_pct numeric,
  hhi_score                    numeric,
  created_at                   timestamptz not null default now(),

  constraint market_microstructure_chain_id_chk
    check (chain_id ~ '^[a-z0-9_]+$'),
  constraint uq_market_microstructure_chain_ts
    unique (chain_id, snapshot_ts)
);

comment on table ahi_v2.market_microstructure is
  'Arc Hash Index 2.0 rental order-book percentiles, bid-ask spread, hash velocity, and owner concentration (HHI). Service-role only.';

create index if not exists idx_market_microstructure_chain_ts_desc
  on ahi_v2.market_microstructure (chain_id, snapshot_ts desc);

-- -----------------------------------------------------------------------------
-- 4. ahi_v2.pool_telemetry (Bridge table for SURF Index)
-- -----------------------------------------------------------------------------
create table if not exists ahi_v2.pool_telemetry (
  id                     bigint generated always as identity primary key,
  chain_id               text not null default 'xbt_blake2b',
  snapshot_ts            timestamptz not null,
  pool_name              text not null,
  share_hashrate_pct     numeric,
  blocks_found_24h       integer,
  avg_fee_per_block      numeric,
  pool_delivered_eff_pct numeric,
  payout_method          text,
  created_at             timestamptz not null default now(),

  constraint pool_telemetry_chain_id_chk
    check (chain_id ~ '^[a-z0-9_]+$'),
  constraint uq_pool_telemetry_chain_ts_pool
    unique (chain_id, snapshot_ts, pool_name)
);

comment on table ahi_v2.pool_telemetry is
  'Arc Hash Index 2.0 mining pool telemetry and delivered efficiency scaffold for SURF Index. Service-role only.';

create index if not exists idx_pool_telemetry_chain_ts_desc
  on ahi_v2.pool_telemetry (chain_id, snapshot_ts desc);

-- -----------------------------------------------------------------------------
-- Security Hardening & Access Control (Strict service_role-only RLS)
-- -----------------------------------------------------------------------------
alter table ahi_v2.hashprice_series enable row level security;
alter table ahi_v2.onchain_epochs enable row level security;
alter table ahi_v2.market_microstructure enable row level security;
alter table ahi_v2.pool_telemetry enable row level security;

revoke all on schema ahi_v2 from public, anon, authenticated;
revoke all on all tables in schema ahi_v2 from public, anon, authenticated;
revoke all on all sequences in schema ahi_v2 from public, anon, authenticated;
revoke all on all functions in schema ahi_v2 from public, anon, authenticated;

alter default privileges in schema ahi_v2
  revoke all on tables from public, anon, authenticated;
alter default privileges in schema ahi_v2
  revoke all on sequences from public, anon, authenticated;
alter default privileges in schema ahi_v2
  revoke all on functions from public, anon, authenticated;

grant usage on schema ahi_v2 to service_role;
grant all privileges on all tables in schema ahi_v2 to service_role;
grant all privileges on all sequences in schema ahi_v2 to service_role;

alter default privileges in schema ahi_v2
  grant all on tables to service_role;
alter default privileges in schema ahi_v2
  grant all on sequences to service_role;

drop policy if exists service_role_all_hashprice_series on ahi_v2.hashprice_series;
create policy service_role_all_hashprice_series
  on ahi_v2.hashprice_series
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists service_role_all_onchain_epochs on ahi_v2.onchain_epochs;
create policy service_role_all_onchain_epochs
  on ahi_v2.onchain_epochs
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists service_role_all_market_microstructure on ahi_v2.market_microstructure;
create policy service_role_all_market_microstructure
  on ahi_v2.market_microstructure
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists service_role_all_pool_telemetry on ahi_v2.pool_telemetry;
create policy service_role_all_pool_telemetry
  on ahi_v2.pool_telemetry
  for all
  to service_role
  using (true)
  with check (true);

-- Expose ahi_v2 to PostgREST so service_role clients (`supabase.schema("ahi_v2")`)
-- can read/write while anon & authenticated continue to receive 42501 permission denied.
alter role authenticator set pgrst.db_schemas = 'public, graphql_public, ahi_v2';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';

commit;
