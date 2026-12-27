-- Auto DM uses the account and token connected on the Konten page. dm_ready: Meta accepted the comment and DM subscription.
alter table public.ig_accounts add column dm_ready boolean not null default false;
insert into public.ig_accounts (workspace_id, ig_user_id) select workspace_id, ig_user_id from private.ig_tokens
  on conflict (workspace_id) do update set ig_user_id = excluded.ig_user_id;
-- Only the server writes this now.
revoke insert, update on table public.ig_accounts from authenticated;
