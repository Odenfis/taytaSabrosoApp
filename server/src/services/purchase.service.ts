import { lockCompanyCash, requireDrawerFunds } from '../lib/cash-lock.js';
const roundPortion=(n:number)=>Math.round((n+Number.EPSILON)*10000)/10000;
import { notifyInventoryAfterCommit, inventoryTransaction, requireActiveInsumos } from '../lib/inventory.js';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { AppError, plain, round2, toNum } from '../lib/utils.js';
import { prisma } from '../lib/prisma.js';
import { emitKardexChanged, emitPurchaseChanged, emitTransactionChanged } from '../lib/realtime.js';
import { checkedPurchaseLine, checkedPurchaseTotals } from '../lib/purchaseMath.js';
import { auditOperation, type OperationActor } from '../lib/operation-audit.js';

function nowParts() {
  const now = new Date();
  return {
    time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    date: 'Hoy',
    utc: now,
  };
}

export interface CreatePurchaseInput {
  companyId: string;
  category?: string;
  documentStatus?: string;
  provisionalNoteNumber?: string;
  invoiceNumber: string;
  supplierName: string;
  supplierRuc: string;
  shift?: string;
  subtotal?: number;
  igv?: number;
  total: number;
  paymentStatus?: string;
  paidFromCash?: boolean;
  bankAccountId?: string;
  bankAccountAlias?: string;
  notes?: string;
  items: { id?: string; insumoId?: string | null; insumoName: string; quantity: number; unit: string; unitCost: number; discount?: number; totalCost: number }[];
  clientOpId?: string;
}

