import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requirePermission, requireRoles } from '../lib/auth.js';
import { canAccessCompany, hasPermission } from '../lib/permissions.js';
import { reportCompany } from '../lib/report-access.js';
import { enforceRoutePermission } from '../lib/route-permissions.js';
import { scopeCompanyQueries } from '../lib/company-query.js';
import { scopeCatalogMutations } from '../lib/catalog-company.js';
import { operationActor } from '../lib/operation-audit.js';
import { verifyOfflineAuthorship } from '../lib/offline-authorship.js';
import { AppError } from '../lib/utils.js';
import { prisma } from '../lib/prisma.js';
import * as master from '../services/master.service.js';
import { recordClientOp, statusForError, type OpEntity } from '../lib/oplog.js';
import type { Request } from 'express';
import { correctUnitSchema, createInsumoSchema, updateInsumoSchema } from '../services/insumo.service.js';
import { createProductSchema, updateProductSchema } from '../services/product.service.js';
import * as productCategories from '../services/product-category.service.js';
import { TAYTA_PHYSICAL_PREFIXES } from '../lib/taytaTableLayout.js';

const router = Router();
router.use(requireAuth, enforceRoutePermission('catalogs'), verifyOfflineAuthorship('catalogs'), scopeCompanyQueries(['/companies', '/tables', '/products', '/insumos', '/recipes', '/bank-accounts', '/payment-methods', '/printers']), scopeCatalogMutations);

// Ledger de operaciones (operaciones_cliente): APPLIED tras el servicio, FAILED_* en fallos.
function oplog(req: Request, entity: OpEntity, operation: string) {
  return {
    ok: (result?: unknown) =>
      void recordClientOp(req, { entity, operation }, { status: 'APLICADO', result }),
    fail: (err: unknown) =>
      void recordClientOp(req, { entity, operation }, { status: statusForError(err), error: err }),
  };
}

const idParam = z.object({ id: z.string().min(1) });
const companyQuery = z.object({ companyId: z.string().optional() });

// ============ COMPANIES ============
router.get('/companies', async (req, res, next) => {
  try {
    const q = companyQuery.parse(req.query);
    res.json(await master.listCompanies(q.companyId));
  } catch (err) {
    next(err);
  }
});

// ============ TABLES ============
router.post('/tables/physical', async (req, res, next) => {
  try {
    const user = req.auth!.user;
    if ((user.assignedCompanyId ?? user.companyId) && (user.assignedCompanyId ?? user.companyId) !== 'el-tayta')
      throw new AppError('No tiene acceso a El Tayta.', 403, 'FORBIDDEN');
    const body = z.object({ zone: z.enum(Object.keys(TAYTA_PHYSICAL_PREFIXES) as [keyof typeof TAYTA_PHYSICAL_PREFIXES, ...(keyof typeof TAYTA_PHYSICAL_PREFIXES)[]]), capacity: z.number().int().min(1).max(20) }).parse(req.body);
    res.status(201).json(await master.createTaytaPhysicalTable(body, operationActor(req)));
  } catch (err) { next(err); }
});
router.get('/tables', async (req, res, next) => {
  try {
    const q = companyQuery.parse(req.query);
    res.json(await master.listTables(q.companyId));
  } catch (err) {
    next(err);
  }
});

