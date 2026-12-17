-- Allow the Firebase service account used to publish projects to showcase.forior.id.
alter table private.user_secrets drop constraint user_secrets_name_check;
alter table private.user_secrets add constraint user_secrets_name_check check (name = any (array[
  'anthropic', 'google', 'meta_token', 'ig_user_id', 'meta_app_secret', 'google_client_id', 'google_client_secret',
  'discord_webhook', 'discord_bot', 'discord_public_key', 'fonnte', 'doku_client', 'doku_secret', 'showcase_sa'
]));
