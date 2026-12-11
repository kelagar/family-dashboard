-- Morning brief: one row per day, written each morning by a Claude routine through the Supabase connector.
-- Only admin accounts can read it. Nobody can write it through the website or the public API:
-- the routine writes with the connector's database role, which is not subject to these rules.
-- Run after 002_meal_plan.sql.

-- ---------- Admin flag ----------
-- Signed-in users can only SELECT family_members, so nobody can make themselves admin from the app.
alter table public.family_members add column if not exists is_admin boolean not null default false;
-- Make an account admin (edit and run separately):
-- update public.family_members set is_admin = true where lower(email) = 'you@example.com';

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.family_members
    where is_admin and lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- ---------- Briefs ----------
create table if not exists public.morning_briefs (
  brief_date date primary key,
  -- { "headline": "...",
  --   "needs_you_first": [{ "title": "...", "detail": "...", "project": "...", "link": "https://..." }],
  --   "projects": [{ "name": "...", "no_update": false, "status": "...", "next_step": "...", "link": "https://..." }] }
  content    jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint morning_briefs_shape check (
    coalesce(jsonb_typeof(content -> 'needs_you_first') = 'array'
         and jsonb_typeof(content -> 'projects') = 'array', false)
  )
);
-- Re-runs: replace an older, looser version of the check.
alter table public.morning_briefs drop constraint if exists morning_briefs_shape;
alter table public.morning_briefs add constraint morning_briefs_shape check (
  coalesce(jsonb_typeof(content -> 'needs_you_first') = 'array'
       and jsonb_typeof(content -> 'projects') = 'array', false)
);

drop trigger if exists morning_briefs_touch on public.morning_briefs;
create trigger morning_briefs_touch before update on public.morning_briefs
for each row execute function public.touch_updated_at();

alter table public.morning_briefs enable row level security;

-- Read: admin only. No insert/update/delete policies, so the app and API cannot write.
drop policy if exists "admin reads briefs" on public.morning_briefs;
create policy "admin reads briefs" on public.morning_briefs
  for select to authenticated using (public.is_admin());

revoke all on public.morning_briefs from anon, authenticated;
grant select on public.morning_briefs to authenticated;
