# Family Dashboard

A small private website for the family. The home screen opens on a **meal calendar** (week view), with tiles for **Recipes** and the **Grocery list** below. More pages can be added later.

Everything is connected: planning a recipe on the calendar (from the calendar's ＋, a recipe's "Add to calendar", or ticking several recipes) puts its ingredients on the grocery list. Changing servings updates them; removing the meal removes them.

## What's here

| Path | What it is |
|---|---|
| `app/` | The website: plain HTML, CSS and JavaScript, no build step. Upload this folder to the host. |
| `app/config.js` | Supabase URL and publishable key. Empty = demo mode (data stays in that browser). |
| `supabase/schema.sql` | Tables, security rules and the photo bucket. Run once on a new project. |
| `supabase/002_meal_plan.sql` | Meal calendar table, and the link from grocery items to planned meals. Run after schema.sql. |
| `supabase/003_morning_brief.sql` | Admin flag on `family_members` and the admin-only `morning_briefs` table. Run after 002. |
| `scripts/export.mjs` | Writes `export/recipes.json` and `export/recipes.md` from the database. |
| `export/` | Latest plain-text backup of all recipes. |

## How it works

- **Data:** Supabase (personal account, separate from KNGX Studios). Tables `recipes`, `meal_plan`, `grocery_items` (one row per ingredient per planned meal, `plan_id` links it; the list view combines them), `family_members`; photos in the private `recipe-photos` bucket.
- **Supabase project:** `family-dashboard` (ref `dacypwpbldtxinyzqghb`), personal account. This folder is linked, so `supabase db query --linked "..."` works from here.
- **Who can get in:** only emails in `family_members`. Everyone shares the same recipes and list.
- **Usernames:** a sign-in name without `@` means `<name>@icloud.com` (`USERNAME_DOMAIN` in `app/config.js`). Others sign in with their full email.
- **Adding family:** invite them in Supabase (Authentication → Users → Invite) and add their email:
  `insert into public.family_members (email, name) values ('name@example.com', 'Name');`
  The invite email lets them choose a password.
- **Recipe shape:** `ingredients` is a list of `{qty, unit, item, note, aisle}`; `steps` is a list of strings; `tags` is a text array; `rating` is 0–5.

## Morning brief (admin only)

The home screen shows a **Morning brief** tile to admin accounts only (`family_members.is_admin`). The database enforces it: anyone else gets no rows, and nobody can write briefs through the website.

A cloud Claude routine writes one row per day into `public.morning_briefs` through the Supabase connector:

```sql
insert into public.morning_briefs (brief_date, content)
values ('2026-12-11', $brief${ "headline": "...", "needs_you_first": [...], "projects": [...] }$brief$::jsonb)
on conflict (brief_date) do update set content = excluded.content;
```

`content` must have `needs_you_first` and `projects` arrays (the database rejects anything else):
- `needs_you_first`: `{ title, detail?, project?, link? }`
- `projects`: `{ name, no_update, status?, next_step?, link? }`; `no_update: true` shows the "No update" flag.
- `headline` (optional): one-line summary under the date.

## Adding or editing recipes with Claude

Ask in a Claude Code session on the Mac (or over Remote Control), for example:

- "Add my mom's lentil soup to the recipe app: …ingredients… …steps… tag it soup, vegetarian."
- "Add this recipe to the app: <link>"
- "Change the tikka masala to 6 servings and add a note that it's better the next day."
- "Plan tikka masala for Friday dinner and pancakes for Saturday breakfast."
- "What's on the calendar this week?"

Claude writes straight to the database, then refreshes the export.

## Exporting

```bash
# Claude runs this after changes: query the rows as JSON, then
node scripts/export.mjs rows.json
```

## Local preview

```bash
python3 -m http.server 8765 --directory app
```
Then open http://127.0.0.1:8765. With `config.js` empty it runs in demo mode.
