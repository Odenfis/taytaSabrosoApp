import assert from 'node:assert/strict';
import test from 'node:test';
import { changeQuantity, dispatchedLine, pendingLine } from '../src/lib/orderItems';
import type { OrderItem } from '../src/types';

const line = (extra: Partial<OrderItem> = {}): OrderItem => ({ id: 'a', productId: 'lomo', name: 'Lomo', price: 45, quantity: 1, status: 'en_cocina', addedAt: '12:00', ...extra });

test('aumentar un plato despachado crea una línea por enviar y la siguiente se suma a ella', () => {
  const once = changeQuantity([line()], 'a', 1, 'new', '12:30');
  assert.deepEqual(once.map((i) => [i.id, i.quantity, i.status]), [['a', 1, 'en_cocina'], ['new', 1, 'agregado']]);
  const twice = changeQuantity(once, 'a', 1, 'other', '12:31');
  assert.deepEqual(twice.map((i) => [i.id, i.quantity]), [['a', 1], ['new', 2]]);
});

test('reducir afecta solo la línea elegida y la elimina al llegar a cero', () => {
  const items = [line({ quantity: 2 }), line({ id: 'b', status: 'agregado' })];
  assert.deepEqual(changeQuantity(items, 'a', -1, 'x', '').map((i) => i.quantity), [1, 1]);
  assert.deepEqual(changeQuantity(items, 'b', -1, 'x', '').map((i) => i.id), ['a']);
});

test('las notas distintas no se mezclan', () => {
  const items = [line(), line({ id: 'b', status: 'agregado', notes: 'sin ají' })];
  assert.equal(pendingLine(items, 'lomo'), undefined);
  assert.equal(pendingLine(items, 'lomo', 'sin ají')?.id, 'b');
  assert.equal(dispatchedLine(items, 'lomo', '')?.id, 'a');
  assert.equal(changeQuantity(items, 'a', 1, 'new', '').length, 3);
});
