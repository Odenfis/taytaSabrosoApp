/** Cálculo puro de la corrección de unidad, compartido por servidor y pantalla. */
export const INSUMO_UNITS = ['kg', 'g', 'L', 'ml', 'un', 'bot', 'Porción'] as const;
export type InsumoUnit = typeof INSUMO_UNITS[number];

/** Cantidades de insumo y costos unitarios: cuatro decimales, como en la base. */
export function round4(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
}
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const base: Record<string, [string, number]> = { kg: ['masa', 1000], g: ['masa', 1], L: ['volumen', 1000], ml: ['volumen', 1] };
/** Cuántas unidades nuevas equivalen a una anterior; undefined si debe indicarlo el usuario. */
export function unitFactor(from: string, to: string): number | undefined {
  const a = base[from], b = base[to];
  return a && b && a[0] === b[0] ? a[1] / b[1] : undefined;
}

export type CorrectionRecipe = { salePrice: number; totalCost: number; ingredients: { id: string; quantity: number; subtotalCost: number }[] };
/** Recalcula solo las líneas del insumo corregido; el resto del costo se conserva. */
export function correctRecipe(recipe: CorrectionRecipe, quantities: Record<string, number>, costPerUnit: number) {
  const ingredients = recipe.ingredients.map((i) => ({ id: i.id, quantity: round4(quantities[i.id]), subtotalCost: money(round4(quantities[i.id]) * costPerUnit) }));
  const change = ingredients.reduce((sum, item, n) => sum + item.subtotalCost - recipe.ingredients[n].subtotalCost, 0);
  const totalCost = Math.max(0, money(recipe.totalCost + change));
  return { ingredients, totalCost, foodCostPct: recipe.salePrice > 0 ? money(totalCost / recipe.salePrice * 100) : 0 };
}
