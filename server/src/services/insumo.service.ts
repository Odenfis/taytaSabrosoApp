import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { inventoryTransaction, lockInsumos, assertInsumoCompany, notifyInventoryAfterCommit } from '../lib/inventory.js';
import { auditOperation, type OperationActor } from '../lib/operation-audit.js';
import { AppError, plain, round2, toNum } from '../lib/utils.js';
import { INSUMO_UNITS, correctRecipe } from '../lib/unit-correction.js';
import { recipeRatio } from './product.service.js';
import { emitInsumoChanged, emitKardexChanged, emitRecipeChanged } from '../lib/realtime.js';

const amount = z.number().finite().nonnegative().max(99999999.9999).refine((v) => Math.abs(v * 10000 - Math.round(v * 10000)) < 1e-5, 'Use hasta cuatro decimales.');
const fields = z.object({ name: z.string().trim().min(1).max(150),
  category: z.enum(['Carnes & Aves', 'Pescados & Mariscos', 'Verduras & Frutas', 'Abarrotes & Especias', 'Bebidas & Licores', 'Lácteos & Huevos']),
  unit: z.enum(INSUMO_UNITS), minStock: amount, costPerUnit: amount });
export const createInsumoSchema = fields.extend({ id: z.uuid().optional(), companyId: z.string().min(1).max(36).nullable().optional(),
  currentStock: amount, minStock: amount.default(0), lastPurchaseDate: z.string().max(30).optional(), clientOpId: z.string().max(36).optional() });
// Campos de existencias/empresa no se ignoran: una escritura directa debe rechazarse.
export const updateInsumoSchema = fields.partial().extend({ expectedVersion: z.number().int().positive().optional(), clientOpId: z.string().max(36).optional() }).strict();
const include = { _count: { select: { recipeIngredients: true, purchaseItems: true, kardexMovements: true } },
  recipeIngredients: { where: { recipe: { isDeleted: false } }, select: { recipe: { select: { id: true, productName: true } } } } } satisfies Prisma.InsumoInclude;
