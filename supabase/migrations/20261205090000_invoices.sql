-- Invoices for projects (DP + pelunasan) and the workspace's billing settings. Owner/Admin only: editors cannot
-- read or change them. The client's gallery page reads its invoice through the gallery Edge Function.
-- `data` is what the admin edits (number, items, DP %); `state` is changed only by the Edge Functions
-- (issued stages, payments), so an admin's edit never overwrites a payment the client just made.
create table public.invoices (
  gallery_id uuid primary key references public.galleries (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  state jsonb not null default '{"payments": []}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index invoices_workspace_idx on public.invoices (workspace_id);
alter table public.invoices enable row level security;
create policy "invoices: admins read" on public.invoices for select to authenticated using ((select public.has_workspace_role(workspace_id, 'admin')));
create policy "invoices: admins insert" on public.invoices for insert to authenticated
  with check ((select public.has_workspace_role(workspace_id, 'admin')) and exists (select 1 from public.galleries g where g.id = gallery_id and g.workspace_id = invoices.workspace_id));
create policy "invoices: admins update" on public.invoices for update to authenticated
  using ((select public.has_workspace_role(workspace_id, 'admin'))) with check ((select public.has_workspace_role(workspace_id, 'admin')));
create policy "invoices: admins delete" on public.invoices for delete to authenticated using ((select public.has_workspace_role(workspace_id, 'admin')));
-- Admins edit `data` only; `state` (payments) goes through the server.
revoke all on public.invoices from anon, authenticated;
grant select, delete on public.invoices to authenticated;
grant insert (gallery_id, workspace_id, data), update (data, updated_at) on public.invoices to authenticated;

-- Company details, bank account, invoice numbering and who may confirm payments from Discord.
create table public.billing_settings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.billing_settings enable row level security;
create policy "billing: admins read" on public.billing_settings for select to authenticated using ((select public.has_workspace_role(workspace_id, 'admin')));
create policy "billing: admins insert" on public.billing_settings for insert to authenticated with check ((select public.has_workspace_role(workspace_id, 'admin')));
create policy "billing: admins update" on public.billing_settings for update to authenticated using ((select public.has_workspace_role(workspace_id, 'admin'))) with check ((select public.has_workspace_role(workspace_id, 'admin')));
revoke all on public.billing_settings from anon, authenticated;
grant select, insert, update on public.billing_settings to authenticated;

-- Transfer receipts uploaded by clients (private; admins open them through short-lived signed links).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do nothing;
