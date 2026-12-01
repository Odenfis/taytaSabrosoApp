import test from 'node:test';
import assert from 'node:assert/strict';
import { igvRateLabel, isHistoricalAdditiveOrder, normalizeUnpaidOrder, orderTotalsFromItems } from '../src/lib/orderTotals.ts';
import type { Order } from '../src/types.ts';

const item = (price: number, quantity: number) => ({ price, quantity });

test('precio ingresado ya incluye IGV de restaurantes (10,5 %), base por línea', () => {
  assert.deepEqual(orderTotalsFromItems([item(45, 1)]), { subtotal: 40.72, igv: 4.28, total: 45 });
  assert.deepEqual(orderTotalsFromItems([item(45, 2), item(5.5, 1)]), { subtotal: 86.43, igv: 9.07, total: 95.5 });
  // Mismos importes que la factura FF01-1038 del sistema anterior: 172.85 + 18.15 = 191.
  assert.deepEqual(orderTotalsFromItems([item(115, 1), item(22, 1), item(18, 3)]), { subtotal: 172.85, igv: 18.15, total: 191 });
});

test('el porcentaje rotulado corresponde a los montos guardados', () => {
  assert.equal(igvRateLabel({ subtotal: 40.72, igv: 4.28 }), '10,5 %');
  assert.equal(igvRateLabel({ subtotal: 2.71, igv: 0.29 }), '10,5 %');
  assert.equal(igvRateLabel({ subtotal: 38.14, igv: 6.86 }), '18 %');
  assert.equal(igvRateLabel({ subtotal: 0, igv: 0 }), '10,5 %');
});

test('normaliza órdenes pendientes y conserva tickets cobrados', () => {
  const legacy = { status: 'por_cobrar', subtotal: 45, igv: 8.1, total: 53.1,
    items: [{ price: 45, quantity: 1 }] } as Order;
  assert.deepEqual(normalizeUnpaidOrder(legacy), { ...legacy, subtotal: 40.72, igv: 4.28, total: 45 });
  const paid = { ...legacy, status: 'cobrado' as const };
  assert.strictEqual(normalizeUnpaidOrder(paid), paid);
  assert.equal(isHistoricalAdditiveOrder(paid), true);
  assert.equal(isHistoricalAdditiveOrder({ ...paid, total: 45 }), false);
});
