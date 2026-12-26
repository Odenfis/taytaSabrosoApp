import type { OrderItem } from '../types';

const sameLine = (item: OrderItem, productId: string, notes?: string) =>
  item.productId === productId && (item.notes || '') === (notes || '');

/** Línea aún no enviada a cocina con el mismo producto y las mismas notas. */
export const pendingLine = (items: OrderItem[], productId: string, notes?: string) =>
  items.find((item) => item.status === 'agregado' && sameLine(item, productId, notes));

/** Línea ya despachada equivalente: sus insumos ya se descontaron. */
export const dispatchedLine = (items: OrderItem[], productId: string, notes?: string) =>
  items.find((item) => item.status !== 'agregado' && sameLine(item, productId, notes));

/**
 * Cambia la cantidad de una línea. Aumentar una ya despachada no la modifica:
 * las unidades nuevas van a una línea por enviar, para que el siguiente envío
 * descuente sus insumos. El servidor aplica la misma regla y usa `newId`.
 */
export function changeQuantity(items: OrderItem[], itemId: string, delta: number, newId: string, addedAt: string): OrderItem[] {
  const target = items.find((item) => item.id === itemId);
  if (!target) return items;
  if (delta > 0 && target.status !== 'agregado') {
    const pending = pendingLine(items, target.productId, target.notes);
    return pending
      ? items.map((item) => (item === pending ? { ...item, quantity: item.quantity + delta } : item))
      : [...items, { ...target, id: newId, quantity: delta, status: 'agregado', addedAt }];
  }
  return items
    .map((item) => (item === target ? { ...item, quantity: item.quantity + delta } : item))
    .filter((item) => item.quantity > 0);
}
