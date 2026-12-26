import { notifyInventoryAfterCommit, inventoryTransaction, lockInsumos, assertInsumoCompany } from '../lib/inventory.js';
import { round4 } from '../lib/unit-correction.js';
import { randomUUID } from 'node:crypto';
import { AppError, plain, round2, toNum } from '../lib/utils.js';
import { prisma } from '../lib/prisma.js';
import { emitKardexChanged } from '../lib/realtime.js';
import { auditOperation, type OperationActor } from '../lib/operation-audit.js';

function nowParts() {
  const now = new Date();
  return {
    time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    date: 'Hoy',
    utc: now,
  };
}

// Ajuste de inventario / merma. Réplica fiel de la demo:
// AJUSTE_MERMA = salida negativa, ENTRADA_COMPRA = entrada positiva.
export async function addKardexAdjustment(input: {
  insumoId: string;
  quantity: number;
  type: 'AJUSTE_MERMA' | 'ENTRADA_COMPRA';
  reason: string;
  /** Unidad que vio quien registró el ajuste; protege los pendientes offline. */
  unit?: string;
  companyId?: string;
  clientOpId?: string;
}, actor?: OperationActor) {
  return inventoryTransaction(async (tx) => {
    await lockInsumos(tx, [input.insumoId]);
    // Un reintento ya aplicado sigue siendo válido aunque el insumo se haya dado de baja.
    if (input.clientOpId) {
      const movement = await tx.kardexMovement.findUnique({ where: { clientOpId: input.clientOpId } });
      if (movement) {
        const expectedQuantity = input.type === 'AJUSTE_MERMA' ? -Math.abs(input.quantity) : Math.abs(input.quantity);
        if (movement.insumoId !== input.insumoId || (input.companyId && movement.companyId !== input.companyId) || movement.type !== input.type || toNum(movement.quantity) !== expectedQuantity) {
          throw new AppError('El identificador corresponde a otro ajuste.', 409, 'KARDEX_ID_CONFLICT');
        }
        return { movement, companyId: movement.companyId };
      }
    }
    const insumo = await tx.insumo.findFirst({ where: { id: input.insumoId, isDeleted: false } });
    if (!insumo) throw new AppError('El insumo fue eliminado o no existe.', 409, 'INSUMO_DELETED');
    assertInsumoCompany(insumo.companyId, input.companyId);
    if (input.unit !== undefined ? input.unit !== insumo.unit
      : actor?.offline && await tx.kardexMovement.count({ where: { insumoId: insumo.id, type: 'CORRECCION_UNIDAD' } }) > 0) {
      throw new AppError(`La unidad de ${insumo.name} se corrigió a ${insumo.unit}. Revise la cantidad y registre el ajuste de nuevo.`, 409, 'INSUMO_UNIT_MISMATCH');
    }

    // Idempotencia: reintentos con el mismo clientOpId devuelven el movimiento existente.
    if (input.clientOpId) {
      const existing = await tx.kardexMovement.findFirst({
        where: { clientOpId: input.clientOpId },
      });
      if (existing) {
        return { movement: existing, companyId: insumo.companyId || input.companyId || 'el-tayta' };
      }
    }

    const stockBefore = toNum(insumo.currentStock);
    const stockDelta =
      input.type === 'AJUSTE_MERMA' ? -Math.abs(input.quantity) : Math.abs(input.quantity);
    const stockAfter = round4(stockBefore + stockDelta);
    const unitCost = toNum(insumo.costPerUnit);
    const totalCost = round2(Math.abs(input.quantity) * unitCost);

    // Insumo 'ambas' (companyId null): se atribuye a la empresa activa o por defecto El Tayta.
    const companyId = insumo.companyId || input.companyId || 'el-tayta';

    const { time, date, utc } = nowParts();

    const movement = await tx.kardexMovement.create({
      data: {
        id: randomUUID(),
        companyId,
        timestamp: utc,
        date,
        time,
        insumoId: insumo.id,
        insumoName: insumo.name,
        type: input.type,
        referenceDoc: `Ajuste manual: ${input.reason}`,
        quantity: stockDelta,
        unit: insumo.unit,
        unitCost,
        totalCost,
        stockBefore,
        stockAfter,
        notes: input.reason,
        clientOpId: input.clientOpId ?? randomUUID(),
      },
    });

    await tx.insumo.update({
      where: { id: insumo.id },
      data: { currentStock: stockAfter, version: { increment: 1 } },
    });

    // Notifica en tiempo real el movimiento de kardex a los terminales de la empresa.
    notifyInventoryAfterCommit(tx, () => emitKardexChanged(companyId, {
      insumoId: insumo.id,
      insumoName: insumo.name,
      companyId,
      type: input.type,
      quantity: stockDelta,
      unit: insumo.unit,
      unitCost,
      totalCost,
      stockBefore,
      stockAfter,
      referenceDoc: `Ajuste manual: ${input.reason}`,
      updatedAt: movement.timestamp.toISOString(),
    }));

    await auditOperation(tx, actor, companyId, 'ajustar_kardex', movement.id);
    return { movement, companyId };
  }).then((r) => plain(r));
}

export async function listKardex(companyId?: string, insumoId?: string) {
  const movements = await prisma.kardexMovement.findMany({
    where: {
      ...(companyId ? { companyId } : {}),
      ...(insumoId ? { insumoId } : {}),
    },
    orderBy: { timestamp: 'desc' },
    take: 500,
  });
  return plain(movements);
}
