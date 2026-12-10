// Writes a plain-text backup of the recipes.
// Usage: node scripts/export.mjs recipes.json     (or pipe the JSON on stdin)
// Input: a JSON array of rows from the `recipes` table, e.g. from
//   select json_agg(r order by r.title) from public.recipes r;
// Output: export/recipes.json and export/recipes.md next to this folder.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toLine } from '../app/ingredients.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const raw = process.argv[2] ? readFileSync(process.argv[2], 'utf8') : readFileSync(0, 'utf8');
let recipes = JSON.parse(raw);
if (!Array.isArray(recipes)) recipes = recipes.json_agg ?? recipes.data ?? [recipes];
recipes = (recipes || []).sort((a, b) => a.title.localeCompare(b.title));

const out = join(root, 'export');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'recipes.json'), JSON.stringify(recipes, null, 2) + '\n');

const md = [`# Recipes`, '', `${recipes.length} recipes. Exported ${new Date().toISOString().slice(0, 10)}.`, ''];
md.push(...recipes.map(r => `- [${r.title}](#${r.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')})`), '');
for (const r of recipes) {
  md.push('---', '', `## ${r.title}`, '');
  if (r.description) md.push(r.description, '');
  const meta = [
    r.servings && `Serves ${r.servings}`,
    r.prep_minutes && `Prep ${r.prep_minutes} min`,
    r.cook_minutes && `Cook ${r.cook_minutes} min`,
    r.rating && `${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}`,
  ].filter(Boolean);
  if (meta.length) md.push(meta.join(' · '), '');
  if (r.tags?.length) md.push(`Tags: ${r.tags.join(', ')}`, '');
  md.push('### Ingredients', '', ...(r.ingredients || []).map(i => `- ${toLine(i)}`), '');
  md.push('### Steps', '', ...(r.steps || []).map((s, n) => `${n + 1}. ${s}`), '');
  if (r.notes) md.push('### Notes', '', r.notes, '');
  if (r.source_url) md.push(`Source: ${r.source_url}`, '');
  if (r.photo_path) md.push(`Photo: storage bucket recipe-photos/${r.photo_path}`, '');
}
writeFileSync(join(out, 'recipes.md'), md.join('\n'));
console.log(`Exported ${recipes.length} recipes to ${out}`);
