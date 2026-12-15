-- Client WhatsApp triggered outside 08:00-21:30 WIB waits here; gcal's cron branch (job "wa") sends it at 08:00 WIB.
create table if not exists private.wa_queue (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  target text not null,
  message text not null,
  send_at timestamptz not null,
  sent_at timestamptz,
  attempts int not null default 0,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists wa_queue_due on private.wa_queue (send_at) where sent_at is null;
alter table private.wa_queue enable row level security;

-- 08:00, 08:10 and 08:20 WIB (01:xx UTC): the later runs retry anything Fonnte refused.
select cron.unschedule('wa-queue') where exists (select 1 from cron.job where jobname = 'wa-queue');
select cron.schedule('wa-queue', '0,10,20 1 * * *', $$
  select net.http_post(
    url := 'https://ojfezodyjvlzexxqbgak.supabase.co/functions/v1/gcal',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-backup-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'backup_cron_key')),
    body := '{"job":"wa"}'::jsonb,
    timeout_milliseconds := 120000)
$$);
