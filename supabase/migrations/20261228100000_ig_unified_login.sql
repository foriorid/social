-- Unified Login tokens usually never expire (null), so there is no renewal any more; ig-daily only deletes old files.
alter table private.ig_tokens alter column expires_at drop not null;
