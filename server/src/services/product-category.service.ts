import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { auditOperation, type OperationActor } from '../lib/operation-audit.js';
import { prisma } from '../lib/prisma.js';
import { AppError, plain } from '../lib/utils.js';
import { emitProductCategoryChanged } from '../lib/realtime.js';

// Catálogo global: lo comparten ambas empresas. El código es estable y es lo que
// productos y recetas guardan; renombrar solo cambia el nombre visible.
const AUDIT_COMPANY = 'ambas';
const CODE_MAX = 20;

const categoryName = z.string().trim().min(1, 'Escriba el nombre de la categoría.').max(60, 'Use 60 caracteres como máximo.');
export const createProductCategorySchema = z.object({ name: categoryName });
export const updateProductCategorySchema = z.object({
  name: categoryName.optional(),
  active: z.boolean().optional(),
  expectedVersion: z.number().int().positive(),
});
export const reorderProductCategoriesSchema = z.object({ codes: z.array(z.string().min(1).max(CODE_MAX)).min(1).max(200) });

/** Código a partir del nombre: minúsculas, sin tildes, separado con «_». */
export function categoryCodeFrom(name: string): string {
  const base = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/ñ/g, 'n').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return (base || 'categoria').slice(0, CODE_MAX).replace(/_+$/g, '');
}

/** Primer código libre: `ceviches`, `ceviches_2`, … sin pasar de 20 caracteres. */
export function uniqueCategoryCode(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((c) => c.toLowerCase()));
  const base = categoryCodeFrom(name);
  if (!used.has(base)) return base;
  for (let n = 2; n < 10000; n++) {
    const suffix = `_${n}`;
    const candidate = `${base.slice(0, CODE_MAX - suffix.length).replace(/_+$/g, '')}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  throw new AppError('No se pudo generar un código para la categoría.', 409, 'CATEGORY_CODE_EXHAUSTED');
}

const sameName = (a: string, b: string) => a.trim().localeCompare(b.trim(), 'es', { sensitivity: 'base' }) === 0;

async function assertNameFree(tx: Prisma.TransactionClient, name: string, exceptCode?: string) {
  const rows = await tx.productCategory.findMany({ where: { active: true }, select: { code: true, name: true } });
  if (rows.some((r) => r.code !== exceptCode && sameName(r.name, name))) {
    throw new AppError(`Ya existe una categoría activa llamada «${name.trim()}».`, 409, 'CATEGORY_NAME_TAKEN');
  }
}

/** Categorías con el número de productos (no eliminados) que las usan. */
export async function listProductCategories() {
  const [categories, usage] = await Promise.all([
    prisma.productCategory.findMany({ orderBy: [{ order: 'asc' }, { name: 'asc' }] }),
    prisma.product.groupBy({ by: ['category'], where: { isDeleted: false }, _count: { _all: true } }),
  ]);
  const counts = new Map(usage.map((u) => [u.category.toLowerCase(), u._count._all]));
  return plain(categories.map((c) => ({ ...c, productCount: counts.get(c.code.toLowerCase()) ?? 0 })));
}

/** Valida que el código exista y esté activo. Se usa al crear productos o cambiarles la categoría. */
export async function assertActiveCategory(tx: Prisma.TransactionClient, code: string) {
  const category = await tx.productCategory.findUnique({ where: { code } });
  if (!category) throw new AppError('Seleccione una categoría válida.', 400, 'CATEGORY_NOT_FOUND');
  if (!category.active) throw new AppError(`La categoría «${category.name}» está desactivada. Elija otra.`, 409, 'CATEGORY_INACTIVE');
  return category;
}

function notify(action: 'create' | 'update' | 'reorder', category?: { code: string; name: string; active: boolean; updatedAt: Date }) {
  emitProductCategoryChanged({ action, code: category?.code ?? null, name: category?.name ?? null,
    active: category?.active ?? null, updatedAt: (category?.updatedAt ?? new Date()).toISOString() });
}

export async function createProductCategory(input: z.input<typeof createProductCategorySchema>, actor?: OperationActor) {
  const { name } = createProductCategorySchema.parse(input);
  const created = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT [codigo] FROM [dbo].[categorias_producto] WITH (UPDLOCK, HOLDLOCK)`;
    await assertNameFree(tx, name);
    const all = await tx.productCategory.findMany({ select: { code: true, order: true } });
    const code = uniqueCategoryCode(name, all.map((c) => c.code));
    const order = all.reduce((max, c) => Math.max(max, c.order), 0) + 1;
    const row = await tx.productCategory.create({ data: { code, name, order } });
    await auditOperation(tx, actor, AUDIT_COMPANY, 'crear_categoria_producto', code);
    return row;
  });
  notify('create', created);
  return plain({ ...created, productCount: 0 });
}

