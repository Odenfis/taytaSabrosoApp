import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { io as connect } from '../../node_modules/socket.io-client/build/esm/index.js';
const database = process.env.INSUMO_TEST_DATABASE;
assert.match(database ?? '', /^tayta_insumos_test_[a-f0-9]{32}$/);
assert.ok(process.env.DATABASE_URL?.includes(';database=' + database));
const { prisma } = await import('../src/lib/prisma.js');
const insumos = await import('../src/services/insumo.service.js');
const master = await import('../src/services/master.service.js');
const { createPurchase } = await import('../src/services/purchase.service.js');
const { addKardexAdjustment } = await import('../src/services/kardex.service.js');
const orders = await import('../src/services/order.service.js');
const { createApp } = await import('../src/app.js');
const { initRealtime } = await import('../src/lib/realtime.js');
const { signAccessToken, hashToken, verifyAccessToken } = await import('../src/lib/auth.js');
const id = () => randomUUID(); const companyId = 'el-tayta'; let passed = 0;
async function check(name: string, run: () => Promise<void>) { await run(); passed++; console.log('✓ SQL: ' + name); }
const base = { companyId, name: 'Sal de prueba', category: 'Abarrotes & Especias' as const, unit: 'kg' as const, currentStock: 0, minStock: 5, costPerUnit: 2 };
const make = (extra = {}) => insumos.createInsumo({ ...base, id: id(), ...extra });
const purchase = (insumo: any, quantity = 2) => createPurchase({ companyId, invoiceNumber: id(), supplierName: 'Proveedor prueba', supplierRuc: '20111111111', total: Math.round(quantity * 2 * 1.18 * 100) / 100, paymentStatus: 'Crédito 15 días', paidFromCash: false, clientOpId: id(), items: [{ insumoId: insumo.id, insumoName: insumo.name, unit: insumo.unit, quantity, unitCost: 2, totalCost: quantity * 2 }] });
const adjustment = (insumo: any, quantity: number, type: 'AJUSTE_MERMA' | 'ENTRADA_COMPRA' = 'AJUSTE_MERMA') => addKardexAdjustment({ insumoId: insumo.id, companyId, quantity, type, reason: 'Prueba aislada', clientOpId: id() });
const recipeInput = (insumo: any) => ({ companyId, id: id(), productName: 'Plato ' + id().slice(0, 8), category: 'platos', salePrice: 10, totalCost: 2, theoreticalFoodCostPct: 20, portions: 1, ingredients: [{ insumoId: insumo.id, insumoName: insumo.name, quantity: 1, unit: insumo.unit, costPerUnit: 2, subtotalCost: 2 }] });
try {
for (const [key, ruc] of [['el-tayta', '20111111111'], ['el-sabroso', '20222222222']]) await prisma.company.create({ data: { id: key, name: key, tradeName: key, ruc, specialty: 'Prueba', themeColor: '#ffb597', accentColor: '#823b19', badgeText: 'Prueba', address: 'Prueba' } });
await prisma.table.create({ data: { id: 'test-table', companyId, number: '01', capacity: 4, zone: 'Salón Principal' } });
await check('UUID de alta y reintento no duplican ni restauran stock de compras posteriores', async () => {
  const draft = { ...base, id: id() }; const first = await insumos.createInsumo(draft); const repeat = await insumos.createInsumo(draft); assert.equal(first.id, repeat.id);
  await purchase(first); await insumos.createInsumo(draft);
  assert.equal(Number((await prisma.insumo.findUniqueOrThrow({ where: { id: first.id } })).currentStock), 2);
  assert.equal(await prisma.insumo.count({ where: { id: first.id } }), 1);
});
await check('altas concurrentes reciben códigos distintos', async () => {
  const [a, b] = await Promise.all([make(), make()]); assert.notEqual(a.code, b.code);
});
await check('unidad/costo inicial corregibles sin uso; mínimo cero y reintento de edición', async () => {
  const row = await make(); assert.equal(row.canEditBase, true);
  const patch = { unit: 'g' as const, costPerUnit: 0.1234, minStock: 0, expectedVersion: row.version };
  const updated = await insumos.updateInsumo(row.id, patch); assert.equal(updated.unit, 'g'); assert.equal(updated.minStock, 0); assert.equal(updated.costPerUnit, 0.1234);
  assert.equal((await insumos.updateInsumo(row.id, patch)).version, updated.version);
  assert.equal(await prisma.kardexMovement.count({ where: { insumoId: row.id } }), 0);
});
await check('stock existente bloquea cambiar unidad o costo inicial', async () => {
  const row = await make({ currentStock: 5 });
  for (const update of [{ unit: 'g' as const }, { costPerUnit: 3 }]) await assert.rejects(insumos.updateInsumo(row.id, update), (e: any) => e.code === 'INSUMO_BASE_LOCKED');
  await assert.rejects(insumos.deleteInsumo(row.id), (e: any) => e.code === 'INSUMO_HAS_STOCK');
});
await check('nombre sincroniza fichas activas conservando cantidades/costos e historial', async () => {
  const row = await make(); const recipe = await master.createRecipe(recipeInput(row)); await purchase(row, 1);
  const beforeMovement = await prisma.kardexMovement.findMany({ where: { insumoId: row.id } }); const beforePurchase = await prisma.purchaseItem.findMany({ where: { insumoId: row.id } });
  const before = await prisma.recipeIngredient.findFirstOrThrow({ where: { recipeId: recipe.id } });
  const updated = await insumos.updateInsumo(row.id, { name: 'Sal renombrada', minStock: 0 });
  assert.equal(updated.canEditBase, false);
  const after = await prisma.recipeIngredient.findUniqueOrThrow({ where: { id: before.id } }); assert.equal(after.insumoName, 'Sal renombrada'); assert.equal(Number(after.quantity), Number(before.quantity)); assert.equal(Number(after.costPerUnit), Number(before.costPerUnit));
  assert.deepEqual(await prisma.kardexMovement.findMany({ where: { insumoId: row.id } }), beforeMovement); assert.deepEqual(await prisma.purchaseItem.findMany({ where: { insumoId: row.id } }), beforePurchase);
});
await check('recetas activas bloquean baja y se identifican por nombre', async () => {
  const row = await make(); const recipe = await master.createRecipe(recipeInput(row));
  await assert.rejects(insumos.deleteInsumo(row.id), (e: any) => e.code === 'INSUMO_IN_RECIPES' && e.message.includes(recipe.productName));
  await assert.rejects(insumos.updateInsumo(row.id, { unit: 'g' }), (e: any) => e.code === 'INSUMO_BASE_LOCKED');
});
let deleted: any;
await check('baja con historial conserva compras/Kardex y respuesta definitiva idempotente', async () => {
  const row = await make(); await purchase(row); await adjustment(row, 2);
  const history = await prisma.kardexMovement.findMany({ where: { insumoId: row.id } });
  const current = await prisma.insumo.findUniqueOrThrow({ where: { id: row.id } }); deleted = await insumos.deleteInsumo(row.id, current.version);
  assert.equal(deleted.isDeleted, true); assert.equal(Number(deleted.currentStock), 0);
  assert.equal((await insumos.deleteInsumo(row.id, current.version)).version, deleted.version);
  assert.ok(await prisma.insumo.findUnique({ where: { id: row.id } })); assert.deepEqual(await prisma.kardexMovement.findMany({ where: { insumoId: row.id } }), history);
  assert.equal(await prisma.purchaseItem.count({ where: { insumoId: row.id } }), 1);
  assert.ok(!(await insumos.listInsumos()).some((i: any) => i.id === row.id));
});
await check('insumo eliminado bloquea compra/receta/ajuste sin escrituras parciales', async () => {
  const before = { purchases: await prisma.purchase.count(), products: await prisma.product.count(), kardex: await prisma.kardexMovement.count() };
  await assert.rejects(purchase(deleted), (e: any) => e.code === 'INSUMO_DELETED');
  await assert.rejects(master.createRecipe(recipeInput(deleted)), (e: any) => e.code === 'INSUMO_DELETED');
  await assert.rejects(adjustment(deleted, 1, 'ENTRADA_COMPRA'), (e: any) => e.code === 'INSUMO_DELETED');
  assert.deepEqual({ purchases: await prisma.purchase.count(), products: await prisma.product.count(), kardex: await prisma.kardexMovement.count() }, before);
});
await check('compras y ajustes incrementan versión y edición antigua no pisa sus costos', async () => {
  const row = await make(); await purchase(row);
  await assert.rejects(insumos.updateInsumo(row.id, { name: 'Cambio antiguo', expectedVersion: row.version }), (e: any) => e.code === 'INSUMO_VERSION_CONFLICT');
  const current = await prisma.insumo.findUniqueOrThrow({ where: { id: row.id } }); assert.ok(current.version > row.version);
  await insumos.updateInsumo(row.id, { name: 'Cambio revisado', expectedVersion: current.version });
  assert.equal(Number((await prisma.insumo.findUniqueOrThrow({ where: { id: row.id } })).currentStock), 2);
});
await check('dos ediciones de la misma versión producen un ganador y un conflicto', async () => {
  const row = await make(); const result = await Promise.allSettled([insumos.updateInsumo(row.id, { name: 'Terminal A', expectedVersion: row.version }), insumos.updateInsumo(row.id, { name: 'Terminal B', expectedVersion: row.version })]);
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1); const rejected = result.find((r) => r.status === 'rejected') as PromiseRejectedResult; assert.equal(rejected.reason.code, 'INSUMO_VERSION_CONFLICT');
});
await check('compra/eliminación concurrentes no dejan stock en una baja confirmada', async () => {
  for (let n = 0; n < 3; n++) {
    const row = await make(); const results = await Promise.allSettled([purchase(row), insumos.deleteInsumo(row.id, row.version)]);
    const current = await prisma.insumo.findUniqueOrThrow({ where: { id: row.id } });
    if (current.isDeleted) { assert.equal(Number(current.currentStock), 0); assert.equal(results[0].status, 'rejected'); }
    else { assert.equal(Number(current.currentStock), 2); assert.equal(results[1].status, 'rejected'); }
  }
});
await check('receta/eliminación concurrentes no vinculan un insumo eliminado', async () => {
  const row = await make(); await Promise.allSettled([master.createRecipe(recipeInput(row)), insumos.deleteInsumo(row.id)]);
  const current = await prisma.insumo.findUniqueOrThrow({ where: { id: row.id } }); const refs = await prisma.recipeIngredient.count({ where: { insumoId: row.id, recipe: { isDeleted: false } } });
  assert.equal(current.isDeleted && refs > 0, false);
});
await check('ajuste/eliminación concurrentes preservan la condición de stock cero', async () => {
  const row = await make(); await Promise.allSettled([adjustment(row, 1, 'ENTRADA_COMPRA'), insumos.deleteInsumo(row.id)]);
  const current = await prisma.insumo.findUniqueOrThrow({ where: { id: row.id } }); assert.equal(current.isDeleted && Number(current.currentStock) > 0, false);
});
await check('empresa ajena rechazada; insumo compartido visible y editable', async () => {
  const foreign = await make({ companyId: 'el-sabroso' });
  await assert.rejects(insumos.updateInsumo(foreign.id, { minStock: 0 }, companyId), (e: any) => e.code === 'INSUMO_COMPANY_MISMATCH');
  await assert.rejects(insumos.deleteInsumo(foreign.id, undefined, companyId), (e: any) => e.code === 'INSUMO_COMPANY_MISMATCH');
  const shared = await make({ companyId: null }); await insumos.updateInsumo(shared.id, { minStock: 0 }, companyId);
  assert.ok((await insumos.listInsumos(undefined, undefined, companyId)).some((i: any) => i.id === shared.id)); assert.ok(!(await insumos.listInsumos('el-sabroso', undefined, companyId)).some((i: any) => i.id === foreign.id));
});
await check('unidades inconsistentes se rechazan en compras y recetas', async () => {
  const row = await make(); const input = recipeInput(row); input.ingredients[0].unit = 'g';
  await assert.rejects(master.createRecipe(input), (e: any) => e.code === 'INSUMO_UNIT_MISMATCH');
  await assert.rejects(purchase({ ...row, unit: 'g' }), (e: any) => e.code === 'INSUMO_UNIT_MISMATCH');
});
await check('devolución histórica puede reponer una referencia conservada dada de baja', async () => {
  const row = await make({ currentStock: 1 }); const recipe = await master.createRecipe(recipeInput(row));
  const order = await orders.openOrderForTable('test-table', { clientOpId: id() }); const added = await orders.addItemToOrder(order.id, { productId: recipe.productId! }); await orders.sendToKitchen(order.id);
  // Simula una baja antigua ya existente: la nueva API impediría dar de baja esta ficha activa.
  await prisma.insumo.update({ where: { id: row.id }, data: { isDeleted: true } });
  await orders.removeItemFromOrder(order.id, added.items[0].id);
  const restored = await prisma.insumo.findUniqueOrThrow({ where: { id: row.id } }); assert.equal(restored.isDeleted, true); assert.equal(Number(restored.currentStock), 1);
  assert.equal(await prisma.kardexMovement.count({ where: { insumoId: row.id, type: 'ENTRADA_DEVOLUCION_VENTA_POS' } }), 1);
});
// ---- Corrección de unidad ----
const lomoRecipe = async (insumo: any, quantity: number, cost: number, extra = 0, company = companyId) => master.createRecipe({ ...recipeInput(insumo), companyId: company, salePrice: 20,
  totalCost: Math.round((quantity * cost + extra) * 100) / 100, ingredients: [{ insumoId: insumo.id, insumoName: insumo.name, quantity, unit: insumo.unit, costPerUnit: cost, subtotalCost: Math.round(quantity * cost * 100) / 100 }] });
