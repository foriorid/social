-- Two price levels: Corp (general, app_state key `pricelist`) and Lux (hotels and luxury, key `pricelistLux`).
alter table public.documents add column level text not null default 'corp' check (level in ('corp', 'lux'));
grant insert (level) on table public.documents to authenticated;

create or replace function public.open_document(p_slug text, p_count boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare d public.documents;
begin
  select * into d from public.documents where slug = p_slug;
  if not found then return null; end if;
  if p_count then update public.documents set opens = opens + 1, last_open_at = now() where slug = p_slug; end if;
  return jsonb_build_object('title', d.title, 'kind', d.kind, 'level', d.level, 'path', d.path, 'size', d.size,
    'packages', case when d.kind = 'pricelist' then (select s.value from public.app_state s where s.workspace_id = d.workspace_id
      and s.key = case d.level when 'lux' then 'pricelistLux' else 'pricelist' end) end);
end $$;

-- Auto DM can ask a question first ("Rumah / Villa / Hotel?"); every answer has its own message and link.
alter table public.dm_automations add column choices jsonb not null default '[]'
  check (jsonb_typeof(choices) = 'array' and jsonb_array_length(choices) <= 6);
