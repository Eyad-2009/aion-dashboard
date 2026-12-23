/* foods-catalog.js — Built-in AION food database (values are approximate, per listed serving).
 * Owned by Google AI Studio: extend this list, keep the exact schema:
 *   { name, category, serving_label, serving_grams, calories, protein_g, carbs_g, fat_g }
 */
(function () {
  const F = (name, category, serving_label, serving_grams, calories, protein_g, carbs_g, fat_g) =>
    ({ name, category, serving_label, serving_grams, calories, protein_g, carbs_g, fat_g });

  const AION_FOOD_CATALOG = [
    // Proteins
    F('Chicken Breast (grilled)', 'Protein', '100g', 100, 165, 31, 0, 3.6),
    F('Chicken Thigh (grilled, skinless)', 'Protein', '100g', 100, 209, 26, 0, 11),
    F('Lean Beef / Kofta (cooked)', 'Protein', '100g', 100, 250, 26, 0, 15),
    F('Steak (grilled)', 'Protein', '100g', 100, 271, 25, 0, 19),
    F('Tuna (canned, drained)', 'Protein', '100g', 100, 116, 26, 0, 1),
    F('Salmon (baked)', 'Protein', '100g', 100, 208, 20, 0, 13),
    F('White Fish / Tilapia (baked)', 'Protein', '100g', 100, 128, 26, 0, 2.7),
    F('Whole Egg', 'Protein', '1 large', 50, 72, 6.3, 0.4, 4.8),
    F('Egg Whites', 'Protein', '3 large', 100, 52, 11, 0.7, 0.2),
    F('Areesh / Cottage Cheese', 'Dairy', '100g', 100, 98, 11, 3.4, 4.3),
    F('Greek Yogurt (plain)', 'Dairy', '170g pot', 170, 100, 17, 6, 0.7),
    F('Rumi / Cheddar Cheese', 'Dairy', '30g', 30, 120, 7, 0.4, 10),
    F('Whey Protein Isolate', 'Supplement', '1 scoop', 30, 115, 25, 2, 1),
    F('Casein Protein', 'Supplement', '1 scoop', 30, 120, 24, 3, 1),
    F('Turkey Breast (sliced)', 'Protein', '100g', 100, 104, 17, 4, 2),
    F('Shrimp (cooked)', 'Protein', '100g', 100, 99, 24, 0.2, 0.3),
    F('Liver (beef, cooked)', 'Protein', '100g', 100, 175, 27, 4, 5),

    // Carbs & grains
    F('White Rice (cooked)', 'Carbs', '100g', 100, 130, 2.7, 28, 0.3),
    F('Basmati Rice (cooked)', 'Carbs', '100g', 100, 121, 3.5, 25, 0.4),
    F('Brown Rice (cooked)', 'Carbs', '100g', 100, 123, 2.7, 26, 1),
    F('Oats (dry)', 'Carbs', '50g', 50, 190, 6.5, 33, 3.5),
    F('Pasta (cooked)', 'Carbs', '100g', 100, 158, 5.8, 31, 0.9),
    F('Baladi Bread', 'Carbs', '1 loaf', 90, 240, 8, 49, 1.5),
    F('Shami / Pita Bread', 'Carbs', '1 loaf', 60, 165, 5.5, 33, 0.7),
    F('Brown Toast', 'Carbs', '1 slice', 28, 70, 3.5, 12, 1),
    F('Potato (boiled)', 'Carbs', '150g', 150, 130, 2.9, 30, 0.2),
    F('Sweet Potato (baked)', 'Carbs', '150g', 150, 135, 3, 31, 0.2),
    F('Tortilla Wrap', 'Carbs', '1 medium', 45, 140, 4, 24, 3),
    F('Cornflakes', 'Carbs', '40g', 40, 150, 3, 33, 0.3),
    F('Couscous (cooked)', 'Carbs', '100g', 100, 112, 3.8, 23, 0.2),
    F('Freekeh (cooked)', 'Carbs', '100g', 100, 120, 4.5, 24, 1),

    // Egyptian & everyday meals
    F('Koshary', 'Egyptian', 'medium bowl', 300, 480, 14, 88, 9),
    F('Foul Medames (plain)', 'Egyptian', '150g', 150, 170, 11, 28, 2),
    F('Foul Sandwich (baladi)', 'Egyptian', '1 sandwich', 220, 420, 17, 68, 8),
    F('Taameya / Falafel', 'Egyptian', '3 patties', 75, 200, 8, 18, 11),
    F('Chicken Shawarma Wrap', 'Egyptian', '1 medium', 250, 520, 30, 42, 25),
    F('Beef Shawarma Wrap', 'Egyptian', '1 medium', 250, 560, 28, 42, 30),
    F('Molokhia (cooked)', 'Egyptian', '200g', 200, 90, 6, 10, 3),
    F('Lentil Soup', 'Egyptian', '1 bowl 250ml', 250, 180, 11, 30, 2),
    F('Shish Tawook (grilled)', 'Egyptian', '150g', 150, 250, 35, 3, 10),
    F('Mahshi Warak Enab (rice grape leaves)', 'Egyptian', '6 pieces', 120, 210, 4, 32, 8),
    F('Bechamel Pasta (baked)', 'Egyptian', '250g', 250, 520, 20, 52, 25),
    F('Fatta (rice, bread, meat)', 'Egyptian', '1 plate', 350, 720, 32, 78, 30),
    F('Hawawshi', 'Egyptian', '1 piece', 220, 560, 26, 44, 30),
    F('Feteer Meshaltet (plain)', 'Egyptian', '1 piece', 150, 640, 10, 60, 40),
    F('Om Ali', 'Egyptian', '1 bowl', 200, 420, 9, 48, 21),
    F('Roz Bel Laban (rice pudding)', 'Egyptian', '1 cup', 200, 260, 7, 44, 6),
    F('Mombar', 'Egyptian', '2 pieces', 120, 330, 12, 22, 21),
    F('Kebda Eskandarani', 'Egyptian', '1 sandwich', 200, 380, 20, 36, 16),
    F('Grilled Kofta Plate with Rice', 'Egyptian', '1 plate', 350, 650, 38, 60, 28),
    F('Fried Chicken (1 piece)', 'Fast Food', '1 piece', 130, 320, 24, 10, 20),

    // Fruits, fats, snacks & drinks
    F('Banana', 'Fruit', '1 medium', 118, 105, 1.3, 27, 0.4),
    F('Apple', 'Fruit', '1 medium', 180, 95, 0.5, 25, 0.3),
    F('Orange', 'Fruit', '1 medium', 130, 62, 1.2, 15, 0.2),
    F('Medjool Dates', 'Fruit', '3 pieces', 60, 166, 1.4, 45, 0.1),
    F('Strawberries', 'Fruit', '150g', 150, 48, 1, 11.5, 0.5),
    F('Grapes', 'Fruit', '100g', 100, 69, 0.7, 18, 0.2),
    F('Watermelon', 'Fruit', '200g', 200, 60, 1.2, 15, 0.3),
    F('Mango', 'Fruit', '1 cup', 165, 99, 1.4, 25, 0.6),
    F('Avocado', 'Fat', '100g', 100, 160, 2, 9, 15),
    F('Peanut Butter', 'Fat', '1 tbsp', 16, 95, 4, 3, 8),
    F('Almonds', 'Fat', '30g', 30, 173, 6, 6, 15),
    F('Walnuts', 'Fat', '30g', 30, 196, 4.6, 4, 19.5),
    F('Cashews', 'Fat', '30g', 30, 165, 4.5, 9, 13),
    F('Olive Oil', 'Fat', '1 tbsp', 14, 119, 0, 0, 13.5),
    F('Tahini', 'Fat', '1 tbsp', 15, 89, 2.6, 3.2, 8),
    F('Butter', 'Fat', '1 tbsp', 14, 102, 0.1, 0, 11.5),
    F('Whole Milk', 'Dairy', '250ml', 250, 150, 8, 12, 8),
    F('Skim Milk', 'Dairy', '250ml', 250, 90, 8.5, 12, 0.5),
    F('Labneh', 'Dairy', '50g', 50, 90, 4, 3, 7),
    F('Iced Latte (unsweetened)', 'Drink', '300ml', 300, 110, 7, 10, 5),
    F('Orange Juice', 'Drink', '250ml', 250, 112, 1.7, 26, 0.5),
    F('Cola', 'Drink', '330ml can', 330, 139, 0, 35, 0),
    F('Protein Bar', 'Supplement', '1 bar', 60, 220, 20, 22, 7),
    F('Dark Chocolate 85%', 'Snack', '20g', 20, 120, 2, 5, 10),
    F('Potato Chips', 'Snack', '30g', 30, 160, 2, 15, 10),
    F('Hummus', 'Snack', '50g', 50, 83, 4, 7, 5),
    F('Honey', 'Snack', '1 tbsp', 21, 64, 0, 17, 0),

    // Fast food
    F('Cheeseburger', 'Fast Food', '1 burger', 150, 303, 15, 33, 12),
    F('Margherita Pizza Slice', 'Fast Food', '1 slice', 107, 250, 11, 31, 9),
    F('French Fries (medium)', 'Fast Food', '1 serving', 115, 365, 4, 48, 17),
    F('Chicken Burger (crispy)', 'Fast Food', '1 burger', 190, 480, 24, 44, 22)
  ];

  if (typeof window !== 'undefined') window.AION_FOOD_CATALOG = AION_FOOD_CATALOG;
  if (typeof module !== 'undefined' && module.exports) module.exports = AION_FOOD_CATALOG;
})();
