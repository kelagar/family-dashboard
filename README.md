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
| `supabase/004_reminders.sql` | Admin-only `reminders` table, the Mac sync function, and `greeting_name`. Run after 003. |
| `supabase/005_reminder_actions.sql` | Done / delete / move from the site, applied by the Mac job. Run after 004. |
| `scripts/reminders-sync/` | Mac job (every 5 min) that syncs Apple Reminders with the database. |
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
- `projects`: `{ name, priority, no_update, status?, next_step?, group?, link? }`, one per project section (list below).
  - `priority`: 1 = most important today. The page sorts by it, and puts `no_update: true` sections last whatever their priority.
  - `status` = where it stands, `next_step` = the next step. `no_update: true` when nothing moved (shows "No update").
  - `group`: `"KNGX Studios client"` for client sections.
- `headline` (optional): one-line summary under the date.

Project sections (use these exact names; add a section when a new client or project folder appears):
`Personal` (includes Maple and the Family Dashboard), `LubeVan`, `KNGX Studios` (the studio's own work), one per client with `group: "KNGX Studios client"`: `Star Cakes`, `WhatsMyQ`; then `Kravn'`, `Storeforce`, `3D Prints`, `Auto`, `Diet`.

How to set `priority` each day: something that needs Adi today, or is due soonest, comes first; then active work with a clear next step; then the rest. A project with nothing new gets `no_update: true`.

## Admin home screen and Apple Reminders

Admin accounts get their own home screen: today's date, a greeting (`family_members.greeting_name`, else `name`), an **Agenda** (overdue and today's Apple Reminders, plus `needs_you_first` from today's morning brief) with a **Full brief** button (the Morning brief page, project sections sorted by priority), and a **Calendar** week view with meals and reminders. Everyone else keeps the normal home screen.

Reminders come from a job on the Mac (`scripts/reminders-sync/`, schema in `supabase/004_reminders.sql`):

- Runs every 5 minutes and at login (launchd agent `dashboard.family.reminders-sync`). First it applies changes made on the site, then it copies open reminders, from all lists, that are overdue or due through the end of next week, replacing what's in `public.reminders`.
- **Changes from the site** (`supabase/005_reminder_actions.sql`): on the admin home screen each Agenda or calendar reminder has Mark done, Move to another day (moves the due time and its alert) and Delete (asks first). The site queues them in `public.reminder_actions` (admin only) and shows them as pending until the Mac applies them. Morning brief items: Done or Remove hides them on the site only; "Remind me another day" creates a real reminder in the default list.
- Only Apple's ID for each reminder, its title, list name and due date/time leave the Mac.
- Only admins can read the table; nobody can write it from the website. The job calls `public.sync_reminders()` with a sync token kept in the Mac's Keychain (`family-dashboard-reminders-sync`); the database stores only its SHA-256 hash, in the unexposed `private` schema.
- Install or update: `scripts/reminders-sync/install.sh`. New token: `install.sh --new-token`, then put the printed hash into `private.sync_tokens` (see 004). The first run asks for Reminders access: click Allow.
- Log: `~/Library/Logs/FamilyDashboard/reminders-sync.log`. Run now: `launchctl kickstart gui/$(id -u)/dashboard.family.reminders-sync`.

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
