-- Backup ke Google Drive (Settings › Backup). The gcal function writes `backupDrive`; only Owner/Admin may change it.
create policy "app_state: backupDrive admin insert" on public.app_state as restrictive for insert to authenticated
  with check (key <> 'backupDrive' or (select public.has_workspace_role(workspace_id, 'admin')));
create policy "app_state: backupDrive admin update" on public.app_state as restrictive for update to authenticated
  using (key <> 'backupDrive' or (select public.has_workspace_role(workspace_id, 'admin')))
  with check (key <> 'backupDrive' or (select public.has_workspace_role(workspace_id, 'admin')));
create policy "app_state: backupDrive admin delete" on public.app_state as restrictive for delete to authenticated
  using (key <> 'backupDrive' or (select public.has_workspace_role(workspace_id, 'admin')));

-- Monthly automatic backup: pg_cron calls the gcal function with a random key kept in Vault (never in the repo).
create extension if not exists pg_cron;
create extension if not exists pg_net;
select vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text, 'backup_cron_key', 'gcal function: monthly Drive backup')
where not exists (select 1 from vault.secrets where name = 'backup_cron_key');
-- 19:13 UTC on the 1st = the 2nd at 02:13 WIB, a quiet hour.
select cron.schedule('monthly-drive-backup', '13 19 1 * *', $$
  select net.http_post(
    url := 'https://ojfezodyjvlzexxqbgak.supabase.co/functions/v1/gcal',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-backup-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'backup_cron_key')),
    body := '{}'::jsonb,
    timeout_milliseconds := 300000)
$$);
