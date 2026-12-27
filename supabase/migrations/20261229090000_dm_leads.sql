-- Auto DM hands people who asked for the pricelist to the admin: after the link it asks where the property is and a WhatsApp number.
alter table public.dm_automations add column lead jsonb check (lead is null or jsonb_typeof(lead) = 'object');

create table public.dm_leads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  automation_id uuid references public.dm_automations (id) on delete set null,
  ig_user text not null,
  username text not null default '',
  answer text not null default '',
  messages text not null default '' check (char_length(messages) <= 1000),
  phone text check (phone ~ '^\d{8,15}$'),
  -- asked: waiting for place and number; asked_phone: asked once more for the number; done: up to the admin.
  state text not null default 'asked' check (state in ('asked', 'asked_phone', 'done')),
  status text not null default 'Baru' check (status in ('Baru', 'Dibalas', 'Penawaran', 'Deal', 'Batal')),
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, ig_user)
);
create index dm_leads_ws on public.dm_leads (workspace_id, updated_at desc);
alter table public.dm_leads enable row level security;
create policy "dm_leads: members read" on public.dm_leads for select to authenticated using ((select public.has_workspace_role(workspace_id, 'editor')));
create policy "dm_leads: members set status" on public.dm_leads for update to authenticated
  using ((select public.has_workspace_role(workspace_id, 'editor'))) with check ((select public.has_workspace_role(workspace_id, 'editor')));
create policy "dm_leads: admins delete" on public.dm_leads for delete to authenticated using ((select public.has_workspace_role(workspace_id, 'admin')));
revoke all on table public.dm_leads from anon, authenticated;
grant select, delete, update (status) on table public.dm_leads to authenticated;

-- Who is told, and since when unanswered DMs are reported (null = off). Written by ig-webhook only.
alter table public.ig_accounts add column admin_wa text check (admin_wa ~ '^\d{8,15}$'), add column alert_since timestamptz;

alter table public.dm_events drop constraint dm_events_kind_check;
alter table public.dm_events add constraint dm_events_kind_check check (kind in ('triggered', 'dm_sent', 'gated', 'link_sent', 'error', 'lead', 'alert'));
