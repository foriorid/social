-- Settings › Notifikasi (team Discord on/off) may only be changed by Owner/Admin; everyone in the workspace can still read it.
create policy "app_state: discordEvents admin insert" on public.app_state as restrictive for insert to authenticated
  with check (key <> 'discordEvents' or (select public.has_workspace_role(workspace_id, 'admin')));
create policy "app_state: discordEvents admin update" on public.app_state as restrictive for update to authenticated
  using (key <> 'discordEvents' or (select public.has_workspace_role(workspace_id, 'admin')))
  with check (key <> 'discordEvents' or (select public.has_workspace_role(workspace_id, 'admin')));
create policy "app_state: discordEvents admin delete" on public.app_state as restrictive for delete to authenticated
  using (key <> 'discordEvents' or (select public.has_workspace_role(workspace_id, 'admin')));
