export const INITIAL_MENU_RECIPES = [
  {
    id: 'REC-101',
    name: 'Godavari Chicken Dum Biryani',
    category: 'Main Course',
    mealType: 'Lunch / Dinner',
    recipeYield: 100,
    servingUnit: 'plates',
    allergens: ['Dairy', 'Tree Nuts'],
    prepInstructions:
      'Marinate bone-in chicken with yogurt, ginger-garlic paste, fried onions, and Godavari garam masala for 3 hours. Parboil aged basmati rice with whole spices to 70% doneness, layer over marinated chicken with saffron milk and ghee, seal handi, and cook on dum for 45 minutes.',
    ingredients: [
      { ingredientId: 'ING-01', name: 'Basmati Rice (Aged)', quantity: 14, unit: 'kg', unitCost: 115 },
      { ingredientId: 'ING-02', name: 'Fresh Chicken (Curry Cut)', quantity: 16, unit: 'kg', unitCost: 240 },
      { ingredientId: 'ING-03', name: 'Cow Ghee', quantity: 2.5, unit: 'L', unitCost: 620 },
      { ingredientId: 'ING-04', name: 'Red Onions', quantity: 8, unit: 'kg', unitCost: 42 },
      { ingredientId: 'ING-05', name: 'Thick Curd', quantity: 4, unit: 'L', unitCost: 70 },
    ],
  },
  {
    id: 'REC-102',
    name: 'Gutti Vankaya Kura',
    category: 'Vegetarian Curry',
    mealType: 'Lunch / Dinner',
    recipeYield: 100,
    servingUnit: 'servings',
    allergens: ['Peanuts', 'Sesame'],
    prepInstructions:
      'Slit tender brinjals crosswise without detaching the stem. Roast peanuts, sesame seeds, coriander, and dry red chilies; grind to a coarse masala. Stuff brinjals and slow-braise in cold-pressed groundnut oil with tamarind extract until oil separates.',
    ingredients: [
      { ingredientId: 'ING-06', name: 'Tender Purple Brinjals', quantity: 12, unit: 'kg', unitCost: 55 },
      { ingredientId: 'ING-07', name: 'Raw Peanuts', quantity: 2.5, unit: 'kg', unitCost: 145 },
      { ingredientId: 'ING-08', name: 'Sesame Seeds', quantity: 1, unit: 'kg', unitCost: 190 },
      { ingredientId: 'ING-09', name: 'Groundnut Oil', quantity: 3, unit: 'L', unitCost: 185 },
    ],
  },
  {
    id: 'REC-103',
    name: 'Kovvur Temple Pulihora',
    category: 'Rice Specialty',
    mealType: 'Breakfast / Lunch',
    recipeYield: 100,
    servingUnit: 'plates',
    allergens: ['Peanuts'],
    prepInstructions:
      'Cook sona masoori rice with turmeric and sesame oil so grains remain separate. Simmer tamarind pulp with jaggery and green chilies into pulihora paste. Temper mustard seeds, chana dal, peanuts, curry leaves, and hing; fold gently into cooled rice.',
    ingredients: [
      { ingredientId: 'ING-10', name: 'Sona Masoori Rice', quantity: 12, unit: 'kg', unitCost: 62 },
      { ingredientId: 'ING-11', name: 'Seedless Tamarind', quantity: 2, unit: 'kg', unitCost: 170 },
      { ingredientId: 'ING-07', name: 'Raw Peanuts', quantity: 1.5, unit: 'kg', unitCost: 145 },
      { ingredientId: 'ING-09', name: 'Groundnut Oil', quantity: 2, unit: 'L', unitCost: 185 },
    ],
  },
  {
    id: 'REC-104',
    name: 'Andhra Pappu & Gongura Sambar',
    category: 'Accompaniment',
    mealType: 'Lunch / Dinner',
    recipeYield: 100,
    servingUnit: 'bowls',
    allergens: [],
    prepInstructions:
      'Pressure cook toor dal until velvety. Simmer drumsticks, bottle gourd, and gongura leaves with sambar powder and tamarind extract. Finish with ghee tempering of cumin, garlic, and dry red chilies.',
    ingredients: [
      { ingredientId: 'ING-12', name: 'Toor Dal', quantity: 6, unit: 'kg', unitCost: 155 },
      { ingredientId: 'ING-11', name: 'Seedless Tamarind', quantity: 1.2, unit: 'kg', unitCost: 170 },
      { ingredientId: 'ING-03', name: 'Cow Ghee', quantity: 0.8, unit: 'L', unitCost: 620 },
    ],
  },
  {
    id: 'REC-105',
    name: 'Atreyapuram Bellam Pootharekulu',
    category: 'Dessert',
    mealType: 'All Meals',
    recipeYield: 100,
    servingUnit: 'pcs',
    allergens: ['Dairy', 'Tree Nuts'],
    prepInstructions:
      'Layer fine rice-starch wafer sheets brushed with warm cow ghee, dusted with powdered organic jaggery and crushed cashews/cardamom. Fold tightly into crisp rectangular rolls and pack moisture-sealed.',
    ingredients: [
      { ingredientId: 'ING-13', name: 'Rice Starch Sheets', quantity: 200, unit: 'pcs', unitCost: 8 },
      { ingredientId: 'ING-14', name: 'Powdered Jaggery', quantity: 3, unit: 'kg', unitCost: 85 },
      { ingredientId: 'ING-03', name: 'Cow Ghee', quantity: 2, unit: 'L', unitCost: 620 },
      { ingredientId: 'ING-15', name: 'Whole Cashews (W240)', quantity: 1.5, unit: 'kg', unitCost: 840 },
    ],
  },
];

export function calculateRecipeTotalCost(recipe) {
  if (!recipe?.ingredients?.length) return 0;
  return recipe.ingredients.reduce(
    (sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitCost) || 0),
    0
  );
}
