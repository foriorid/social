-- Brand & Dokumen: documents clients often ask for, each behind a link that never changes (/dokumen/<slug>/).
-- kind 'pricelist' has no file: the page shows the workspace's current pricelist (Penawaran > Pricelist).
-- Files live in the public `quotes` bucket under doc/<workspace>/, so the Drive backup already includes them.
create table public.documents (
  slug text primary key check (slug ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  kind text not null check (kind in ('pricelist', 'file')),
  path text,
  size bigint not null default 0 check (size >= 0),
  opens integer not null default 0,
  last_open_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint documents_path check (case kind when 'pricelist' then path is null
    else path is not null and path ~ ('^doc/' || workspace_id::text || '/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$') end)
);
create index documents_ws on public.documents (workspace_id, created_at);
alter table public.documents enable row level security;
create policy "documents: admins read" on public.documents for select to authenticated using ((select public.has_workspace_role(workspace_id, 'admin')));
create policy "documents: admins insert" on public.documents for insert to authenticated with check ((select public.has_workspace_role(workspace_id, 'admin')));
create policy "documents: admins update" on public.documents for update to authenticated
  using ((select public.has_workspace_role(workspace_id, 'admin'))) with check ((select public.has_workspace_role(workspace_id, 'admin')));
create policy "documents: admins delete" on public.documents for delete to authenticated using ((select public.has_workspace_role(workspace_id, 'admin')));
revoke all on table public.documents from anon, authenticated;
grant select, delete on table public.documents to authenticated;
grant insert (slug, workspace_id, title, kind, path, size) on table public.documents to authenticated;
grant update (title, path, size, updated_at) on table public.documents to authenticated;

create policy "documents: admins upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'quotes' and name ~ '^doc/[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$'
    and (select public.has_workspace_role((substring(name from '^doc/([0-9a-f-]{36})/'))::uuid, 'admin')));
create policy "documents: admins list files" on storage.objects for select to authenticated
  using (bucket_id = 'quotes' and name ~ '^doc/[0-9a-f-]{36}/' and (select public.has_workspace_role((substring(name from '^doc/([0-9a-f-]{36})/'))::uuid, 'admin')));
create policy "documents: admins remove files" on storage.objects for delete to authenticated
  using (bucket_id = 'quotes' and name ~ '^doc/[0-9a-f-]{36}/' and (select public.has_workspace_role((substring(name from '^doc/([0-9a-f-]{36})/'))::uuid, 'admin')));

-- What the public page may see of one document. p_count adds one to "Dibuka n×".
create function public.open_document(p_slug text, p_count boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare d public.documents;
begin
  select * into d from public.documents where slug = p_slug;
  if not found then return null; end if;
  if p_count then update public.documents set opens = opens + 1, last_open_at = now() where slug = p_slug; end if;
  return jsonb_build_object('title', d.title, 'kind', d.kind, 'path', d.path, 'size', d.size,
    'packages', case when d.kind = 'pricelist' then (select s.value from public.app_state s where s.workspace_id = d.workspace_id and s.key = 'pricelist') end);
end $$;
revoke execute on function public.open_document(text, boolean) from public;
grant execute on function public.open_document(text, boolean) to anon, authenticated;
