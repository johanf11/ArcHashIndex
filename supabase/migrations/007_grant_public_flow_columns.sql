-- =============================================================================
-- Migration: 007_grant_public_flow_columns.sql
-- Purpose:
--   Grants column-level SELECT on the non-sensitive v2.0 flow/velocity columns
--   and schema_version on public.survey_snapshots to anon and authenticated so
--   the public delayed chart and /api/v1/pricing can read them directly under
--   the existing 30-minute delayed RLS policy.
--   All Pro-only columns and raw_listings remain strictly service_role only.
-- =============================================================================

begin;

grant select (
  newly_rented_th,
  implied_vol_usd_24h,
  turnover_rate_pct,
  schema_version
) on table public.survey_snapshots to anon, authenticated;

commit;
