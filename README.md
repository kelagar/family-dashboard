# Family Dashboard

A small private website for the family. The home screen holds tiles; the first two are **Recipes** and the **Grocery list**. More pages can be added later.

## What's here

| Path | What it is |
|---|---|
| `app/` | The website: plain HTML, CSS and JavaScript, no build step. Upload this folder to the host. |
| `app/config.js` | Supabase URL and publishable key. Empty = demo mode (data stays in that browser). |
| `supabase/schema.sql` | Tables, security rules and the photo bucket. Run once on a new project. |
| `scripts/export.mjs` | Writes `export/recipes.json` and `export/recipes.md` from the database. |
| `export/` | Latest plain-text backup of all recipes. |

## How it works

- **Data:** Supabase (personal account, separate from KNGX Studios). Tables `recipes`, `grocery_items`, `family_members`; photos in the private `recipe-photos` bucket.
- **Supabase project:** `family-dashboard` (ref `dacypwpbldtxinyzqghb`), personal account. This folder is linked, so `supabase db query --linked "..."` works from here.
- **Who can get in:** only emails in `family_members`. Everyone shares the same recipes and list.
- **Usernames:** a sign-in name without `@` means `<name>@icloud.com` (`USERNAME_DOMAIN` in `app/config.js`). Others sign in with their full email.
- **Adding family:** invite them in Supabase (Authentication → Users → Invite) and add their email:
  `insert into public.family_members (email, name) values ('name@example.com', 'Name');`
  The invite email lets them choose a password.
- **Recipe shape:** `ingredients` is a list of `{qty, unit, item, note, aisle}`; `steps` is a list of strings; `tags` is a text array; `rating` is 0–5.

## Adding or editing recipes with Claude

Ask in a Claude Code session on the Mac (or over Remote Control), for example:

- "Add my mom's lentil soup to the recipe app: …ingredients… …steps… tag it soup, vegetarian."
- "Add this recipe to the app: <link>"
- "Change the tikka masala to 6 servings and add a note that it's better the next day."
- "Put the pancake and tikka ingredients on the grocery list."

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
