/** Costo por unidad: dos decimales, o hasta cuatro cuando hacen falta (S/ 0.028 por g). */
export function unitCostText(n: number): string {
  return Number(n).toLocaleString('en-US', { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 4 });
}
export function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
