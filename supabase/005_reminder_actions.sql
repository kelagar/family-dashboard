-- Act on reminders from the admin home screen: mark done, delete, move to another day,
-- or turn a morning brief item into a new reminder. The change lands in Apple Reminders.
--
-- The site writes each action to public.reminder_actions (admin only). The Mac job
-- (scripts/reminders-sync/) runs every 5 minutes: it takes pending actions with its sync token,
-- applies them in Apple Reminders, reports each result, then re-syncs public.reminders.
-- Morning brief items done or deleted on the site are only hidden there (kind 'dismiss').
-- Run after 004_reminders.sql.

-- ---------- Reminder ID ----------
-- Apple's own identifier for each reminder (an opaque code, no content), so actions hit the right one.
alter table public.reminders add column if not exists reminder_id text;
grant select on public.reminders to authenticated;

-- ---------- Token check, shared by the Mac job's functions ----------
create or replace function private.sync_token_ok(p_token text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_token is not null and exists (
    select 1 from private.sync_tokens
    where name = 'reminders' and token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  );
$$;
revoke all on function private.sync_token_ok(text) from public, anon, authenticated;

-- ---------- Sync: now also takes "id" ----------
-- p_rows: [{ "id": "...", "title": "...", "list": "...", "due_date": "YYYY-MM-DD", "due_time": "HH:MM" | null }]
create or replace function public.sync_reminders(p_token text, p_rows jsonb, p_from date, p_to date)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  n int;
begin
  if not private.sync_token_ok(p_token) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 1000 then
    raise exception 'p_rows must be an array of at most 1000 reminders';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) e
             where jsonb_typeof(e) <> 'object'
                or exists (select 1 from jsonb_object_keys(e) k where k not in ('id', 'title', 'list', 'due_date', 'due_time'))) then
    raise exception 'only id, title, list, due_date and due_time are accepted';
  end if;

  delete from public.reminders where true;
  insert into public.reminders (reminder_id, title, list_name, due_date, due_time)
  select left(e ->> 'id', 200), e ->> 'title', e ->> 'list', (e ->> 'due_date')::date, nullif(e ->> 'due_time', '')::time
  from jsonb_array_elements(p_rows) e;
  get diagnostics n = row_count;

  insert into public.reminders_sync (id, synced_at, window_from, window_to)
  values (1, now(), p_from, p_to)
  on conflict (id) do update set synced_at = excluded.synced_at, window_from = excluded.window_from, window_to = excluded.window_to;
  return n;
end;
$$;

-- ---------- Actions queue ----------
create table if not exists public.reminder_actions (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  -- complete / delete / reschedule: an existing reminder (reminder_id).
  -- create: a new reminder (title, due_date, due_time), e.g. a brief item for another day.
  -- dismiss: hide a morning brief item on the site (brief_date, item_key). Never sent to the Mac.
  kind        text not null check (kind in ('complete', 'delete', 'reschedule', 'create', 'dismiss')),
  reminder_id text check (char_length(reminder_id) <= 200),
  title       text check (char_length(title) <= 500),       -- shown while pending; the title for 'create'
  due_date    date,
  due_time    time,                                         -- null = all day
  brief_date  date,
  item_key    text check (char_length(item_key) <= 500),
  status      text not null default 'pending' check (status in ('pending', 'applied', 'failed', 'not_found')),
  error       text,
  applied_at  timestamptz,
  constraint reminder_actions_shape check (
    case kind
      when 'complete'   then reminder_id is not null
      when 'delete'     then reminder_id is not null
      when 'reschedule' then reminder_id is not null and due_date is not null
      when 'create'     then title is not null and due_date is not null
      when 'dismiss'    then brief_date is not null and item_key is not null
    end
  )
);
create index if not exists reminder_actions_pending on public.reminder_actions (status) where status = 'pending';

alter table public.reminder_actions enable row level security;

-- Admin reads, and adds new actions only: pending ones for the Mac, applied ones for 'dismiss'.
-- No update/delete policies: results come only from the Mac job's function below.
drop policy if exists "admin reads actions" on public.reminder_actions;
create policy "admin reads actions" on public.reminder_actions
  for select to authenticated using (public.is_admin());
drop policy if exists "admin adds actions" on public.reminder_actions;
create policy "admin adds actions" on public.reminder_actions
  for insert to authenticated with check (
    public.is_admin()
    and error is null and applied_at is null
    and ((kind = 'dismiss' and status = 'applied') or (kind <> 'dismiss' and status = 'pending'))
  );

revoke all on public.reminder_actions from anon, authenticated;
grant select on public.reminder_actions to authenticated;
grant insert (kind, reminder_id, title, due_date, due_time, brief_date, item_key, status) on public.reminder_actions to authenticated;

-- ---------- Mac job: take pending actions, report results ----------
create or replace function public.take_reminder_actions(p_token text)
returns setof public.reminder_actions
language plpgsql security definer set search_path = public
as $$
begin
  if not private.sync_token_ok(p_token) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query select * from public.reminder_actions
    where status = 'pending' and kind <> 'dismiss' order by id limit 100;
end;
$$;

create or replace function public.finish_reminder_action(p_token text, p_id bigint, p_status text, p_error text default null)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not private.sync_token_ok(p_token) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_status not in ('applied', 'failed', 'not_found') then
    raise exception 'bad status';
  end if;
  update public.reminder_actions
    set status = p_status, error = left(p_error, 500), applied_at = now()
    where id = p_id and status = 'pending';
end;
$$;

revoke all on function public.take_reminder_actions(text) from public;
revoke all on function public.finish_reminder_action(text, bigint, text, text) from public;
grant execute on function public.take_reminder_actions(text) to anon, authenticated;
grant execute on function public.finish_reminder_action(text, bigint, text, text) to anon, authenticated;
