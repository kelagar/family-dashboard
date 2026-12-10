-- Meal calendar. Each planned meal can own grocery items; removing the meal removes them.
create table if not exists public.meal_plan (
  id         uuid primary key default gen_random_uuid(),
  day        date not null,
  meal       text not null default 'dinner' check (meal in ('breakfast', 'lunch', 'dinner', 'snack')),
  recipe_id  uuid references public.recipes(id) on delete cascade,
  title      text,              -- for entries without a recipe, e.g. "Eating out"
  servings   numeric,
  note       text,
  created_by text default (auth.jwt() ->> 'email'),
  created_at timestamptz not null default now()
);
create index if not exists meal_plan_day on public.meal_plan (day);

alter table public.grocery_items
  add column if not exists plan_id uuid references public.meal_plan(id) on delete cascade;

alter table public.meal_plan enable row level security;
drop policy if exists "family all meal plan" on public.meal_plan;
create policy "family all meal plan" on public.meal_plan
  for all to authenticated using (public.is_family()) with check (public.is_family());

grant select, insert, update, delete on public.meal_plan to authenticated;
revoke all on public.meal_plan from anon;