function present(row: any) {
  const { _count, recipeIngredients, ...insumo } = row;
  return plain({ ...insumo, canEditBase: toNum(row.currentStock) === 0 && Object.values(_count).every((n) => n === 0),
    activeRecipes: recipeIngredients.map((i: any) => ({ id: i.recipe.id, name: i.recipe.productName })) });
}
async function details(tx: Prisma.TransactionClient, id: string) { return tx.insumo.findUniqueOrThrow({ where: { id }, include }); }
function changed(row: any, action: 'create' | 'update' | 'delete') {
  emitInsumoChanged(row.companyId, { insumoId: row.id, companyId: row.companyId, action, name: row.name, category: row.category,
    unit: row.unit, currentStock: toNum(row.currentStock), costPerUnit: toNum(row.costPerUnit), updatedAt: new Date(row.updatedAt).toISOString() });
}
export async function listInsumos(companyId?: string, category?: string, scope?: string | null) {
  const company = scope || companyId;
  return (await prisma.insumo.findMany({ where: { isDeleted: false, ...(company ? { OR: [{ companyId: company }, { companyId: null }] } : {}), ...(category ? { category } : {}) }, include, orderBy: { code: 'asc' } })).map(present);
}
export async function createInsumo(input: z.input<typeof createInsumoSchema>, scope?: string | null, actor?: OperationActor) {
  const { clientOpId: _op, ...data } = createInsumoSchema.parse(input);
  assertInsumoCompany(data.companyId ?? null, scope);
  const id = data.id ?? randomUUID();
  const result = await inventoryTransaction(async (tx) => {
    await lockInsumos(tx, [id]);
    const existing = await tx.insumo.findUnique({ where: { id } });
    if (existing) {
      if (existing.isDeleted || existing.companyId !== (data.companyId ?? null)) throw new AppError('El identificador ya fue utilizado.', 409, 'INSUMO_ID_CONFLICT');
      return details(tx, id); // UUID de alta estable; no restablecer stock/costo de una compra posterior.
    }
    // Rango bloqueado para que dos altas no asignen el mismo código.
    await tx.$queryRaw`SELECT [codigo] FROM [dbo].[insumos] WITH (UPDLOCK, HOLDLOCK) WHERE [codigo] LIKE 'INS-%'`;
    const codes = await tx.insumo.findMany({ select: { code: true } });
    const used = new Set(codes.map((i) => i.code)); let n = 1;
    while (used.has(`INS-${String(n).padStart(3, '0')}`)) n++;
    await tx.insumo.create({ data: { ...data, id, companyId: data.companyId ?? null, code: `INS-${String(n).padStart(3, '0')}`,
      lastPurchaseDate: data.lastPurchaseDate ?? null, lastPurchaseUtc: null } });
    await auditOperation(tx, actor, data.companyId ?? 'ambas', 'crear_insumo', id);
    return details(tx, id);
  });
  changed(result, 'create'); return present(result);
}
export async function updateInsumo(id: string, input: z.input<typeof updateInsumoSchema>, scope?: string | null, actor?: OperationActor) {
  const { expectedVersion, clientOpId: _op, ...updates } = updateInsumoSchema.parse(input);
  const result = await inventoryTransaction(async (tx) => {
    await lockInsumos(tx, [id]);
    const current = await details(tx, id);
    assertInsumoCompany(current.companyId, scope);
    if (current.isDeleted) throw new AppError('El insumo fue eliminado.', 409, 'INSUMO_DELETED');
    const same = Object.entries(updates).every(([key, value]) => ['minStock', 'costPerUnit'].includes(key) ? toNum(current[key as keyof typeof current] as any) === value : current[key as keyof typeof current] === value);
    if (expectedVersion !== undefined && current.version !== expectedVersion) {
      if (same) return { insumo: current, recipes: [] };
      throw new AppError('El insumo cambió en otra operación. Revise los datos actuales antes de guardar.', 409, 'INSUMO_VERSION_CONFLICT');
    }
    const baseChanged = (updates.unit !== undefined && updates.unit !== current.unit) || (updates.costPerUnit !== undefined && updates.costPerUnit !== toNum(current.costPerUnit));
    if (baseChanged && !present(current).canEditBase) throw new AppError('Unidad y costo inicial solo se corrigen sin stock ni referencias en compras, recetas o Kardex.', 409, 'INSUMO_BASE_LOCKED');
    if (same) return { insumo: current, recipes: [] };
    await tx.insumo.update({ where: { id }, data: { ...updates, version: { increment: 1 } } });
    await auditOperation(tx, actor, current.companyId ?? 'ambas', 'actualizar_insumo', id);
    const recipes = updates.name !== undefined && updates.name !== current.name ? current.recipeIngredients.map((i) => i.recipe) : [];
    if (recipes.length) {
      await tx.recipeIngredient.updateMany({ where: { insumoId: id, recipe: { isDeleted: false } }, data: { insumoName: updates.name } });
      await tx.recipe.updateMany({ where: { id: { in: recipes.map((r) => r.id) } }, data: { version: { increment: 1 } } });
    }
    return { insumo: await details(tx, id), recipes };
  });
  changed(result.insumo, 'update');
  await notifyRecipes(result.recipes.map((r) => r.id));
  return present(result.insumo);
}
async function notifyRecipes(ids: string[]) {
  for (const id of ids) {
    const recipe = await prisma.recipe.findUniqueOrThrow({ where: { id } });
    emitRecipeChanged(recipe.companyId, { recipeId: recipe.id, companyId: recipe.companyId, action: 'update', productName: recipe.productName, category: recipe.category, updatedAt: recipe.updatedAt.toISOString() });
  }
}
export async function deleteInsumo(id: string, expectedVersion?: number, scope?: string | null, actor?: OperationActor) {
  const result = await inventoryTransaction(async (tx) => {
    await lockInsumos(tx, [id]); const current = await details(tx, id); assertInsumoCompany(current.companyId, scope);
    if (current.isDeleted) return current;
    if (expectedVersion !== undefined && current.version !== expectedVersion) throw new AppError('El insumo cambió. Revise sus datos antes de eliminar.', 409, 'INSUMO_VERSION_CONFLICT');
    if (toNum(current.currentStock) !== 0) throw new AppError(`Tiene ${current.currentStock} ${current.unit} en stock. Registre el ajuste correspondiente antes de eliminar.`, 409, 'INSUMO_HAS_STOCK');
    if (current.recipeIngredients.length) throw new AppError('Está vinculado a fichas activas: ' + current.recipeIngredients.map((i) => i.recipe.productName).join(', '), 409, 'INSUMO_IN_RECIPES');
    await tx.insumo.update({ where: { id }, data: { isDeleted: true, version: { increment: 1 } } });
    await auditOperation(tx, actor, current.companyId ?? 'ambas', 'eliminar_insumo', id);
    return details(tx, id);
  });
  changed(result, 'delete'); return present(result);
}