// Registra compra + movimientos Kardex ENTRADA_COMPRA + costo promedio ponderado + libro de caja.
export async function createPurchase(input: CreatePurchaseInput, actor?: OperationActor) {
  if (!Number.isFinite(input.total) || input.total < 0 ||
      (input.subtotal !== undefined && !Number.isFinite(input.subtotal)) ||
      (input.igv !== undefined && !Number.isFinite(input.igv))) {
    throw new AppError('Importe de compra inválido.', 400, 'PURCHASE_TOTAL_INVALID');
  }
  if (input.items.length === 0 && (input.documentStatus !== 'provisional' || input.total <= 0)) {
    throw new AppError('Solo un vale provisional con monto positivo puede guardarse sin insumos.', 400, 'PURCHASE_ITEMS_REQUIRED');
  }
  const totals = input.items.length ? checkedPurchaseTotals(input.items, input.subtotal, input.igv, input.total) : null;
  return inventoryTransaction(async (tx) => {
    await lockCompanyCash(tx, input.companyId);
    const { items, ...data } = input;
    const { time, date, utc } = nowParts();

    // Idempotencia: reintentos con el mismo clientOpId devuelven la compra existente.
    if (data.clientOpId) {
      const existing = await tx.purchase.findFirst({
        where: { clientOpId: data.clientOpId, isDeleted: false },
        include: { items: true },
      });
      if (existing) {
        if (existing.companyId !== data.companyId) throw new AppError('El identificador pertenece a otra empresa.', 409, 'PURCHASE_ID_CONFLICT');
        return existing;
      }
    }

    const selected = await requireActiveInsumos(tx, items.map((i) => i.insumoId), data.companyId);
    for (const item of items) {
      const insumo = selected.find((i) => i.id === item.insumoId);
      if (insumo && insumo.unit !== item.unit) throw new AppError('La unidad de compra no coincide con el insumo.', 409, 'INSUMO_UNIT_MISMATCH');
    }

    const purchase = await tx.purchase.create({
      data: {
        id: randomUUID(),
        companyId: data.companyId,
        category: data.category ?? 'insumos',
        documentStatus: data.documentStatus ?? 'provisional',
        provisionalNoteNumber: data.provisionalNoteNumber,
        invoiceNumber: data.invoiceNumber,
        supplierName: data.supplierName,
        supplierRuc: data.supplierRuc,
        date,
        time,
        shift: data.shift ?? 'Día',
        subtotal: totals?.subtotal ?? data.subtotal ?? round2(data.total / 1.18),
        igv: totals?.igv ?? data.igv ?? round2(data.total - data.total / 1.18),
        total: data.total,
        paymentStatus: data.paymentStatus ?? 'Pagado (Caja)',
        paidFromCash: data.paidFromCash ?? false,
        bankAccountId: data.bankAccountId,
        bankAccountAlias: data.bankAccountAlias,
        notes: data.notes,
        clientOpId: data.clientOpId ?? randomUUID(),
        items: {
          create: items.map((it) => ({
            id: randomUUID(),
            insumoId: it.insumoId ?? null,
            insumoName: it.insumoName,
            quantity: it.quantity,
            unit: it.unit,
            unitCost: it.unitCost,
            discount: it.discount ?? 0,
            totalCost: it.totalCost,
          })),
        },
      },
      include: { items: true },
    });

    // 1. Kardex ENTRADA_COMPRA + stock + costo promedio ponderado
    for (const item of purchase.items) {
      const effectiveUnitCost = Math.round(toNum(item.totalCost) / toNum(item.quantity) * 10000) / 10000;
      const existingInsumo = item.insumoId
        ? await tx.insumo.findUnique({ where: { id: item.insumoId } })
        : null;

      const stockBefore = existingInsumo ? toNum(existingInsumo.currentStock) : 0;
      const qty = toNum(item.quantity);
      const stockAfter = (item.unit==='Porción'?roundPortion:round2)(stockBefore + qty);

      await tx.kardexMovement.create({
        data: {
          id: randomUUID(),
          companyId: purchase.companyId,
          timestamp: utc,
          date,
          time,
          insumoId: item.insumoId,
          insumoName: item.insumoName,
          type: 'ENTRADA_COMPRA',
          referenceDoc: `Compra Factura #${purchase.invoiceNumber || purchase.provisionalNoteNumber} (${purchase.supplierName})`,
          quantity: item.quantity,
          unit: item.unit,
        unitCost: effectiveUnitCost,
          totalCost: item.totalCost,
          stockBefore,
          stockAfter,
          notes: purchase.notes ?? undefined,
          clientOpId: randomUUID(),
          purchaseId: purchase.id,
        },
      });

      // Notifica en tiempo real la entrada de compra al kardex de la empresa.
      notifyInventoryAfterCommit(tx, () => emitKardexChanged(purchase.companyId, {
        insumoId: item.insumoId ?? null,
        insumoName: item.insumoName,
        companyId: purchase.companyId,
        type: 'ENTRADA_COMPRA',
        quantity: toNum(item.quantity),
        unit: item.unit,
          unitCost: effectiveUnitCost,
        totalCost: toNum(item.totalCost),
        stockBefore: toNum(stockBefore),
        stockAfter: toNum(stockAfter),
        referenceDoc: `Compra Factura #${purchase.invoiceNumber || purchase.provisionalNoteNumber} (${purchase.supplierName})`,
        updatedAt: utc.toISOString(),
      }));

      if (existingInsumo) {
        // Costo promedio ponderado (mismo algoritmo que la demo)
        const oldStock = toNum(existingInsumo.currentStock);
        const oldCost = toNum(existingInsumo.costPerUnit);
        const totalOldCost = oldStock * oldCost;
        const totalNewCost = toNum(item.totalCost);
        const newTotalStock = oldStock + toNum(item.quantity);
        const weightedCost =
          oldStock > 0 && newTotalStock > 0
            ? (existingInsumo.unit==='Porción'?roundPortion:round2)((totalOldCost + totalNewCost) / newTotalStock)
            : effectiveUnitCost;

        await tx.insumo.update({
          where: { id: existingInsumo.id },
          data: {
            version: { increment: 1 },
            currentStock: stockAfter,
            costPerUnit: weightedCost,
            lastPurchaseDate: `${date} ${time}`,
            lastPurchaseUtc: utc,
          },
        });
      }
    }

    // 2. Libro de caja (Pago Proveedor)
    const companyShift = await tx.companyShift.findUnique({ where: { companyId: purchase.companyId } });
    const currentShift = companyShift?.currentShift ?? 'Día';

    if (purchase.paidFromCash && !actor?.offline) await requireDrawerFunds(tx,purchase.companyId,purchase.total);
    if (purchase.paidFromCash) {
      const paymentTx = await tx.transaction.create({
        data: {
          id: randomUUID(),
          companyId: purchase.companyId,
          time,
          date,
          timestamp: utc,
          type: 'Pago Proveedor',
          description: `Compra Factura #${purchase.invoiceNumber} - ${purchase.supplierName}`,
          amount: toNum(purchase.total),
          isIncome: false,
          shift: currentShift,
          clientOpId: randomUUID(),
          purchaseId: purchase.id,
        },
      });
      // Aviso realtime Libro de Caja: egreso de gaveta por pago a proveedor.
      notifyInventoryAfterCommit(tx, () => emitTransactionChanged(purchase.companyId, {
        transactionId: paymentTx.id,
        companyId: purchase.companyId,
        type: 'Pago Proveedor',
        amount: toNum(purchase.total),
        isIncome: false,
        paymentMethod: 'Efectivo',
        bankAccountId: null,
        bankAccountAlias: null,
        shift: currentShift,
        tableNumber: null,
        updatedAt: utc.toISOString(),
      }));
    } else if (purchase.bankAccountId) {
      const bankAcc = await tx.bankAccount.findUnique({ where: { id: purchase.bankAccountId } });
      if (!bankAcc || bankAcc.companyId !== purchase.companyId || !bankAcc.isActive || bankAcc.isDeleted || bankAcc.currency !== 'PEN') throw new AppError('La cuenta bancaria no está disponible para esta empresa.', 400, 'INVALID_ACCOUNT');
      if (bankAcc) {
        await tx.bankAccount.update({
          where: { id: bankAcc.id },
          data: { currentBalance: { decrement: toNum(purchase.total) } },
        });
      }
      const paymentTx = await tx.transaction.create({
        data: {
          id: randomUUID(),
          companyId: purchase.companyId,
          time,
          date,
          timestamp: utc,
          type: 'Pago Proveedor',
          description: `Compra Factura #${purchase.invoiceNumber} - ${purchase.supplierName} (${purchase.bankAccountAlias || bankAcc?.alias || 'Banco'})`,
          amount: toNum(purchase.total),
          isIncome: false,
          bankAccountId: purchase.bankAccountId,
          bankAccountAlias: purchase.bankAccountAlias || bankAcc?.alias,
          shift: currentShift,
          clientOpId: randomUUID(),
          purchaseId: purchase.id,
        },
      });
      // Aviso realtime Libro de Caja: egreso bancario por pago a proveedor.
      notifyInventoryAfterCommit(tx, () => emitTransactionChanged(purchase.companyId, {
        transactionId: paymentTx.id,
        companyId: purchase.companyId,
        type: 'Pago Proveedor',
        amount: toNum(purchase.total),
        isIncome: false,
        paymentMethod: purchase.bankAccountAlias || bankAcc?.alias || 'Transferencia',
        bankAccountId: purchase.bankAccountId ?? null,
        bankAccountAlias: purchase.bankAccountAlias || bankAcc?.alias || null,
        shift: currentShift,
        tableNumber: null,
        updatedAt: utc.toISOString(),
      }));
    }

    const enriched = await tx.purchase.findUnique({
      where: { id: purchase.id },
      include: { items: true },
    });

    // Notifica en tiempo real la compra creada (entrada de Kardex) a los terminales de la empresa.
    notifyInventoryAfterCommit(tx, () => emitPurchaseChanged(purchase.companyId, {
      purchaseId: purchase.id,
      companyId: purchase.companyId,
      documentStatus: purchase.documentStatus,
      invoiceNumber: purchase.invoiceNumber,
      provisionalNoteNumber: purchase.provisionalNoteNumber ?? null,
      supplierName: purchase.supplierName,
      supplierRuc: purchase.supplierRuc,
      total: toNum(purchase.total),
      category: purchase.category,
      updatedAt: utc.toISOString(),
    }));

    await auditOperation(tx, actor, purchase.companyId, 'crear_compra', purchase.id);
    return enriched;
  }).then((p) => plain(p));
}

