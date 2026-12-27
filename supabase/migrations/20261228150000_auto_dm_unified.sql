-- Auto DM uses the account connected in Konten (private.ig_tokens). It checks new comments and DMs every minute,
-- so it works without a webhook; a webhook, when set up, only makes it instant.
alter table public.ig_accounts
  add column polled_at timestamptz,      -- last check
  add column last_event_at timestamptz,  -- last signed webhook
  add column dm_error text;              -- why the last check failed, null when it worked
-- The server writes this table now; nobody needs to type the account id any more.
revoke insert, update on table public.ig_accounts from authenticated;

select cron.schedule('ig-dm', '* * * * *', $$
  select net.http_post(
    url := 'https://ojfezodyjvlzexxqbgak.supabase.co/functions/v1/ig-webhook',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-backup-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'backup_cron_key')),
    body := '{"job":"poll"}'::jsonb,
    timeout_milliseconds := 55000)
  where exists (select 1 from public.dm_automations a join private.ig_tokens t on t.workspace_id = a.workspace_id where a.active)
$$);