const correction = async (insumoId: string, extra: any = {}, factor = 1000) => {
  const ctx: any = await insumos.getUnitCorrection(insumoId);
  return { id: id(), expectedVersion: ctx.insumo.version, unit: 'g' as const, reason: 'Se registró en kg', currentStock: ctx.insumo.currentStock * factor, minStock: ctx.insumo.minStock * factor,
    costPerUnit: ctx.insumo.costPerUnit / factor, physicalCount: false, ingredients: ctx.recipes.flatMap((r: any) => r.ingredients.map((i: any) => ({ id: i.id, quantity: i.quantity * factor }))), ...extra };
};
const code = (value: string) => (e: any) => e.code === value;
await check('corrección kg→g: insumo, ficha y Kardex juntos; historial intacto; reintento no duplica', async () => {
  const row = await make({ costPerUnit: 28 }); await createPurchase({ companyId, invoiceNumber: id(), supplierName: 'P', supplierRuc: '20111111111', total: 99.12, paymentStatus: 'Crédito 15 días', clientOpId: id(), items: [{ insumoId: row.id, insumoName: row.name, unit: 'kg', quantity: 3, unitCost: 28, totalCost: 84 }] });
  const recipe = await lomoRecipe(row, 0.2, 28, 3);
  const history = await prisma.kardexMovement.findMany({ where: { insumoId: row.id } }); const bought = await prisma.purchaseItem.findMany({ where: { insumoId: row.id } });
  const body = await correction(row.id); const done: any = await insumos.correctInsumoUnit(row.id, body);
  assert.deepEqual([done.unit, done.currentStock, done.minStock, done.costPerUnit], ['g', 3000, 5000, 0.028]);
  const after = await prisma.recipe.findUniqueOrThrow({ where: { id: recipe.id }, include: { ingredients: true } });
  assert.deepEqual([after.ingredients[0].unit, Number(after.ingredients[0].quantity), Number(after.ingredients[0].costPerUnit), Number(after.ingredients[0].subtotalCost), Number(after.totalCost), Number(after.theoreticalFoodCostPct)], ['g', 200, 0.028, 5.6, 8.6, 43]);
  const moves = await prisma.kardexMovement.findMany({ where: { insumoId: row.id, type: 'CORRECCION_UNIDAD' }, orderBy: { timestamp: 'asc' } });
  assert.deepEqual(moves.map((m) => [Number(m.quantity), m.unit, Number(m.stockBefore), Number(m.stockAfter), Number(m.totalCost)]), [[-3, 'kg', 3, 0, 84], [3000, 'g', 0, 3000, 84]]);
  assert.deepEqual(await prisma.kardexMovement.findMany({ where: { insumoId: row.id, type: { not: 'CORRECCION_UNIDAD' } } }), history); assert.deepEqual(await prisma.purchaseItem.findMany({ where: { insumoId: row.id } }), bought);
  assert.equal((await insumos.correctInsumoUnit(row.id, body) as any).version, done.version); assert.equal(await prisma.kardexMovement.count({ where: { insumoId: row.id, type: 'CORRECCION_UNIDAD' } }), 2);
  await assert.rejects(insumos.correctInsumoUnit(row.id, { ...body, id: id() }), code('INSUMO_VERSION_CONFLICT'));
});
await check('corrección solo de etiqueta conserva números; bot→ml usa la equivalencia indicada', async () => {
  const row = await make({ currentStock: 200, costPerUnit: 0.028 }); const recipe = await lomoRecipe(row, 150, 0.028);
  await insumos.correctInsumoUnit(row.id, await correction(row.id, {}, 1)); const line = await prisma.recipeIngredient.findFirstOrThrow({ where: { recipeId: recipe.id } });
  assert.deepEqual([line.unit, Number(line.quantity), Number(line.subtotalCost)], ['g', 150, 4.2]);
  const bottle = await make({ unit: 'bot', currentStock: 2, costPerUnit: 30 }); const drink = await lomoRecipe(bottle, 0.1, 30);
  const done: any = await insumos.correctInsumoUnit(bottle.id, await correction(bottle.id, { unit: 'ml' }, 750)); assert.deepEqual([done.unit, done.currentStock, done.costPerUnit], ['ml', 1500, 0.04]);
  assert.equal(Number((await prisma.recipeIngredient.findFirstOrThrow({ where: { recipeId: drink.id } })).quantity), 75);
});
await check('con ventas exige conteo; venta y devolución posteriores usan la unidad nueva con cuatro decimales', async () => {
  await prisma.table.create({ data: { id: 'test-table-2', companyId, number: '02', capacity: 4, zone: 'Salón Principal' } });
  const row = await make({ currentStock: 3, costPerUnit: 28 }); const recipe = await lomoRecipe(row, 0.2, 28);
  const order = await orders.openOrderForTable('test-table-2', { clientOpId: id() }); await orders.addItemToOrder(order.id, { productId: recipe.productId! }); await orders.sendToKitchen(order.id);
  assert.equal((await insumos.getUnitCorrection(row.id)).sold, true);
  await assert.rejects(insumos.correctInsumoUnit(row.id, await correction(row.id)), code('INSUMO_COUNT_REQUIRED'));
  await insumos.correctInsumoUnit(row.id, await correction(row.id, { physicalCount: true, currentStock: 2750.5 }));
  const stock = async () => Number((await prisma.insumo.findUniqueOrThrow({ where: { id: row.id } })).currentStock);
  const second = await orders.addItemToOrder(order.id, { productId: recipe.productId!, notes: 'aparte' }); await orders.sendToKitchen(order.id); assert.equal(await stock(), 2550.5);
  const sale = await prisma.kardexMovement.findFirstOrThrow({ where: { insumoId: row.id, type: 'SALIDA_VENTA_POS', unit: 'g' } }); assert.equal(Number(sale.totalCost), 5.6);
  await orders.removeItemFromOrder(order.id, second.items.find((i: any) => i.notes === 'aparte')!.id); assert.equal(await stock(), 2750.5);
});
await check('g→kg conserva 0.005 al volver a guardar la ficha y al vender', async () => {
  await prisma.table.create({ data: { id: 'test-table-3', companyId, number: '03', capacity: 4, zone: 'Salón Principal' } });
  const row = await make({ unit: 'g', currentStock: 1000, costPerUnit: 0.03 }); const recipe = await lomoRecipe(row, 5, 0.03);
  await insumos.correctInsumoUnit(row.id, await correction(row.id, { unit: 'kg' }, 0.001));
  const line = await prisma.recipeIngredient.findFirstOrThrow({ where: { recipeId: recipe.id } });
  await master.updateRecipe(recipe.id, { ingredients: [{ insumoId: row.id, insumoName: row.name, quantity: Number(line.quantity), unit: 'kg', costPerUnit: 30, subtotalCost: 0.15 }] });
  const order = await orders.openOrderForTable('test-table-3', { clientOpId: id() }); await orders.addItemToOrder(order.id, { productId: recipe.productId! }); await orders.sendToKitchen(order.id);
  assert.equal(Number((await prisma.insumo.findUniqueOrThrow({ where: { id: row.id } })).currentStock), 0.995);
});
await check('insumo compartido corrige fichas de ambas empresas y solo con administrador global', async () => {
  const row = await make({ companyId: null, currentStock: 1, costPerUnit: 28 }); const a = await lomoRecipe(row, 0.1, 28); const b = await lomoRecipe(row, 0.3, 28, 0, 'el-sabroso');
  const body = await correction(row.id); assert.equal(body.ingredients.length, 2);
  await assert.rejects(insumos.getUnitCorrection(row.id, companyId), code('INSUMO_SHARED_ADMIN')); await assert.rejects(insumos.correctInsumoUnit(row.id, body, companyId), code('INSUMO_SHARED_ADMIN'));
  const foreign = await make({ companyId: 'el-sabroso' }); await assert.rejects(insumos.getUnitCorrection(foreign.id, companyId), code('INSUMO_COMPANY_MISMATCH'));
  await insumos.correctInsumoUnit(row.id, body);
  assert.equal(await prisma.recipeIngredient.count({ where: { recipeId: { in: [a.id, b.id] }, unit: 'g' } }), 2);
});
await check('un fallo a mitad no deja cambios parciales; ficha modificada, simultaneidad y Transformaciones', async () => {
  const row = await make({ currentStock: 1, costPerUnit: 28 }); await lomoRecipe(row, 0.1, 28); const second = await lomoRecipe(row, 0.2, 28);
  const snapshot = async () => ({ insumo: await prisma.insumo.findUnique({ where: { id: row.id } }), lines: await prisma.recipeIngredient.findMany({ where: { insumoId: row.id }, orderBy: { id: 'asc' } }), kardex: await prisma.kardexMovement.count({ where: { insumoId: row.id } }) });
  const before = await snapshot(); const good = await correction(row.id); const bad = structuredClone(good); bad.ingredients.at(-1).quantity = 99000000;
  await assert.rejects(insumos.correctInsumoUnit(row.id, bad), code('INVALID_FOOD_COST'));
  // Fallo después de todas las escrituras: la auditoría rechaza un usuario imposible de guardar.
  await assert.rejects(insumos.correctInsumoUnit(row.id, good, null, { userId: 'x'.repeat(80), deviceId: 'test' })); assert.deepEqual(await snapshot(), before);
  await master.updateRecipe(second.id, { ingredients: [{ insumoId: row.id, insumoName: row.name, quantity: 0.25, unit: 'kg', costPerUnit: 28, subtotalCost: 7 }] });
  await assert.rejects(insumos.correctInsumoUnit(row.id, good), code('INSUMO_RECIPES_CHANGED'));
  const template = await prisma.transformationTemplate.create({ data: { id: id(), companyId, name: 'Despiece', sourceId: row.id, definition: '{}' } }); const next = await correction(row.id);
  await assert.rejects(insumos.correctInsumoUnit(row.id, next), code('INSUMO_IN_TRANSFORMATIONS')); await prisma.transformationTemplate.update({ where: { id: template.id }, data: { active: false } });
  const race = await Promise.allSettled([insumos.correctInsumoUnit(row.id, next), insumos.correctInsumoUnit(row.id, { ...next, id: id() })]); assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
});
await check('ajuste preparado con la unidad anterior se rechaza sin descontar', async () => {
  const row = await make({ currentStock: 2 }); await insumos.correctInsumoUnit(row.id, await correction(row.id)); const adjust = (extra: any, actor?: any) => addKardexAdjustment({ insumoId: row.id, companyId, quantity: 1, type: 'AJUSTE_MERMA', reason: 'Pendiente', clientOpId: id(), ...extra }, actor);
  await assert.rejects(adjust({ unit: 'kg' }), code('INSUMO_UNIT_MISMATCH')); await assert.rejects(adjust({}, { userId: 'u', deviceId: 'd', offline: {} }), code('INSUMO_UNIT_MISMATCH'));
  assert.equal(Number((await prisma.insumo.findUniqueOrThrow({ where: { id: row.id } })).currentStock), 2000); await adjust({ unit: 'g' });
});
await prisma.user.create({ data: { id: 'test-user', name: 'Administrador prueba', pinHash: bcrypt.hashSync('9876', 4), role: 'Administrador', terminal: 'Pruebas', companyId: null } });
await prisma.device.create({ data: { id: 'test-device', name: 'Pruebas', terminalCode: 'TERM-TEST' } });
const token = signAccessToken({ sub: 'test-user', deviceId: 'test-device', role: 'Administrador', name: 'Administrador prueba' });
await prisma.session.create({ data: { id: id(), userId: 'test-user', deviceId: 'test-device', tokenHash: hashToken(token), expiresAt: new Date(verifyAccessToken(token).exp * 1000) } });
const web = express(); web.use(express.static(path.resolve('../dist'))); web.use(createApp());
const http = createServer(web); const realtime = initRealtime(http);
await new Promise<void>((resolve) => http.listen(process.argv.includes('--browser') ? 4310 : 0, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:' + (http.address() as any).port;
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const sockets = [connect(url, { auth: { token }, transports: ['websocket'] }), connect(url, { auth: { token }, transports: ['websocket'] })];
try {
  await Promise.all(sockets.map((socket) => new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); })));
  sockets.forEach((socket) => socket.emit('join-company', { companyId }));
  const deadline = Date.now() + 3000; while ((await realtime.in('company:' + companyId).fetchSockets()).length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await realtime.in('company:' + companyId).fetchSockets()).length, 2);
  await check('HTTP rechaza editar stock/empresa y responde conflictos de versión', async () => {
    const row = await make(); const endpoint = url + '/api/catalogs/insumos/' + row.id;
    for (const body of [{ currentStock: 200 }, { companyId: 'el-sabroso' }]) assert.equal((await fetch(endpoint, { method: 'PATCH', headers, body: JSON.stringify(body) })).status, 400);
    await insumos.updateInsumo(row.id, { name: 'Actual' });
    const conflict = await fetch(endpoint, { method: 'PATCH', headers, body: JSON.stringify({ name: 'Antiguo', expectedVersion: row.version }) }); assert.equal(conflict.status, 409); assert.equal((await conflict.json()).error.code, 'INSUMO_VERSION_CONFLICT');
  });
  await check('dos terminales reciben edición/baja; REST conserva código y mínimo cero', async () => {
    const row = await make();
    const listen = (action: string) => Promise.all(sockets.map((socket) => new Promise<any>((resolve, reject) => { const timer = setTimeout(() => reject(new Error('Sin evento ' + action)), 5000); const handler = (event: any) => { if (event.insumoId === row.id && event.action === action) { clearTimeout(timer); socket.off('insumo:changed', handler); resolve(event); } }; socket.on('insumo:changed', handler); })));
    const events = listen('update'); const changed = await fetch(`${url}/api/catalogs/insumos/${row.id}`, { method: 'PATCH', headers, body: JSON.stringify({ minStock: 0, name: 'Revisado por terminal A', expectedVersion: row.version }) }); assert.equal(changed.status, 200); const updated = await changed.json(); await events;
    const all = await fetch(url + '/api/catalogs/insumos', { headers }); const exact = (await all.json()).find((i: any) => i.id === row.id); assert.equal(exact.code, row.code); assert.equal(exact.minStock, 0); assert.equal(exact.version, updated.version);
    const removed = listen('delete'); const deletion = await fetch(`${url}/api/catalogs/insumos/${row.id}?expectedVersion=${updated.version}`, { method: 'DELETE', headers }); assert.equal(deletion.status, 200); assert.equal((await deletion.json()).isDeleted, true); await removed;
  });
  await check('HTTP: corrección solo para Administrador', async () => {
    const row = await make({ currentStock: 1 }); const endpoint = `${url}/api/catalogs/insumos/${row.id}/unit-correction`; const body = JSON.stringify(await correction(row.id));
    await prisma.user.create({ data: { id: 'test-chief', name: 'Jefe prueba', pinHash: bcrypt.hashSync('5432', 4), role: 'Jefe de restaurante', terminal: 'Pruebas', companyId } });
    const chief = signAccessToken({ sub: 'test-chief', deviceId: 'test-device', role: 'Jefe de restaurante', name: 'Jefe prueba' });
    await prisma.session.create({ data: { id: id(), userId: 'test-chief', deviceId: 'test-device', tokenHash: hashToken(chief), expiresAt: new Date(verifyAccessToken(chief).exp * 1000) } });
    const chiefHeaders = { ...headers, Authorization: 'Bearer ' + chief };
    assert.equal((await fetch(endpoint, { headers: chiefHeaders })).status, 403); assert.equal((await fetch(endpoint, { method: 'POST', headers: chiefHeaders, body })).status, 403);
    assert.equal((await fetch(endpoint, { headers })).status, 200); const ok = await fetch(endpoint, { method: 'POST', headers, body }); assert.equal(ok.status, 200); assert.equal((await ok.json()).unit, 'g');
    assert.equal(await prisma.operationAudit.count({ where: { entityId: row.id, action: 'corregir_unidad_insumo', actorUserId: 'test-user' } }), 1);
  });
  console.log(passed + ' escenarios SQL/API/realtime de insumos aprobados.');
  if (process.argv.includes('--browser-auto')) {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(url); await page.getByPlaceholder('Ingresa tu PIN').fill('9876'); await page.locator('#btn-login-submit').click(); await page.locator('#btn-logout').waitFor();
      await page.getByRole('button', {name: /Kardex/}).first().click();
      await page.getByRole('button', {name: 'Nuevo Insumo'}).click();
      let dialog = page.getByRole('dialog', {name: 'Nuevo insumo'});
      await dialog.getByLabel('Nombre del insumo').fill('Lomo prueba firma');
      const costInput=dialog.getByLabel('Costo inicial por unidad (S/)');
      await costInput.focus();await costInput.pressSequentially('4.8');assert.equal(await costInput.inputValue(),'4.8');
      await costInput.fill('');assert.equal(await costInput.inputValue(),'');await dialog.getByLabel('Nombre del insumo').focus();assert.equal(await costInput.inputValue(),'');
      await costInput.fill('000.2500');await dialog.getByLabel('Nombre del insumo').focus();assert.equal(await costInput.inputValue(),'0.2500');
      await costInput.fill('04.8');await dialog.getByLabel('Nombre del insumo').focus();assert.equal(await costInput.inputValue(),'4.8');
      await costInput.fill('20');
      await page.screenshot({path:'/tmp/tayta-insumo-modal.png'});
      for(const theme of ['light','dark']){
        await page.evaluate(t=>document.documentElement.setAttribute('data-theme',t),theme);await page.waitForTimeout(500);
        for(const width of [390,768]){await page.setViewportSize({width,height:900});await page.screenshot({path:`/tmp/tayta-insumo-${theme}-${width}.png`});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));}
      }
      for(let n=0;n<15;n++){await page.keyboard.press('Tab');assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)));}
      await page.setViewportSize({width:1440,height:1000});
      await dialog.getByRole('button', {name: 'Guardar insumo'}).click();
      await dialog.waitFor({state:'hidden'});
      await page.getByText('Lomo prueba firma', {exact:true}).first().waitFor();
      // Ampliar solo el DOM de prueba para verificar encabezados con muchas filas;
      // se retiran las copias antes de continuar con los flujos de inventario.
      for (const [tab, label] of [['Existencias Físicas', 'Tabla de existencias físicas'], ['Movimientos Kardex', 'Tabla de movimientos de kardex']]) {
        await page.getByRole('button', {name: new RegExp(tab)}).click();
        const region = page.getByRole('region', {name: label});
        await region.evaluate(el => { const body = el.querySelector('tbody')!; let row = body.querySelector('tr'); if (!row) { row = document.createElement('tr'); for (const header of el.querySelectorAll('th')) { const cell = document.createElement('td'); cell.textContent = header.textContent + ' de prueba'; row.appendChild(cell); } } for (let i=0;i<30;i++) { const clone = row.cloneNode(true) as HTMLElement; clone.dataset.testClone='true'; body.appendChild(clone); } });
        for (const theme of ['light','dark']) for (const viewport of [{width:1440,height:900},{width:768,height:900},{width:390,height:844},{width:390,height:600}]) {
          await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
          await page.setViewportSize(viewport);
          await region.scrollIntoViewIfNeeded();
          const result = await region.evaluate(el => {
            const header = el.querySelector('thead')!; const th = el.querySelector('th')!; const td = el.querySelector('tbody td')!;
            el.scrollTop=0; el.scrollLeft=0;
            const initialHeader=header.getBoundingClientRect().top;
            const initialDelta=th.getBoundingClientRect().left-td.getBoundingClientRect().left;
            el.scrollTop=200; el.scrollLeft=100;
            return {top:header.getBoundingClientRect().top, initialHeader, scrollTop:el.scrollTop, delta:th.getBoundingClientRect().left-td.getBoundingClientRect().left, initialDelta, opaque:getComputedStyle(header).backgroundColor};
          });
          assert.ok(result.scrollTop > 0); assert.ok(Math.abs(result.top-result.initialHeader)<2); assert.ok(Math.abs(result.delta-result.initialDelta)<2); assert.notEqual(result.opaque,'rgba(0, 0, 0, 0)');
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), true);
          await page.screenshot({path:`/tmp/kardex-sticky-${tab === 'Existencias Físicas' ? 'stock' : 'movimientos'}-${theme}-${viewport.width}-${viewport.height}.png`});
        }
        await region.focus(); await page.keyboard.press('ArrowDown');
        await region.evaluate(el => el.querySelectorAll('[data-test-clone]').forEach(row=>row.remove()));
      }
      await page.setViewportSize({width:1440,height:1000});
      await page.getByRole('button', {name: /Existencias Físicas/}).click();
      console.log('PASS Chrome: encabezados fijos y alineados en dos tablas, temas y tamaños.');
      let row = await prisma.insumo.findFirstOrThrow({where:{name:'Lomo prueba firma',isDeleted:false}});
      await page.getByRole('button', {name:'Acciones de Lomo prueba firma'}).click(); await page.getByRole('menuitem', {name:'Editar insumo'}).click();
      dialog = page.getByRole('dialog', {name:'Editar insumo'}); await dialog.getByLabel('Stock mínimo').fill('3'); await dialog.getByRole('button', {name:'Guardar insumo'}).click(); await dialog.waitFor({state:'hidden'});
      row = await prisma.insumo.findUniqueOrThrow({where:{id:row.id}}); assert.equal(Number(row.minStock),3);
      await prisma.insumo.update({where:{id:row.id},data:{currentStock:4}});
      await page.reload();await page.locator('#btn-logout').waitFor();await page.getByRole('button',{name:/Kardex/}).first().click();
      await page.getByRole('button',{name:'Acciones de Lomo prueba firma'}).click();await page.getByRole('menuitem',{name:'Eliminar insumo'}).click();
      const blocked=page.getByRole('dialog',{name:'Eliminar insumo'});assert.ok(await blocked.getByRole('button',{name:'Eliminar insumo'}).isDisabled());await blocked.getByText('No se puede eliminar mientras tenga stock.',{exact:false}).waitFor();
      await page.evaluate(()=>document.documentElement.setAttribute('data-theme','light'));await page.waitForTimeout(500);await page.screenshot({path:'/tmp/tayta-insumo-eliminar-stock.png'});await blocked.getByRole('button',{name:'Cancelar',exact:true}).click();
      await prisma.insumo.update({where:{id:row.id},data:{currentStock:0}});
      await page.reload();await page.locator('#btn-logout').waitFor();await page.getByRole('button',{name:/Kardex/}).first().click();
      await page.getByRole('button', {name:'Acciones de Lomo prueba firma'}).click(); await page.getByRole('menuitem', {name:'Eliminar insumo'}).click();
      await page.getByRole('dialog',{name:'Eliminar insumo'}).getByRole('button',{name:'Eliminar insumo'}).click();
      await page.getByRole('dialog',{name:'Eliminar insumo'}).waitFor({state:'hidden'});
      assert.equal((await prisma.insumo.findUniqueOrThrow({where:{id:row.id}})).isDeleted,true);
      console.log('PASS Chrome: alta inmediata firmada, edición y baja confirmadas en SQL.');
      // Corrección de unidad desde la pantalla, con ventas previas.
      const lomo = await make({ name: 'Lomo mal medido', currentStock: 3, costPerUnit: 28 }); const plato = await lomoRecipe(lomo, 0.2, 28);
      await prisma.kardexMovement.create({ data: { id: id(), companyId, timestamp: new Date(), date: 'Hoy', time: '10:00', insumoId: lomo.id, insumoName: lomo.name, type: 'SALIDA_VENTA_POS', referenceDoc: 'Prueba', quantity: -0.2, unit: 'kg', unitCost: 28, totalCost: 5.6, stockBefore: 3.2, stockAfter: 3, clientOpId: id() } });
      await page.reload();await page.locator('#btn-logout').waitFor();await page.getByRole('button',{name:/Kardex/}).first().click();
      await page.getByRole('button',{name:'Tayta',exact:true}).first().click();await page.getByRole('button',{name:'Acciones de Lomo mal medido'}).scrollIntoViewIfNeeded();await page.waitForTimeout(800);
      await page.getByRole('button',{name:'Acciones de Lomo mal medido'}).click();await page.getByRole('menuitem',{name:'Editar insumo'}).click();
      await page.getByRole('button',{name:/Corregir unidad/}).click();
      const fix=page.getByRole('dialog',{name:'Corregir unidad'});await fix.getByLabel(/Unidad correcta/).selectOption('g');await fix.getByLabel('Motivo').fill('Se registró en kg y era en g');
      for(const n of [0,1,2])await fix.getByText('Hay que convertirlos').nth(n).click();
      const confirm=fix.getByRole('button',{name:'Confirmar corrección'});assert.ok(await confirm.isDisabled(),'sin conteo no se confirma');
      assert.equal(await fix.getByLabel('Cantidad en '+plato.productName).inputValue(),'200');await page.waitForTimeout(500);assert.equal(await fix.getByLabel(/^Costo \(/).inputValue(),'0.028');
      await fix.getByLabel(/Conteo físico/).fill('2750');assert.ok(await confirm.isEnabled());
      for(const theme of ['light','dark'])for(const width of [390,1366]){await page.evaluate(t=>document.documentElement.setAttribute('data-theme',t),theme);await page.setViewportSize({width,height:900});await page.waitForTimeout(400);assert.ok(await fix.evaluate(el=>el.scrollWidth<=el.clientWidth));await page.screenshot({path:`${process.env.SHOTS??'/tmp'}/unidad-${theme}-${width}.png`});}
      await confirm.click();await fix.waitFor({state:'hidden'});await page.getByText('2750 g',{exact:true}).waitFor();
      const fixed=await prisma.insumo.findUniqueOrThrow({where:{id:lomo.id}});assert.deepEqual([fixed.unit,Number(fixed.currentStock),Number(fixed.costPerUnit)],['g',2750,0.028]);
      await page.getByRole('button',{name:/Movimientos Kardex/}).click();assert.ok(await page.getByText('Corrección de unidad kg → g').count()>=2);
      console.log('PASS Chrome: corrección de unidad con conteo físico obligatorio.');
      // Repetir un plato ya enviado: menú y «+» abren una línea por enviar que sí descuenta.
      const mesa=await prisma.table.create({data:{id:'mesa-repetida',companyId,number:'77',capacity:4,zone:'Salón Principal'}});
      const grams=async()=>Number((await prisma.insumo.findUniqueOrThrow({where:{id:lomo.id}})).currentStock);
      const until=async(ok:()=>Promise<boolean>,what:string)=>{for(let n=0;n<60;n++){if(await ok())return;await new Promise(r=>setTimeout(r,100));}assert.fail(`${what} (quedó ${await comanda()})`);};
      const comanda=async()=>(await prisma.orderItem.findMany({where:{order:{tableId:mesa.id}}})).map(i=>`${i.status}:${Number(i.quantity)}`).sort().join();
      await page.reload();await page.locator('#btn-logout').waitFor();await page.getByRole('button',{name:/Mesas/}).first().click();
      await page.locator('#table-card-mesa-repetida').click();
      const dish=page.locator(`#prod-card-${plato.productId}`),send=page.locator('#btn-send-to-kitchen');
      await dish.click();await until(async()=>await comanda()==='agregado:1','primer plato');await page.waitForTimeout(500);
      await send.click();await until(async()=>await grams()===2550,'primer envío');await page.waitForTimeout(500);
      await dish.click();await until(async()=>await comanda()==='agregado:1,en_cocina:1','plato repetido desde el menú');
      const plus=page.getByTitle('Aumentar');assert.equal(await plus.count(),2);
      // Pulsaciones seguidas, sin esperar respuesta: la línea nueva ya tiene su identificador definitivo.
      await plus.first().click();await plus.last().click();await page.getByTitle('Disminuir').last().click();
      await until(async()=>await comanda()==='agregado:2,en_cocina:1','botones + y −');await page.waitForTimeout(500);
      assert.equal(await page.getByText('En cocina',{exact:true}).count(),1);await page.screenshot({path:`${process.env.SHOTS??'/tmp'}/plato-repetido.png`});
      await send.click();await until(async()=>await grams()===2150,'segundo envío descuenta dos platos');assert.equal(await comanda(),'en_cocina:1,en_cocina:2');
      console.log('PASS Chrome: plato repetido descuenta sus insumos.');
    } catch(e) {const page=browser.contexts()[0]?.pages()[0];if(page){console.log(await page.locator('body').innerText());await page.screenshot({path:'/tmp/tayta-insumo-ui-failure.png'});}throw e;} finally { await browser.close(); }
  }
  if (process.argv.includes('--browser')) {
    console.log('POS aislado: ' + url + ' · PIN 9876 · fin y Enter para cerrar.');
    await new Promise<void>((resolve) => { process.stdin.resume(); process.stdin.once('data', () => { process.stdin.pause(); resolve(); }); });
  }
  const ledgerDeadline = Date.now() + 3000; while (await prisma.clientOp.count() < 5 && Date.now() < ledgerDeadline) await new Promise((r) => setTimeout(r, 10));
} finally { sockets.forEach((socket) => socket.disconnect()); await new Promise<void>((resolve) => realtime.close(() => resolve())); if (http.listening) await new Promise<void>((resolve) => http.close(() => resolve())); }
} finally { await prisma.$disconnect(); }
