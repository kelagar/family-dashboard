-- Family dashboard: recipes + grocery list
-- Run once in the Supabase SQL editor (or via `supabase db query`).
-- Access: only emails listed in public.family_members can read or write anything.

-- ---------- Family allowlist ----------
create table if not exists public.family_members (
  email text primary key,
  name  text,
  added_at timestamptz not null default now()
);

create or replace function public.is_family()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.family_members
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ---------- Recipes ----------
create table if not exists public.recipes (
  id           uuid primary key default gen_random_uuid(),
  title        text not null,
  description  text,
  servings     numeric not null default 4,
  prep_minutes int,
  cook_minutes int,
  -- [{ "qty": 2, "unit": "cup", "item": "flour", "note": "sifted", "aisle": "Pantry" }]
  ingredients  jsonb not null default '[]'::jsonb,
  -- ["Preheat oven to 200C", "..."]
  steps        jsonb not null default '[]'::jsonb,
  tags         text[] not null default '{}',
  photo_path   text,          -- path in the recipe-photos storage bucket
  source_url   text,
  notes        text,
  rating       int check (rating between 0 and 5),
  created_by   text default (auth.jwt() ->> 'email'),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;

drop trigger if exists recipes_touch on public.recipes;
create trigger recipes_touch before update on public.recipes
for each row execute function public.touch_updated_at();

-- ---------- Grocery list ----------
create table if not exists public.grocery_items (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  qty          numeric,
  unit         text,
  aisle        text not null default 'Other',
  checked      boolean not null default false,
  recipe_id    uuid references public.recipes(id) on delete set null,
  recipe_title text,
  created_at   timestamptz not null default now()
);

-- ---------- Row level security ----------
alter table public.family_members enable row level security;
alter table public.recipes        enable row level security;
alter table public.grocery_items  enable row level security;

drop policy if exists "family reads members" on public.family_members;
create policy "family reads members" on public.family_members
  for select to authenticated using (public.is_family());

drop policy if exists "family all recipes" on public.recipes;
create policy "family all recipes" on public.recipes
  for all to authenticated using (public.is_family()) with check (public.is_family());

drop policy if exists "family all grocery" on public.grocery_items;
create policy "family all grocery" on public.grocery_items
  for all to authenticated using (public.is_family()) with check (public.is_family());

-- New projects don't grant table access by default: signed-in users only. RLS above limits them to family.
grant usage on schema public to authenticated;
grant select on public.family_members to authenticated;
grant select, insert, update, delete on public.recipes, public.grocery_items to authenticated;
grant execute on function public.is_family() to authenticated;
revoke all on public.recipes, public.grocery_items, public.family_members from anon;
revoke truncate, references, trigger on public.recipes, public.grocery_items, public.family_members from authenticated;

-- ---------- Photo storage (private bucket) ----------
insert into storage.buckets (id, name, public)
values ('recipe-photos', 'recipe-photos', false)
on conflict (id) do nothing;

drop policy if exists "family photos read" on storage.objects;
create policy "family photos read" on storage.objects
  for select to authenticated using (bucket_id = 'recipe-photos' and public.is_family());

drop policy if exists "family photos write" on storage.objects;
create policy "family photos write" on storage.objects
  for insert to authenticated with check (bucket_id = 'recipe-photos' and public.is_family());

drop policy if exists "family photos update" on storage.objects;
create policy "family photos update" on storage.objects
  for update to authenticated using (bucket_id = 'recipe-photos' and public.is_family());

drop policy if exists "family photos delete" on storage.objects;
create policy "family photos delete" on storage.objects
  for delete to authenticated using (bucket_id = 'recipe-photos' and public.is_family());

-- ---------- Keep-alive helper (free tier pauses after 7 idle days) ----------
create or replace function public.ping() returns text language sql as $$ select 'ok'::text $$;
grant execute on function public.ping() to anon;

-- Add family (edit and run):
-- insert into public.family_members (email, name) values ('you@example.com', 'Adi');
