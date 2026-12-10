// Parsing, scaling and grouping of ingredient lines.

const FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };

const UNITS = {
  tsp: ['tsp', 'teaspoon', 'teaspoons', 't'],
  tbsp: ['tbsp', 'tablespoon', 'tablespoons', 'tbs', 'tbl', 'T'],
  cup: ['cup', 'cups', 'c'],
  ml: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'],
  l: ['l', 'liter', 'liters', 'litre', 'litres'],
  g: ['g', 'gram', 'grams', 'gr'],
  kg: ['kg', 'kilogram', 'kilograms', 'kilo', 'kilos'],
  oz: ['oz', 'ounce', 'ounces'],
  lb: ['lb', 'lbs', 'pound', 'pounds'],
  pinch: ['pinch', 'pinches'],
  clove: ['clove', 'cloves'],
  can: ['can', 'cans', 'tin', 'tins'],
  pkg: ['pkg', 'package', 'packages', 'pack', 'packs'],
  bunch: ['bunch', 'bunches'],
  slice: ['slice', 'slices'],
  stick: ['stick', 'sticks'],
};
const UNIT_LOOKUP = {};
for (const [canon, names] of Object.entries(UNITS)) for (const n of names) UNIT_LOOKUP[n] = canon;

function parseNumber(s) {
  s = s.trim();
  if (FRACTIONS[s] !== undefined) return FRACTIONS[s];
  let m = s.match(/^(\d+)\s*([½⅓⅔¼¾⅛⅜⅝⅞])$/);
  if (m) return +m[1] + FRACTIONS[m[2]];
  m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (m) return +m[1] + m[2] / m[3];
  m = s.match(/^(\d+)\/(\d+)$/);
  if (m) return m[1] / m[2];
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}

// "2 1/2 cups flour, sifted" -> { qty: 2.5, unit: 'cup', item: 'flour', note: 'sifted' }
export function parseLine(line) {
  let rest = line.trim().replace(/^[-*•]\s*/, '');
  if (!rest) return null;
  let qty = null;
  const numRe = /^(\d+\s+\d+\/\d+|\d+\s*[½⅓⅔¼¾⅛⅜⅝⅞]|\d+\/\d+|[½⅓⅔¼¾⅛⅜⅝⅞]|\d*\.\d+|\d+)(\s*(?:-|–|to)\s*(?:\d+\/\d+|\d*\.?\d+))?/;
  const m = rest.match(numRe);
  if (m) {
    qty = parseNumber(m[1]);
    rest = rest.slice(m[0].length).trim();
  }
  let unit = '';
  const um = rest.match(/^([A-Za-z]+)\.?(\s+|$)/);
  if (um && qty !== null) {
    const word = um[1];
    const canon = UNIT_LOOKUP[word] ?? UNIT_LOOKUP[word.toLowerCase()];
    // single letters only count as units when followed by more text
    if (canon && (word.length > 1 || rest.length > um[0].length)) {
      unit = canon;
      rest = rest.slice(um[0].length).trim();
    }
  }
  rest = rest.replace(/^of\s+/i, '');
  let item = rest, note = '';
  const c = rest.indexOf(',');
  if (c > 0) { item = rest.slice(0, c).trim(); note = rest.slice(c + 1).trim(); }
  return { qty, unit, item, note, aisle: guessAisle(item) };
}

export function parseLines(text) {
  return text.split('\n').map(parseLine).filter(Boolean);
}

const NICE = [[0.125, '⅛'], [0.25, '¼'], [1 / 3, '⅓'], [0.375, '⅜'], [0.5, '½'], [0.625, '⅝'], [2 / 3, '⅔'], [0.75, '¾'], [0.875, '⅞']];
export function formatQty(n) {
  if (n === null || n === undefined || n === '') return '';
  n = Number(n);
  if (n >= 20) return String(Math.round(n));
  const whole = Math.floor(n);
  const frac = n - whole;
  if (frac < 0.03) return String(whole);
  if (frac > 0.97) return String(whole + 1);
  for (const [v, sym] of NICE) if (Math.abs(frac - v) < 0.02) return whole ? `${whole}${sym}` : sym;
  return String(Math.round(n * 100) / 100);
}

// Plain-text line used in the edit box and exports ("1/2" style for easy typing)
export function toLine(ing) {
  const parts = [];
  if (ing.qty !== null && ing.qty !== undefined && ing.qty !== '') parts.push(plainQty(ing.qty));
  if (ing.unit) parts.push(unitLabel(ing.unit, Number(ing.qty)));
  parts.push(ing.item);
  return parts.join(' ') + (ing.note ? `, ${ing.note}` : '');
}
function plainQty(n) {
  const whole = Math.floor(n), frac = n - whole;
  const map = [[0.125, '1/8'], [0.25, '1/4'], [1 / 3, '1/3'], [0.5, '1/2'], [2 / 3, '2/3'], [0.75, '3/4']];
  for (const [v, s] of map) if (Math.abs(frac - v) < 0.01) return whole ? `${whole} ${s}` : s;
  return String(Math.round(n * 100) / 100);
}