// ============ CORRECCIÓN DE UNIDAD ============
// La edición normal mantiene la unidad bloqueada. Esta operación corrige juntos el insumo y sus
// fichas activas; compras, ventas y Kardex anteriores conservan la unidad con que se registraron.
export const correctUnitSchema = z.object({
  id: z.uuid(), expectedVersion: z.number().int().positive(), unit: z.enum(INSUMO_UNITS),
  reason: z.string().trim().min(3).max(150), currentStock: amount, minStock: amount, costPerUnit: amount,
  /** Declara que currentStock proviene de contar; obligatorio si el insumo ya se vendió. */
  physicalCount: z.boolean(),
  ingredients: z.array(z.object({ id: z.string().min(1).max(36), quantity: amount.refine((n) => n > 0, 'La cantidad debe ser mayor que cero.') }).strict()).max(2000),
  companyId: z.string().min(1).max(36).optional(),
}).strict();

async function correctionContext(tx: Prisma.TransactionClient, id: string, scope?: string | null) {
  const insumo = await tx.insumo.findUnique({ where: { id }, include });
  if (!insumo) throw new AppError('El insumo no existe.', 404, 'NOT_FOUND');
  assertInsumoCompany(insumo.companyId, scope);
  if (insumo.companyId === null && scope) throw new AppError('El insumo es compartido: solo el administrador global puede corregir su unidad.', 403, 'INSUMO_SHARED_ADMIN');
  if (insumo.isDeleted) throw new AppError('El insumo fue eliminado.', 409, 'INSUMO_DELETED');
  const recipes = await tx.recipe.findMany({ where: { isDeleted: false, ingredients: { some: { insumoId: id } } },
    include: { ingredients: { where: { insumoId: id }, orderBy: { id: 'asc' } } }, orderBy: { productName: 'asc' } });
  const sold = await tx.kardexMovement.count({ where: { insumoId: id, type: 'SALIDA_VENTA_POS' } }) > 0;
  const templates = await tx.transformationTemplate.findMany({ where: { isDeleted: false, active: true, OR: [{ sourceId: id }, { definition: { contains: id } }] },
    select: { name: true }, orderBy: { name: 'asc' } });
  return { insumo, recipes, sold, transformations: templates.map((t) => t.name) };
}
export async function getUnitCorrection(id: string, scope?: string | null) {
  const { insumo, recipes, sold, transformations } = await correctionContext(prisma, id, scope);
  return { insumo: present(insumo), sold, transformations, recipes: recipes.map((r) => ({ id: r.id, companyId: r.companyId, productName: r.productName,
    salePrice: toNum(r.salePrice), totalCost: toNum(r.totalCost), foodCostPct: toNum(r.theoreticalFoodCostPct),
    ingredients: r.ingredients.map((i) => ({ id: i.id, unit: i.unit, quantity: toNum(i.quantity), subtotalCost: toNum(i.subtotalCost) })) })) };
}
export async function correctInsumoUnit(id: string, raw: z.input<typeof correctUnitSchema>, scope?: string | null, actor?: OperationActor) {
  const input = correctUnitSchema.parse(raw);
  const result = await inventoryTransaction(async (tx) => {
    await lockInsumos(tx, [id]);
    const { insumo, recipes, sold, transformations } = await correctionContext(tx, id, scope);
    // Reintento tras perder la respuesta: ya aplicado, no se repite.
    const prior = await tx.kardexMovement.findUnique({ where: { clientOpId: input.id } });
    if (prior) {
      if (prior.insumoId !== id || prior.type !== 'CORRECCION_UNIDAD' || prior.unit !== input.unit || toNum(prior.stockAfter) !== input.currentStock)
        throw new AppError('El identificador corresponde a otra operación.', 409, 'INSUMO_CORRECTION_ID_CONFLICT');
      return { insumo, recipes: [] };
    }
    if (insumo.version !== input.expectedVersion) throw new AppError('El insumo cambió mientras revisaba (por ejemplo, por una venta). Vuelva a abrir la corrección.', 409, 'INSUMO_VERSION_CONFLICT');
    if (insumo.unit === input.unit) throw new AppError('El insumo ya usa esa unidad.', 409, 'INSUMO_UNIT_UNCHANGED');
    if (transformations.length) throw new AppError('Desactive primero estas fichas de Transformaciones y vuelva a guardarlas después: ' + transformations.join(', '), 409, 'INSUMO_IN_TRANSFORMATIONS');
    if (sold && !input.physicalCount) throw new AppError('Este insumo ya tiene ventas: ingrese el conteo físico en la unidad correcta.', 409, 'INSUMO_COUNT_REQUIRED');
    const quantities = Object.fromEntries(input.ingredients.map((i) => [i.id, i.quantity]));
    const expected = recipes.flatMap((r) => r.ingredients.map((i) => i.id));
    // Guardar una ficha regenera los identificadores de sus líneas: esto detecta cualquier cambio.
    if (input.ingredients.length !== expected.length || expected.some((key) => !Object.hasOwn(quantities, key)))
      throw new AppError('Las fichas técnicas cambiaron mientras revisaba. Vuelva a abrir la corrección.', 409, 'INSUMO_RECIPES_CHANGED');

    for (const recipe of recipes) {
      const next = correctRecipe({ salePrice: toNum(recipe.salePrice), totalCost: toNum(recipe.totalCost),
        ingredients: recipe.ingredients.map((i) => ({ id: i.id, quantity: toNum(i.quantity), subtotalCost: toNum(i.subtotalCost) })) }, quantities, input.costPerUnit);
      if (next.totalCost > 9999999999.99) throw new AppError(`El costo de ${recipe.productName} excede el rango permitido.`, 400, 'INVALID_FOOD_COST');
      let theoreticalFoodCostPct: number;
      try { theoreticalFoodCostPct = recipeRatio(next.totalCost, toNum(recipe.salePrice)); }
      catch { throw new AppError(`${recipe.productName}: el costo quedaría en más de 999.99% del precio. Revise cantidad y costo.`, 400, 'INVALID_FOOD_COST'); }
      for (const line of next.ingredients) await tx.recipeIngredient.update({ where: { id: line.id }, data: {
        quantity: line.quantity, unit: input.unit, costPerUnit: input.costPerUnit, subtotalCost: line.subtotalCost } });
      await tx.recipe.update({ where: { id: recipe.id }, data: { totalCost: next.totalCost, theoreticalFoodCostPct, version: { increment: 1 } } });
    }

    const companyId = insumo.companyId ?? input.companyId ?? 'el-tayta';
    if (!await tx.company.findUnique({ where: { id: companyId } })) throw new AppError('Empresa no encontrada.', 404, 'NOT_FOUND');
    const now = new Date(); const oldStock = toNum(insumo.currentStock); const oldCost = toNum(insumo.costPerUnit);
    const shared = { companyId, date: 'Hoy', time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), insumoId: id, insumoName: insumo.name,
      type: 'CORRECCION_UNIDAD', referenceDoc: `Corrección de unidad ${insumo.unit} → ${input.unit}`, notes: input.reason };
    // Dos movimientos para que ninguna fila mezcle unidades. Se registran también con stock cero, como constancia.
    const movements = [
      { ...shared, id: randomUUID(), clientOpId: randomUUID(), timestamp: now, quantity: oldStock === 0 ? 0 : -oldStock, unit: insumo.unit,
        unitCost: oldCost, totalCost: round2(Math.abs(oldStock) * oldCost), stockBefore: oldStock, stockAfter: 0 },
      { ...shared, id: randomUUID(), clientOpId: input.id, timestamp: new Date(now.getTime() + 1), quantity: input.currentStock, unit: input.unit,
        unitCost: input.costPerUnit, totalCost: round2(input.currentStock * input.costPerUnit), stockBefore: 0, stockAfter: input.currentStock },
    ];
    await tx.kardexMovement.createMany({ data: movements });
    for (const { id: _id, clientOpId: _op, timestamp, date: _date, time: _time, notes: _notes, ...event } of movements)
      notifyInventoryAfterCommit(tx, () => emitKardexChanged(companyId, { ...event, updatedAt: timestamp.toISOString() }));
    await tx.insumo.update({ where: { id }, data: { unit: input.unit, currentStock: input.currentStock, minStock: input.minStock,
      costPerUnit: input.costPerUnit, version: { increment: 1 } } });
    await auditOperation(tx, actor, insumo.companyId ?? 'ambas', 'corregir_unidad_insumo', id);
    return { insumo: await details(tx, id), recipes: recipes.map((r) => r.id) };
  });
  changed(result.insumo, 'update');
  await notifyRecipes(result.recipes);
  return present(result.insumo);
}
