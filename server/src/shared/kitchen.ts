/**
 * Kitchen equipment, one list for "what you cook with" (food-profile.md) and "what a recipe needs"
 * (recipe-equipment.md, #959), so the two match without a mapping. Its own module so both the food
 * profile and the recipe schemas can import it without a cycle.
 */
export const EQUIPMENT = ['stovetop', 'oven', 'airFryer', 'microwave', 'slowCooker', 'pressureCooker', 'grill', 'blender', 'riceCooker', 'sheetPan'] as const;
export type Equipment = (typeof EQUIPMENT)[number];