export function scaleQty(qty, factor) {
  return qty === null || qty === undefined || qty === '' ? null : Number(qty) * factor;
}

const PLURAL = new Set(['cup', 'clove', 'can', 'slice', 'stick', 'bunch', 'pinch', 'pkg']);
export function unitLabel(unit, qty) {
  if (!unit) return '';
  if (qty > 1 && PLURAL.has(unit)) return unit === 'bunch' || unit === 'pinch' ? unit + 'es' : unit + 's';
  return unit;
}

export function amountText(qty, unit) {
  return [formatQty(qty), unitLabel(unit, Number(qty))].filter(Boolean).join(' ');
}

export function formatIngredient(ing, factor = 1) {
  const q = scaleQty(ing.qty, factor);
  return { amount: amountText(q, ing.unit), item: ing.item, note: ing.note || '' };
}

export const AISLES = ['Produce', 'Meat & Seafood', 'Dairy & Eggs', 'Bakery', 'Pantry', 'Spices', 'Canned & Jarred', 'Frozen', 'Drinks', 'Household', 'Other'];

const AISLE_WORDS = {
  'Produce': 'apple,banana,lemon,lime,orange,berry,berries,strawberr,blueberr,raspberr,grape,avocado,tomato,potato,onion,shallot,garlic,ginger,carrot,celery,pepper,chili,jalapeno,lettuce,spinach,kale,cabbage,broccoli,cauliflower,zucchini,cucumber,mushroom,herb,parsley,cilantro,coriander,basil,mint,dill,thyme,rosemary,scallion,green onion,leek,corn,pea,peas,bean sprout,green bean,squash,pumpkin,beet,radish,fruit,vegetable,mango,pineapple,peach,pear,arugula',
  'Meat & Seafood': 'chicken,beef,pork,lamb,turkey,bacon,sausage,ham,steak,mince,ground beef,ground pork,ground turkey,fish,salmon,tuna,shrimp,prawn,cod,tilapia,crab,lobster,mussel,scallop,veal,duck,chorizo',
  'Dairy & Eggs': 'milk,buttermilk,butter,cheese,cheddar,parmesan,mozzarella,feta,yogurt,yoghurt,cream,heavy cream,sour cream,egg,eggs,ricotta,ghee',
  'Bakery': 'bread,bun,buns,roll,tortilla,pita,baguette,naan,croissant,bagel,wrap',
  'Spices': 'salt,cumin,paprika,cinnamon,nutmeg,oregano,turmeric,curry powder,chili powder,garam masala,cardamom,bay leaf,bay leaves,spice,seasoning,cayenne,vanilla,allspice,clove powder',
  'Canned & Jarred': 'canned,tomato paste,crushed tomato,diced tomato,passata,stock,broth,coconut milk,chickpea,lentil,sauce,salsa,pickle,olive,jam,mustard,ketchup,mayo,mayonnaise',
  'Frozen': 'frozen,ice cream',
  'Drinks': 'wine,beer,juice,soda water,club soda,sparkling water,coffee,tea',
  'Pantry': 'flour,sugar,rice,pasta,spaghetti,noodle,oil,olive oil,vinegar,honey,syrup,oat,oats,baking soda,baking powder,yeast,cocoa,chocolate,nut,nuts,almond,walnut,peanut,cashew,peanut butter,seed,sesame,soy,breadcrumb,cornstarch,quinoa,couscous,cereal,cracker',
};
// Longest phrase wins, so "heavy cream" beats "ice cream" and "baking soda" beats "soda".
const PHRASES = Object.entries(AISLE_WORDS)
  .flatMap(([aisle, list]) => list.split(',').map(w => [w.trim(), aisle]))
  .sort((a, b) => b[0].length - a[0].length);

const OVERRIDES = [
  [/garlic powder|onion powder|ground (cumin|ginger|coriander|cinnamon)|black pepper|peppercorn|chili flake|red pepper flake/, 'Spices'],
  [/bell pepper|red pepper|green pepper|yellow pepper|eggplant|sweet potato|fresh (herb|basil|parsley|cilantro|mint|dill|thyme|rosemary)/, 'Produce'],
  [/frozen/, 'Frozen'],
];

export function guessAisle(item = '') {
  const s = ' ' + item.toLowerCase() + ' ';
  for (const [re, aisle] of OVERRIDES) if (re.test(s)) return aisle;
  for (const [w, aisle] of PHRASES) if (s.includes(' ' + w)) return aisle;
  return 'Other';
}

export function itemKey(name, unit) {
  return `${(name || '').toLowerCase().trim().replace(/s$/, '')}|${unit || ''}`;
}