// Pasar un vale provisional a documento formal (regularizar).
export async function regularizePurchase(
  purchaseId: string,
  input: { invoiceNumber: string; supplierRuc: string; notes?: string; operator?: string; clientOpId?: string; items?: CreatePurchaseInput['items'] },
  actor?: OperationActor
) {
  return inventoryTransaction(async (tx) => {
    await tx.$queryRaw`SELECT [id] FROM [dbo].[compras] WITH (UPDLOCK, HOLDLOCK) WHERE [id] = ${purchaseId}`;
    const purchase = await tx.purchase.findFirst({ where: { id: purchaseId, isDeleted: false }, include: { items: true } });
    if (!purchase) throw new AppError('Compra no encontrada.', 404, 'NOT_FOUND');
    if (purchase.documentStatus === 'regularizado') {
      if (purchase.invoiceNumber === input.invoiceNumber.trim() && purchase.items.length > 0) return purchase;
      throw new AppError('La compra ya fue regularizada.', 409, 'ALREADY_REGULARIZED');
    }
    const addingItems = purchase.items.length === 0;
    if (addingItems) {
      if (!input.items?.length) throw new AppError('Ingrese los insumos de la boleta o factura.', 400, 'PURCHASE_ITEMS_REQUIRED');
      const selected = await requireActiveInsumos(tx, input.items.map((item) => item.insumoId), purchase.companyId);
      for (const item of input.items) {
        const insumo = selected.find((row) => row.id === item.insumoId);
        if (!insumo || insumo.unit !== item.unit) throw new AppError('La unidad de compra no coincide con el insumo.', 409, 'INSUMO_UNIT_MISMATCH');
      }
    }
    if (input.items) {
      if (!addingItems && (input.items.length !== purchase.items.length ||
          new Set(input.items.map((item) => item.id)).size !== purchase.items.length ||
          input.items.some((item) => !purchase.items.some((old) => old.id === item.id && old.insumoId === item.insumoId &&
            toNum(old.quantity) === item.quantity && old.unit === item.unit)))) {
        throw new AppError('Los insumos y cantidades del vale deben conservarse.', 400, 'PURCHASE_ITEMS_CHANGED');
      }
      checkedPurchaseTotals(input.items, undefined, undefined, toNum(purchase.total));
    }

    const { time, date, utc } = nowParts();
    const notes = input.notes
      ? `${purchase.notes || ''} [Regularizado: ${input.notes.trim()}]`.trim()
      : purchase.notes;

    const formalInvoice = input.invoiceNumber.trim();
    const trace = purchase.provisionalNoteNumber
      ? ` [antes ${purchase.provisionalNoteNumber}]`
      : '';

    const updated = await tx.purchase.update({
      where: { id: purchase.id },
      data: {
        documentStatus: 'regularizado',
        invoiceNumber: formalInvoice,
        supplierRuc: input.supplierRuc.trim(),
        regularizedAt: `${date} ${time}`,
        regularizedBy: input.operator ?? 'Sistema',
        notes: notes || null,
      },
    });

    if (addingItems) {
      for (const item of input.items!) {
        const insumo = await tx.insumo.findUniqueOrThrow({ where: { id: item.insumoId! } });
        const stockBefore = toNum(insumo.currentStock);
        const stockAfter = (item.unit==='Porción'?roundPortion:round2)(stockBefore + item.quantity);
        await tx.purchaseItem.create({ data: {
          id: randomUUID(), purchaseId: purchase.id, insumoId: item.insumoId,
          insumoName: item.insumoName, quantity: item.quantity, unit: item.unit,
          unitCost: item.unitCost, discount: item.discount ?? 0, totalCost: item.totalCost,
        } });
        await tx.kardexMovement.create({ data: {
          id: randomUUID(), companyId: purchase.companyId, timestamp: utc, date, time,
          insumoId: item.insumoId, insumoName: item.insumoName, type: 'ENTRADA_COMPRA',
          referenceDoc: `Compra Factura #${formalInvoice} (${purchase.supplierName})${trace}`,
          quantity: item.quantity, unit: item.unit, unitCost: checkedPurchaseLine(item).netUnitCost,
          totalCost: item.totalCost, stockBefore, stockAfter,
          notes: notes ?? undefined, clientOpId: randomUUID(), purchaseId: purchase.id,
        } });
        const newStock = stockBefore + item.quantity;
        const weightedCost = stockBefore > 0 && newStock > 0
          ? (insumo.unit==='Porción'?roundPortion:round2)((stockBefore * toNum(insumo.costPerUnit) + item.totalCost) / newStock)
          : checkedPurchaseLine(item).netUnitCost;
        await tx.insumo.update({ where: { id: insumo.id }, data: {
          version: { increment: 1 }, currentStock: stockAfter, costPerUnit: weightedCost,
          lastPurchaseDate: `${date} ${time}`, lastPurchaseUtc: utc,
        } });
        notifyInventoryAfterCommit(tx, () => emitKardexChanged(purchase.companyId, {
          insumoId: item.insumoId ?? null, insumoName: item.insumoName, companyId: purchase.companyId,
          type: 'ENTRADA_COMPRA', quantity: item.quantity, unit: item.unit,
          unitCost: checkedPurchaseLine(item).netUnitCost, totalCost: item.totalCost, stockBefore, stockAfter,
          referenceDoc: `Compra Factura #${formalInvoice} (${purchase.supplierName})${trace}`,
          updatedAt: utc.toISOString(),
        }));
      }
    } else if (input.items) {
      const movements = await tx.kardexMovement.findMany({ where: { purchaseId: purchase.id, type: 'ENTRADA_COMPRA' } });
      const used = new Set<string>();
      for (const item of input.items) {
        const old = purchase.items.find((row) => row.id === item.id)!;
        const movement = movements.find((row) => !used.has(row.id) && row.insumoId === old.insumoId &&
          toNum(row.quantity) === toNum(old.quantity) && toNum(row.totalCost) === toNum(old.totalCost));
        if (!movement) throw new AppError('No se encontró el movimiento de Kardex del insumo.', 409, 'PURCHASE_KARDEX_MISSING');
        used.add(movement.id);
        const delta = round2(item.totalCost - toNum(old.totalCost));
        await tx.purchaseItem.update({ where: { id: old.id }, data: {
          unitCost: item.unitCost, discount: item.discount ?? 0, totalCost: item.totalCost,
        } });
        await tx.kardexMovement.update({ where: { id: movement.id }, data: {
          unitCost: checkedPurchaseLine(item).netUnitCost, totalCost: item.totalCost,
        } });
        if (delta !== 0 && old.insumoId) {
          const insumo = await tx.insumo.findUniqueOrThrow({ where: { id: old.insumoId } });
          const stock = toNum(insumo.currentStock);
          await tx.insumo.update({ where: { id: old.insumoId }, data: {
            version: { increment: 1 },
            costPerUnit: stock > 0 ? (insumo.unit==='Porción'?roundPortion:round2)(toNum(insumo.costPerUnit) + delta / stock) : (insumo.unit==='Porción'?roundPortion:round2)(checkedPurchaseLine(item).netUnitCost),
          } });
        }
      }
    }

    // Propaga el folio formal hacia Kardex y libro de caja (con huella del vale provisional).
    await tx.kardexMovement.updateMany({
      where: { purchaseId: purchase.id },
      data: {
        referenceDoc: `Compra Factura #${formalInvoice} (${purchase.supplierName})${trace}`,
      },
    });
    await tx.transaction.updateMany({
      where: { purchaseId: purchase.id, type: 'Pago Proveedor' },
      data: {
        description: `Compra Factura #${formalInvoice} - ${purchase.supplierName}${trace}`,
      },
    });

    // Notifica en tiempo real la compra regularizada (factura formal) a los terminales de la empresa.
    notifyInventoryAfterCommit(tx, () => emitPurchaseChanged(updated.companyId, {
      purchaseId: updated.id,
      companyId: updated.companyId,
      documentStatus: updated.documentStatus,
      invoiceNumber: updated.invoiceNumber,
      provisionalNoteNumber: updated.provisionalNoteNumber ?? null,
      supplierName: updated.supplierName,
      supplierRuc: updated.supplierRuc,
      total: toNum(updated.total),
      category: updated.category,
      updatedAt: utc.toISOString(),
    }));

    // Aviso realtime Libro de Caja: la regularización re-etiqueta las transacciones
    // del vale provisional con la factura formal (importes no cambian, sí el detalle).
    notifyInventoryAfterCommit(tx, () => emitTransactionChanged(updated.companyId, {
      companyId: updated.companyId,
      type: 'Pago Proveedor',
      amount: toNum(updated.total),
      isIncome: false,
      paymentMethod: updated.bankAccountAlias ?? 'Efectivo',
      bankAccountId: updated.bankAccountId ?? null,
      bankAccountAlias: updated.bankAccountAlias ?? null,
      shift: 'Día',
      tableNumber: null,
      updatedAt: utc.toISOString(),
    }));

    await auditOperation(tx, actor, updated.companyId, 'regularizar_compra', updated.id);
    return tx.purchase.findUniqueOrThrow({ where: { id: updated.id }, include: { items: true } });
  }).then((p) => plain(p));
}

export async function listPurchases(companyId?: string) {
  const purchases = await prisma.purchase.findMany({
    where: {
      isDeleted: false,
      ...(companyId ? { companyId } : {}),
    },
    include: { items: true },
    orderBy: { purchasedUtc: 'desc' },
  });
  return plain(purchases);
}

export type PurchaseRecord = Prisma.PurchaseGetPayload<{ include: { items: true } }>;
