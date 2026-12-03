-- Store temporary physician-facing context (follow-up note, dry weight history,
-- and active problems) on cloud_shares without exposing it to regular patient login.
alter table public.cloud_shares
  add column if not exists share_context jsonb not null default '{}'::jsonb;
