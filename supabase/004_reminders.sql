-- Apple Reminders on the admin home screen.
-- A job on the Mac (scripts/reminders-sync/) copies open reminders into public.reminders every hour:
-- overdue ones, and everything due from today through the end of next week.
-- Only the title, list name and due date/time are copied. Nothing else leaves the Mac.
--
-- Only admin accounts can read the table. Nobody can write it through the website:
-- the Mac job calls public.sync_reminders() with its own sync token. The database stores only
-- a SHA-256 hash of that token, in a schema the API does not expose, and the token can do
-- nothing except replace the reminders. The token itself lives in the Mac's Keychain.
-- Run after 003_morning_brief.sql.

-- ---------- Greeting name ----------
-- Optional name for the home screen greeting ("Good morning, <greeting_name>"). Falls back to name.
alter table public.family_members add column if not exists greeting_name text;
-- Set it (edit and run separately):
-- update public.family_members set greeting_name = 'Name' where is_admin;

-- ---------- Reminders ----------
create table if not exists public.reminders (
  id        bigint generated always as identity primary key,
  title     text not null check (char_length(title) between 1 and 500),
  list_name text not null check (char_length(list_name) between 1 and 200),
  due_date  date not null,
  due_time  time,                       -- null = all-day reminder
  synced_at timestamptz not null default now()
);
create index if not exists reminders_due on public.reminders (due_date, due_time);

-- One row: when the Mac last synced, and which days it covered.
create table if not exists public.reminders_sync (
  id          int primary key default 1 check (id = 1),
  synced_at   timestamptz not null,
  window_from date not null,
  window_to   date not null
);

alter table public.reminders      enable row level security;
alter table public.reminders_sync enable row level security;

-- Read: admin only. No insert/update/delete policies, so the app and API cannot write.
drop policy if exists "admin reads reminders" on public.reminders;
create policy "admin reads reminders" on public.reminders
  for select to authenticated using (public.is_admin());
drop policy if exists "admin reads reminders sync" on public.reminders_sync;
create policy "admin reads reminders sync" on public.reminders_sync
  for select to authenticated using (public.is_admin());

revoke all on public.reminders, public.reminders_sync from anon, authenticated;
grant select on public.reminders, public.reminders_sync to authenticated;

-- ---------- Sync token (hash only, not exposed to the API) ----------
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.sync_tokens (
  name       text primary key,
  token_hash text not null,             -- hex SHA-256 of the token
  created_at timestamptz not null default now()
);
-- Set or rotate the token hash (the install script prints the hash, never the token):
-- insert into private.sync_tokens (name, token_hash) values ('reminders', '<hash>')
-- on conflict (name) do update set token_hash = excluded.token_hash, created_at = now();

-- ---------- Sync function ----------
-- p_rows: [{ "title": "...", "list": "...", "due_date": "YYYY-MM-DD", "due_time": "HH:MM" | null }]
-- Replaces every stored reminder with p_rows in one transaction.
create or replace function public.sync_reminders(p_token text, p_rows jsonb, p_from date, p_to date)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  n int;
begin
  if p_token is null or not exists (
    select 1 from private.sync_tokens
    where name = 'reminders' and token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 1000 then
    raise exception 'p_rows must be an array of at most 1000 reminders';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) e
             where jsonb_typeof(e) <> 'object'
                or exists (select 1 from jsonb_object_keys(e) k where k not in ('title', 'list', 'due_date', 'due_time'))) then
    raise exception 'only title, list, due_date and due_time are accepted';
  end if;

  delete from public.reminders where true;
  insert into public.reminders (title, list_name, due_date, due_time)
  select e ->> 'title', e ->> 'list', (e ->> 'due_date')::date, nullif(e ->> 'due_time', '')::time
  from jsonb_array_elements(p_rows) e;
  get diagnostics n = row_count;

  insert into public.reminders_sync (id, synced_at, window_from, window_to)
  values (1, now(), p_from, p_to)
  on conflict (id) do update set synced_at = excluded.synced_at, window_from = excluded.window_from, window_to = excluded.window_to;
  return n;
end;
$$;
revoke all on function public.sync_reminders(text, jsonb, date, date) from public;
grant execute on function public.sync_reminders(text, jsonb, date, date) to anon, authenticated;
