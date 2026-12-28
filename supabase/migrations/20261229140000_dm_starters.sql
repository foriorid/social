-- A question shown as a button when someone opens a new chat (Instagram "ice breakers", at most 4 per account); tapping it starts the automation.
alter table public.dm_automations add column starter text not null default '' check (char_length(starter) <= 80);
