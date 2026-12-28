-- =============================================================================
-- Migration: 008_pg_cron_github_harvest.sql
-- Purpose:
--   1. Enables pg_cron and pg_net on Supabase for rock-solid 15-minute harvest
--      dispatching (eliminating GitHub Actions' best-effort `on: schedule` drops).
--   2. Creates a private SECURITY DEFINER helper `private.trigger_github_harvest()`
--      that reads the fine-grained GitHub PAT from Supabase Vault
--      (`name = 'github_actions_dispatch_pat'`) and POSTs a `workflow_dispatch`
--      event to `johanf11/ArcHashIndex` (`harvest.yml` on `main`).
--   3. Schedules `arc-hash-index-harvest-15m` every 15 minutes (`*/15 * * * *`).
--
-- One-time setup after applying this migration (in Supabase SQL Editor or Vault UI):
--   select vault.create_secret(
--     'github_pat_YOUR_FINE_GRAINED_TOKEN',
--     'github_actions_dispatch_pat',
--     'Fine-grained GitHub PAT (Actions: Read and write on johanf11/ArcHashIndex)'
--   );
-- =============================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.trigger_github_harvest()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  gh_token text;
  req_id bigint;
begin
  select decrypted_secret
    into gh_token
  from vault.decrypted_secrets
  where name = 'github_actions_dispatch_pat'
  limit 1;

  if gh_token is null or length(trim(gh_token)) = 0 then
    raise notice 'ArcHashIndex pg_cron: Vault secret "github_actions_dispatch_pat" not found; skipping dispatch.';
    return null;
  end if;

  select net.http_post(
    url := 'https://api.github.com/repos/johanf11/ArcHashIndex/actions/workflows/harvest.yml/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || trim(gh_token),
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'ArcHashIndex-Supabase-Cron/1.0',
      'Content-Type', 'application/json'
    ),
    body := jsonb_build_object('ref', 'main'),
    timeout_milliseconds := 10000
  ) into req_id;

  return req_id;
end;
$$;

revoke all on function private.trigger_github_harvest() from public, anon, authenticated;

-- Idempotently (re-)schedule the 15-minute harvest trigger
do $$
declare
  existing_job_id bigint;
begin
  select jobid into existing_job_id
  from cron.job
  where jobname = 'arc-hash-index-harvest-15m'
  limit 1;

  if existing_job_id is not null then
    perform cron.unschedule(existing_job_id);
  end if;

  perform cron.schedule(
    'arc-hash-index-harvest-15m',
    '*/15 * * * *',
    $job$select private.trigger_github_harvest();$job$
  );
end $$;