router.post('/tables', async (req, res, next) => {
  const op = oplog(req, 'mesa', 'crear_mesa');
  try {
    const body = z
      .object({
        companyId: z.string().min(1),
        number: z.string().min(1),
        capacity: z.number().int().positive(),
        zone: z.string().min(1),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const created = await master.createTable(body, operationActor(req));
    op.ok(created);
    res.status(201).json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.patch('/tables/:id', async (req, res, next) => {
  const op = oplog(req, 'mesa', 'actualizar_mesa');
  try {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        number: z.string().min(1).optional(),
        capacity: z.number().int().positive().optional(),
        zone: z.string().min(1).optional(),
        notes: z.string().nullable().optional(),
        status: z.enum(['libre', 'ocupada', 'por_cobrar']).optional(),
      })
      .parse(req.body);
    const created = await master.updateTable(id, body, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.delete('/tables/:id', async (req, res, next) => {
  const op = oplog(req, 'mesa', 'eliminar_mesa');
  try {
    const { id } = idParam.parse(req.params);
    const created = await master.deleteTable(id, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

// ============ PRODUCT CATEGORIES (catálogo global) ============
// Crear una categoría solo agrega una opción. Renombrar, ordenar o desactivar cambia
// lo que ven ambas empresas: requiere un usuario sin restricción de empresa.
function requireGlobalCatalogUser(req: Request) {
  const user = req.auth!.user;
  if (user.companyId || user.assignedCompanyId) {
    throw new AppError('Solo un usuario con acceso a ambas empresas puede modificar categorías existentes.', 403, 'FORBIDDEN');
  }
}

router.get('/product-categories', async (_req, res, next) => {
  try {
    res.json(await productCategories.listProductCategories());
  } catch (err) {
    next(err);
  }
});

router.post('/product-categories', async (req, res, next) => {
  try {
    const body = productCategories.createProductCategorySchema.parse(req.body);
    res.status(201).json(await productCategories.createProductCategory(body, operationActor(req)));
  } catch (err) {
    next(err);
  }
});

router.post('/product-categories/order', async (req, res, next) => {
  try {
    requireGlobalCatalogUser(req);
    const body = productCategories.reorderProductCategoriesSchema.parse(req.body);
    res.json(await productCategories.reorderProductCategories(body, operationActor(req)));
  } catch (err) {
    next(err);
  }
});

router.patch('/product-categories/:code', async (req, res, next) => {
  try {
    requireGlobalCatalogUser(req);
    const { code } = z.object({ code: z.string().min(1).max(20) }).parse(req.params);
    const body = productCategories.updateProductCategorySchema.parse(req.body);
    res.json(await productCategories.updateProductCategory(code, body, operationActor(req)));
  } catch (err) {
    next(err);
  }
});

// ============ PRODUCTS ============
router.get('/products', async (req, res, next) => {
  try {
    const q = z
      .object({ companyId: z.string().optional(), category: z.string().optional() })
      .parse(req.query);
    res.json(await master.listProducts(q.companyId, q.category));
  } catch (err) {
    next(err);
  }
});

router.post('/products', async (req, res, next) => {
  const op = oplog(req, 'producto', 'crear_producto');
  try {
    const body = createProductSchema.parse(req.body);
    const created = await master.createProduct(body, operationActor(req));
    op.ok(created);
    res.status(201).json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.patch('/products/:id', async (req, res, next) => {
  const op = oplog(req, 'producto', 'actualizar_producto');
  try {
    const { id } = idParam.parse(req.params);
    const body = updateProductSchema.parse(req.body);
    const created = await master.updateProduct(id, body, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.delete('/products/:id', async (req, res, next) => {
  const op = oplog(req, 'producto', 'eliminar_producto');
  try {
    const { id } = idParam.parse(req.params);
    const created = await master.deleteProduct(id, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

// ============ INSUMOS ============
router.get('/insumos', async (req, res, next) => {
  try {
    const q = z
      .object({ companyId: z.string().optional(), category: z.string().optional() })
      .parse(req.query);
    res.json(await master.listInsumos(q.companyId, q.category, req.auth?.user.assignedCompanyId ?? req.auth?.user.companyId));
  } catch (err) {
    next(err);
  }
});

router.post('/insumos', async (req, res, next) => {
  const op = oplog(req, 'insumo', 'crear_insumo');
  try {
    const body = createInsumoSchema.parse(req.body);
    const created = await master.createInsumo(body, req.auth?.user.assignedCompanyId ?? req.auth?.user.companyId, operationActor(req));
    op.ok(created);
    res.status(201).json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.patch('/insumos/:id', async (req, res, next) => {
  const op = oplog(req, 'insumo', 'actualizar_insumo');
  try {
    const { id } = idParam.parse(req.params);
    const body = updateInsumoSchema.parse(req.body);
    const created = await master.updateInsumo(id, body, req.auth?.user.assignedCompanyId ?? req.auth?.user.companyId, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.delete('/insumos/:id', async (req, res, next) => {
  const op = oplog(req, 'insumo', 'eliminar_insumo');
  try {
    const { id } = idParam.parse(req.params);
    const query = z.object({ expectedVersion: z.coerce.number().int().positive().optional() }).parse(req.query);
    const created = await master.deleteInsumo(id, query.expectedVersion, req.auth?.user.assignedCompanyId ?? req.auth?.user.companyId, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.get('/insumos/:id/unit-correction', async (req, res, next) => {
  try {
    const { id } = idParam.parse(req.params);
    res.json(await master.getUnitCorrection(id, req.auth?.user.assignedCompanyId ?? req.auth?.user.companyId));
  } catch (err) {
    next(err);
  }
});

router.post('/insumos/:id/unit-correction', async (req, res, next) => {
  const op = oplog(req, 'insumo', 'corregir_unidad_insumo');
  try {
    const { id } = idParam.parse(req.params);
    const body = correctUnitSchema.parse(req.body);
    const corrected = await master.correctInsumoUnit(id, body, req.auth?.user.assignedCompanyId ?? req.auth?.user.companyId, operationActor(req));
    op.ok(corrected);
    res.json(corrected);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

// ============ RECIPES ============
const recipeIngredientSchema = z.object({
  insumoId: z.string().nullable().optional(),
  insumoName: z.string().min(1),
  quantity: z.number().nonnegative(),
  unit: z.string().min(1),
  costPerUnit: z.number().nonnegative(),
  subtotalCost: z.number().nonnegative(),
});

router.get('/recipes', async (req, res, next) => {
  try {
    const q = companyQuery.parse(req.query);
    res.json(await master.listRecipes(q.companyId));
  } catch (err) {
    next(err);
  }
});

router.post('/recipes', async (req, res, next) => {
  const op = oplog(req, 'receta', 'crear_receta');
  try {
    const body = z
      .object({
        id: z.string().min(1).max(36).optional(),
        companyId: z.string().min(1),
        productId: z.string().nullable().optional(),
        productName: z.string().min(1),
        category: z.string().min(1),
        portions: z.number().int().positive().optional(),
        salePrice: z.number().nonnegative(),
        totalCost: z.number().nonnegative(),
        theoreticalFoodCostPct: z.number().nonnegative(),
        preparationNotes: z.string().nullable().optional(),
        ingredients: z.array(recipeIngredientSchema).default([]),
      })
      .parse(req.body);
    const created = await master.createRecipe(body, operationActor(req));
    op.ok(created);
    res.status(201).json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.patch('/recipes/:id', async (req, res, next) => {
  const op = oplog(req, 'receta', 'actualizar_receta');
  try {
    const { id } = idParam.parse(req.params);

    // Verificar existencia antes de validar el cuerpo: si la receta no existe,
    // devolvemos 404 para que el cliente pueda hacer fallback a POST (crear nueva).
    const existing = await prisma.recipe.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError('Receta no encontrada.', 404, 'NOT_FOUND');
    }

    const body = z
      .object({
        productId: z.string().nullable().optional(),
        productName: z.string().optional(),
        category: z.string().optional(),
        portions: z.number().int().positive().optional(),
        salePrice: z.number().nonnegative().optional(),
        totalCost: z.number().nonnegative().optional(),
        theoreticalFoodCostPct: z.number().nonnegative().optional(),
        preparationNotes: z.string().nullable().optional(),
        ingredients: z.array(recipeIngredientSchema).optional(),
      })
      .parse(req.body);
    const created = await master.updateRecipe(id, body, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.delete('/recipes/:id', async (req, res, next) => {
  const op = oplog(req, 'receta', 'eliminar_receta');
  try {
    const { id } = idParam.parse(req.params);
    const created = await master.deleteRecipe(id, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

// ============ BANK ACCOUNTS ============
router.use('/bank-accounts', requirePermission('banks.manage'));

async function assertBankAccountAccess(req: Request, id: string) {
  const account = await prisma.bankAccount.findUnique({ where: { id }, select: { companyId: true, isDeleted: true } });
  if (!account || account.isDeleted) throw new AppError('Cuenta bancaria no encontrada.', 404, 'BANK_ACCOUNT_NOT_FOUND');
  if (!canAccessCompany(req.auth!.user, account.companyId)) throw new AppError('No tiene acceso a esta empresa.', 403, 'FORBIDDEN');
}

router.get('/bank-accounts', async (req, res, next) => {
  try {
    const q = companyQuery.parse(req.query);
    const company = reportCompany(req.auth!.user, q.companyId ?? 'all');
    res.json(await master.listBankAccounts(company === 'all' ? undefined : company));
  } catch (err) {
    next(err);
  }
});

router.post('/bank-accounts', async (req, res, next) => {
  const op = oplog(req, 'cuenta_bancaria', 'crear_cuenta_bancaria');
  try {
    const body = z
      .object({
        companyId: z.string().min(1),
        bankName: z.string().min(1),
        accountNumber: z.string().min(1),
        cci: z.string().optional(),
        accountType: z.enum(['Corriente', 'Ahorros']),
        currency: z.enum(['PEN', 'USD']).default('PEN'),
        holderName: z.string().min(1),
        alias: z.string().min(1),
        currentBalance: z.number().optional(),
        notes: z.string().optional(),
      })
      .parse(req.body);
    if (!canAccessCompany(req.auth!.user, body.companyId)) throw new AppError('No tiene acceso a esta empresa.', 403, 'FORBIDDEN');
    const created = await master.createBankAccount(body, operationActor(req));
    op.ok(created);
    res.status(201).json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.patch('/bank-accounts/:id', async (req, res, next) => {
  const op = oplog(req, 'cuenta_bancaria', 'actualizar_cuenta_bancaria');
  try {
    const { id } = idParam.parse(req.params);
    await assertBankAccountAccess(req, id);
    const body = z
      .object({
        bankName: z.string().optional(),
        accountNumber: z.string().optional(),
        cci: z.string().nullable().optional(),
        accountType: z.enum(['Corriente', 'Ahorros']).optional(),
        currency: z.enum(['PEN', 'USD']).optional(),
        holderName: z.string().optional(),
        alias: z.string().optional(),
        currentBalance: z.number().optional(),
        isActive: z.boolean().optional(),
        notes: z.string().nullable().optional(),
      })
      .parse(req.body);
    const created = await master.updateBankAccount(id, body, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.delete('/bank-accounts/:id', async (req, res, next) => {
  const op = oplog(req, 'cuenta_bancaria', 'eliminar_cuenta_bancaria');
  try {
    const { id } = idParam.parse(req.params);
    await assertBankAccountAccess(req, id);
    const created = await master.deleteBankAccount(id, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

// ============ PAYMENT METHODS ============
router.get('/payment-methods', requirePermission('payments.read'), async (req, res, next) => {
  try {
    const q = companyQuery.parse(req.query);
    const user = req.auth!.user;
    const company = reportCompany(user, q.companyId ?? 'all');
    const methods = await master.listPaymentMethods(company === 'all' ? undefined : company);
    if (hasPermission(user.role, 'banks.manage') && !user.companyId && !user.assignedCompanyId) return res.json(methods);
    res.json(methods.map(({ bankAccount: _account, bankAccountAlias: _alias, commissionPct: _commission, ...method }) => method));
  } catch (err) {
    next(err);
  }
});

const requireGlobalBankAdmin = (req: Request, _res: import('express').Response, next: import('express').NextFunction) => {
  const user = req.auth!.user;
  if (user.companyId || user.assignedCompanyId) return next(new AppError('La configuración de medios de pago requiere acceso global.', 403, 'FORBIDDEN'));
  next();
};

router.post('/payment-methods', requirePermission('banks.manage'), requireGlobalBankAdmin, async (req, res, next) => {
  const op = oplog(req, 'metodo_pago', 'crear_metodo_pago');
  try {
    const body = z
      .object({
        companyId: z.string().nullable().optional(), // null = 'ambas'
        name: z.string().min(1),
        category: z.string().min(1),
        bankAccountId: z.string().optional(),
        commissionPct: z.number().nonnegative().optional(),
        requiresReferenceNumber: z.boolean().optional(),
        icon: z.string().optional(),
      })
      .parse(req.body);
    const created = await master.createPaymentMethod(body, operationActor(req));
    op.ok(created);
    res.status(201).json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.patch('/payment-methods/:id', requirePermission('banks.manage'), requireGlobalBankAdmin, async (req, res, next) => {
  const op = oplog(req, 'metodo_pago', 'actualizar_metodo_pago');
  try {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        companyId: z.string().nullable().optional(),
        name: z.string().optional(),
        category: z.string().optional(),
        bankAccountId: z.string().nullable().optional(),
        commissionPct: z.number().nullable().optional(),
        requiresReferenceNumber: z.boolean().optional(),
        icon: z.string().optional(),
        isActive: z.boolean().optional(),
      })
      .parse(req.body);
    const created = await master.updatePaymentMethod(id, body, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.delete('/payment-methods/:id', requirePermission('banks.manage'), requireGlobalBankAdmin, async (req, res, next) => {
  const op = oplog(req, 'metodo_pago', 'eliminar_metodo_pago');
  try {
    const { id } = idParam.parse(req.params);
    const created = await master.deletePaymentMethod(id, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

// ============ PRINTERS ============
router.get('/printers', async (req, res, next) => {
  try {
    const q = companyQuery.parse(req.query);
    res.json(await master.listPrinters(q.companyId));
  } catch (err) {
    next(err);
  }
});

router.post('/printers', async (req, res, next) => {
  const op = oplog(req, 'impresora', 'crear_impresora');
  try {
    const body = z
      .object({
        companyId: z.string().nullable().optional(),
        name: z.string().min(1),
        role: z.enum(['cocina_fria', 'cocina_caliente', 'barra', 'caja']),
        connectionType: z.enum(['LAN_TCP', 'USB', 'BLUETOOTH', 'BROWSER_PRINT']),
        ipAddress: z.string().optional(),
        port: z.number().int().optional(),
        paperWidth: z.enum(['80mm', '58mm']).optional(),
        autoCut: z.boolean().optional(),
        beepOnPrint: z.boolean().optional(),
        categories: z.array(z.string()).optional(),
      })
      .parse(req.body);
    const created = await master.createPrinter(body, operationActor(req));
    op.ok(created);
    res.status(201).json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.patch('/printers/:id', async (req, res, next) => {
  const op = oplog(req, 'impresora', 'actualizar_impresora');
  try {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        name: z.string().optional(),
        role: z.enum(['cocina_fria', 'cocina_caliente', 'barra', 'caja']).optional(),
        connectionType: z.enum(['LAN_TCP', 'USB', 'BLUETOOTH', 'BROWSER_PRINT']).optional(),
        ipAddress: z.string().nullable().optional(),
        port: z.number().int().nullable().optional(),
        paperWidth: z.enum(['80mm', '58mm']).optional(),
        autoCut: z.boolean().optional(),
        beepOnPrint: z.boolean().optional(),
        status: z.enum(['online', 'offline']).optional(),
        isEnabled: z.boolean().optional(),
        categories: z.array(z.string()).optional(),
      })
      .parse(req.body);
    const created = await master.updatePrinter(id, body, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

router.delete('/printers/:id', async (req, res, next) => {
  const op = oplog(req, 'impresora', 'eliminar_impresora');
  try {
    const { id } = idParam.parse(req.params);
    const created = await master.deletePrinter(id, operationActor(req));
    op.ok(created);
    res.json(created);
  } catch (err) {
    op.fail(err);
    next(err);
  }
});

export default router;
