import type { Prisma } from '@prisma/client';
import { toNum } from './utils.js';

type PricedItem = { price: number | Prisma.Decimal; quantity: number | Prisma.Decimal };

/**
 * IGV de restaurantes (Ley 31556): 10,5 % en 2026. Confirmar con el contador la tasa desde 2027.
 * Desglose informativo del ticket interno; la base se calcula por línea, igual que el comprobante.
 */
export const RESTAURANT_IGV_BASIS_POINTS = 1050;

export function orderTotalsFromItems(items: PricedItem[]) {
  let totalCents = 0, baseCents = 0;
  for (const item of items) {
    const lineCents = Math.round(toNum(item.price) * toNum(item.quantity) * 100);
    totalCents += lineCents;
    baseCents += Math.round(lineCents * 10000 / (10000 + RESTAURANT_IGV_BASIS_POINTS));
  }
  return { subtotal: baseCents / 100, igv: (totalCents - baseCents) / 100, total: totalCents / 100 };
}
