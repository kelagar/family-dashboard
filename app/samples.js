// Two starter recipes. Used by demo mode, and seeded into Supabase once.
import { parseLines } from './ingredients.js?v=1797016296';

export const SAMPLES = [
  {
    title: 'Weeknight Chicken Tikka Masala',
    description: 'Creamy, mildly spiced and on the table in about 40 minutes.',
    servings: 4,
    prep_minutes: 15,
    cook_minutes: 25,
    ingredients: parseLines(`1.5 lb chicken thighs, cut into bite-size pieces
1/2 cup plain yogurt
2 tbsp garam masala
1 tsp ground cumin
1 tsp salt
2 tbsp butter
1 onion, finely chopped
4 cloves garlic, minced
1 tbsp grated ginger
1 can crushed tomatoes
3/4 cup heavy cream
1/4 cup fresh cilantro, chopped
2 cups basmati rice`),
    steps: [
      'Mix the chicken with yogurt, 1 tbsp garam masala, cumin and salt. Set aside while you prep.',
      'Start the rice according to the package.',
      'Melt butter in a large pan over medium-high heat. Brown the chicken in batches, about 5 minutes. Set aside.',
      'Lower the heat to medium. Cook the onion until soft, about 5 minutes. Add garlic, ginger and the rest of the garam masala for 1 minute.',
      'Add the crushed tomatoes and simmer 10 minutes.',
      'Stir in the cream and the chicken. Simmer 5 more minutes until the chicken is cooked through.',
      'Top with cilantro and serve over rice.',
    ],
    tags: ['dinner', 'indian', 'chicken', 'weeknight'],
    source_url: '',
    notes: 'Add a pinch of sugar if the tomatoes taste sharp. Freezes well.',
    rating: 5,
  },
  {
    title: 'Fluffy Buttermilk Pancakes',
    description: 'Weekend breakfast staple.',
    servings: 4,
    prep_minutes: 10,
    cook_minutes: 15,
    ingredients: parseLines(`2 cups all-purpose flour
2 tbsp sugar
2 tsp baking powder
1/2 tsp baking soda
1/2 tsp salt
2 cups buttermilk
2 eggs
3 tbsp butter, melted
1 tsp vanilla extract
1 cup blueberries, optional`),
    steps: [
      'Whisk the flour, sugar, baking powder, baking soda and salt in a large bowl.',
      'In another bowl whisk the buttermilk, eggs, melted butter and vanilla.',
      'Pour the wet into the dry and stir until just combined. Lumps are fine. Rest 5 minutes.',
      'Heat a lightly buttered pan over medium heat. Pour 1/4 cup batter per pancake. Add blueberries now if using.',
      'Flip when bubbles form and the edges look set, about 2 minutes. Cook 1 more minute.',
    ],
    tags: ['breakfast', 'weekend', 'vegetarian'],
    source_url: '',
    notes: 'No buttermilk? Use 2 cups milk plus 2 tbsp lemon juice, rested 5 minutes.',
    rating: 4,
  },
];
