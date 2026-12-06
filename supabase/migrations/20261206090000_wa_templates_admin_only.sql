-- Settings › Notifikasi (client WhatsApp templates) may only be changed by Owner/Admin; everyone in the workspace can still read it.
create policy "app_state: waTemplates admin insert" on public.app_state as restrictive for insert to authenticated
  with check (key <> 'waTemplates' or (select public.has_workspace_role(workspace_id, 'admin')));
create policy "app_state: waTemplates admin update" on public.app_state as restrictive for update to authenticated
  using (key <> 'waTemplates' or (select public.has_workspace_role(workspace_id, 'admin')))
  with check (key <> 'waTemplates' or (select public.has_workspace_role(workspace_id, 'admin')));
create policy "app_state: waTemplates admin delete" on public.app_state as restrictive for delete to authenticated
  using (key <> 'waTemplates' or (select public.has_workspace_role(workspace_id, 'admin')));
