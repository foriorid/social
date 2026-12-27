-- Instagram posting: finished files + caption + time per workspace, published by the `ig-publish` Edge Function.

-- One Instagram account per workspace. The token sits in Vault; the browser never reads it back.
create table private.ig_tokens (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  secret_id uuid not null,
  ig_user_id text not null unique,
  username text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);
alter table private.ig_tokens enable row level security;

-- One row = one piece of content: idea (draft) → scheduled → published. Title, files, caption, time; nothing else.
create table public.ig_posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  kind text check (kind in ('feed', 'carousel', 'reels')),
  caption text not null default '' check (char_length(caption) <= 2200),
  -- Paths in the ig-media bucket: "<workspace>/<random>.<jpg|mp4>".
  media text[] not null default '{}' check (cardinality(media) <= 10),
  publish_at timestamptz,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'processing', 'publishing', 'published', 'failed')),
  container_id text,
  ig_media_id text,
  permalink text,
  error text,
  locked_until timestamptz,
  started_at timestamptz,
  published_at timestamptz,
  media_deleted boolean not null default false,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint ig_posts_complete check (status = 'draft' or (publish_at is not null and kind is not null and case kind when 'carousel' then cardinality(media) between 2 and 10 else cardinality(media) = 1 end))
);
create index ig_posts_ws_idx on public.ig_posts (workspace_id, created_at desc);
create index ig_posts_due_idx on public.ig_posts (publish_at) where status in ('scheduled', 'processing', 'publishing');

alter table public.ig_posts enable row level security;
-- The whole team prepares ideas; only owner/admin may schedule, because a scheduled post goes public by itself.
create policy "ig_posts: members read" on public.ig_posts for select to authenticated using ((select public.has_workspace_role(workspace_id, 'editor')));
create policy "ig_posts: insert" on public.ig_posts for insert to authenticated
  with check ((status = 'draft' and (select public.has_workspace_role(workspace_id, 'editor'))) or (status = 'scheduled' and (select public.has_workspace_role(workspace_id, 'admin'))));
create policy "ig_posts: update" on public.ig_posts for update to authenticated
  using ((status = 'draft' and (select public.has_workspace_role(workspace_id, 'editor'))) or (status in ('scheduled', 'failed') and (select public.has_workspace_role(workspace_id, 'admin'))))
  with check ((status = 'draft' and (select public.has_workspace_role(workspace_id, 'editor'))) or (status = 'scheduled' and (select public.has_workspace_role(workspace_id, 'admin'))));
create policy "ig_posts: delete" on public.ig_posts for delete to authenticated
  using ((status = 'draft' and (select public.has_workspace_role(workspace_id, 'editor'))) or (status in ('scheduled', 'failed', 'published') and (select public.has_workspace_role(workspace_id, 'admin'))));
revoke all on table public.ig_posts from anon, authenticated;
grant select, delete on table public.ig_posts to authenticated;
grant insert (workspace_id, title, kind, caption, media, publish_at, status) on table public.ig_posts to authenticated;
grant update (title, kind, caption, media, publish_at, status) on table public.ig_posts to authenticated;

-- Public because Meta fetches the files by URL; names are random. Files are removed 3 days after posting.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ig-media', 'ig-media', true, 52428800, array['image/jpeg', 'video/mp4']) on conflict (id) do nothing;
create policy "ig-media: members upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'ig-media' and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|mp4)$' and (select public.has_workspace_role((split_part(name, '/', 1))::uuid, 'editor')));

-- Every minute, but the function is only called when a post is due.
select cron.schedule('ig-publish', '* * * * *', $$
  select net.http_post(
    url := 'https://ojfezodyjvlzexxqbgak.supabase.co/functions/v1/ig-publish',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-backup-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'backup_cron_key')),
    body := '{"job":"run"}'::jsonb,
    timeout_milliseconds := 120000)
  where exists (select 1 from public.ig_posts where status in ('scheduled', 'processing', 'publishing') and publish_at <= now() and (locked_until is null or locked_until < now()))
$$);
-- 02:20 WIB: renew tokens before their 60 days run out and delete files of posts that are live.
select cron.schedule('ig-daily', '20 19 * * *', $$
  select net.http_post(
    url := 'https://ojfezodyjvlzexxqbgak.supabase.co/functions/v1/ig-publish',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-backup-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'backup_cron_key')),
    body := '{"job":"daily"}'::jsonb,
    timeout_milliseconds := 120000)
  where exists (select 1 from private.ig_tokens)
$$);