export async function updateProductCategory(code: string, input: z.input<typeof updateProductCategorySchema>, actor?: OperationActor) {
  const { expectedVersion, ...changes } = updateProductCategorySchema.parse(input);
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT [codigo] FROM [dbo].[categorias_producto] WITH (UPDLOCK, HOLDLOCK) WHERE [codigo] = ${code}`;
    const current = await tx.productCategory.findUnique({ where: { code } });
    if (!current) throw new AppError('Categoría no encontrada.', 404, 'CATEGORY_NOT_FOUND');
    const same = (changes.name === undefined || changes.name === current.name)
      && (changes.active === undefined || changes.active === current.active);
    if (expectedVersion !== current.version) {
      // Respuesta perdida: un cambio ya aplicado se reconoce sin volver a escribir.
      if (same) return current;
      throw new AppError('Otra terminal modificó esta categoría. Se recargó la lista.', 409, 'CATEGORY_VERSION_CONFLICT');
    }
    if (same) return current;
    const willBeActive = changes.active ?? current.active;
    if (willBeActive && (changes.name !== undefined || changes.active === true)) await assertNameFree(tx, changes.name ?? current.name, code);
    if (changes.active === false && current.active) {
      const inUse = await tx.product.count({ where: { category: code, isDeleted: false } });
      if (inUse > 0) {
        throw new AppError(`No se puede desactivar: ${inUse} producto${inUse === 1 ? '' : 's'} usa${inUse === 1 ? '' : 'n'} esta categoría. Cámbielos de categoría primero.`, 409, 'CATEGORY_IN_USE');
      }
    }
    const next = await tx.productCategory.update({ where: { code }, data: { ...changes, version: { increment: 1 } } });
    const action = changes.active === false ? 'desactivar_categoria_producto'
      : changes.active === true && !current.active ? 'activar_categoria_producto' : 'actualizar_categoria_producto';
    await auditOperation(tx, actor, AUDIT_COMPANY, action, code);
    return next;
  });
  notify('update', updated);
  const productCount = await prisma.product.count({ where: { category: code, isDeleted: false } });
  return plain({ ...updated, productCount });
}

/** Guarda el orden de las pestañas. Los códigos que no se envían conservan su posición relativa al final. */
export async function reorderProductCategories(input: z.input<typeof reorderProductCategoriesSchema>, actor?: OperationActor) {
  const { codes } = reorderProductCategoriesSchema.parse(input);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT [codigo] FROM [dbo].[categorias_producto] WITH (UPDLOCK, HOLDLOCK)`;
    const all = await tx.productCategory.findMany({ orderBy: [{ order: 'asc' }, { name: 'asc' }] });
    const known = new Map(all.map((c) => [c.code.toLowerCase(), c]));
    const seen = new Set<string>();
    const ordered = [];
    for (const raw of codes) {
      const row = known.get(raw.toLowerCase());
      if (!row) throw new AppError('Una de las categorías ya no existe. Se recargó la lista.', 409, 'CATEGORY_NOT_FOUND');
      if (seen.has(row.code)) continue;
      seen.add(row.code); ordered.push(row);
    }
    for (const row of all) if (!seen.has(row.code)) ordered.push(row);
    for (const [index, row] of ordered.entries()) {
      if (row.order !== index + 1) await tx.productCategory.update({ where: { code: row.code }, data: { order: index + 1, version: { increment: 1 } } });
    }
    await auditOperation(tx, actor, AUDIT_COMPANY, 'ordenar_categorias_producto', 'orden');
  });
  notify('reorder');
  return listProductCategories();
}
