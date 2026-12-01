import type { Order, OrderItem } from '../types';

type PricedItem = Pick<OrderItem, 'price' | 'quantity'>;

/**
 * IGV de restaurantes (Ley 31556): 10,5 % en 2026. Confirmar con el contador la tasa desde 2027.
 * La base se calcula por línea, igual que el comprobante electrónico.
 */
export const RESTAURANT_IGV_BASIS_POINTS = 1050;

export function orderTotalsFromItems(items: PricedItem[]) {
  let totalCents = 0, baseCents = 0;
  for (const item of items) {
    const lineCents = Math.round(item.price * item.quantity * 100);
    totalCents += lineCents;
    baseCents += Math.round(lineCents * 10000 / (10000 + RESTAURANT_IGV_BASIS_POINTS));
  }
  return { subtotal: baseCents / 100, igv: (totalCents - baseCents) / 100, total: totalCents / 100 };
}

/** Porcentaje que corresponde a los montos guardados: ventas anteriores conservan su 18 %. */
export function igvRateLabel(order: Pick<Order, 'subtotal' | 'igv'>): string {
  if (!(order.subtotal > 0)) return '10,5 %';
  const rate = order.igv / order.subtotal;
  return Math.abs(rate - 0.105) <= Math.abs(rate - 0.18) ? '10,5 %' : '18 %';
}

export function normalizeUnpaidOrder(order: Order): Order {
  return order.status === 'cobrado' || order.status === 'anulado'
    ? order
    : { ...order, ...orderTotalsFromItems(order.items) };
}

export function isHistoricalAdditiveOrder(order: Order): boolean {
  return order.status === 'cobrado' && Math.round(order.total * 100) !== Math.round(orderTotalsFromItems(order.items).total * 100);
}
