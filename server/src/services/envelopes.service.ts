import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { lockCompanyCash, confirmedDrawer } from '../lib/cash-lock.js';
import { auditOperation, type OperationActor } from '../lib/operation-audit.js';
import { AppError, plain } from '../lib/utils.js';
import { emitTransactionChanged } from '../lib/realtime.js';

const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Use soles con hasta dos decimales.');
const reason = z.string().trim().min(1).max(300);
const name = z.string().trim().min(1).max(100);
export const opening = z.object({ id: z.uuid(), name, amount: money, reason }).strict();
export const transfer = z
  .object({
    id: z.uuid(),
    source: z.uuid().nullable(),
    target: z.uuid().nullable(),
    expectedOpening: z.iso.datetime().nullable(),
    amount: money,
    reason,
  })
  .strict();
export const edit = z.union([
  z.object({ name }).strict(),
  z.object({ active: z.boolean() }).strict(),
  z.object({ deleted: z.literal(true) }).strict(),
]);

function conflict(message: string): never {
  throw new AppError(message, 409, 'ENVELOPE_CONFLICT');
}

async function envelope(tx: Prisma.TransactionClient, companyId: string, id: string) {
  const item = await tx.cashEnvelope.findFirst({ where: { companyId, id, deleted: false } });
  if (!item) throw new AppError('Sobre no encontrado.', 404, 'ENVELOPE_NOT_FOUND');
  return item;
}

export function envelopeSummary(companyId: string) {
  return prisma.$transaction(async (tx) => {
    await lockCompanyCash(tx, companyId);
    const drawer = await confirmedDrawer(tx, companyId);
    const envelopes = await tx.cashEnvelope.findMany({
      where: { companyId, deleted: false },
      orderBy: { name: 'asc' },
    });
    return plain({ drawer: drawer.balance, openedUtc: drawer.openedUtc, envelopes });
  });
}

export function saveMovement(
  companyId: string,
  actor: OperationActor,
  input: z.infer<typeof opening> | z.infer<typeof transfer>,
) {
  return prisma
    .$transaction(async (tx) => {
      await lockCompanyCash(tx, companyId);
      const isOpening = 'name' in input;
      const amount = new Prisma.Decimal(input.amount);
      const sourceId = isOpening ? null : input.source;
      const targetId = isOpening ? input.id : input.target;
      const kind = isOpening
        ? 'Apertura'
        : sourceId && targetId
          ? 'Entre sobres'
          : sourceId
            ? 'Sobre a caja'
            : 'Caja a sobre';
      const prior = await tx.envelopeMovement.findUnique({ where: { id: input.id } });
      if (prior) {
        if (
          prior.companyId !== companyId ||
          prior.authorId !== actor.userId ||
          prior.kind !== kind ||
          prior.sourceId !== sourceId ||
          prior.targetId !== targetId ||
          !prior.amount.equals(amount) ||
          prior.reason !== input.reason ||
          (isOpening && prior.targetName !== input.name)
        )
          conflict('Identificador utilizado en otro movimiento.');
        return { movement: prior, notice: null };
      }
      const author = await tx.user.findUniqueOrThrow({
        where: { id: actor.userId },
        select: { name: true },
      });
      if (!isOpening && (sourceId === targetId || !amount.isPositive() || amount.isZero()))
        conflict('Seleccione destinos distintos y un importe mayor que cero.');
      const source = sourceId ? await envelope(tx, companyId, sourceId) : null;
      const target = isOpening
        ? await tx.cashEnvelope.create({ data: { id: input.id, companyId, name: input.name } })
        : targetId
          ? await envelope(tx, companyId, targetId)
          : null;
      if (source?.active === false || target?.active === false)
        conflict('Reactive el sobre antes de mover su saldo.');
      const drawer = !isOpening && (!source || !target) ? await confirmedDrawer(tx, companyId) : null;
      if (drawer && !isOpening && drawer.openedUtc !== input.expectedOpening)
        conflict('El turno cambió. Revise el saldo actualizado antes de transferir.');
      if (drawer && !drawer.openedUtc) conflict('Primero debe registrar la apertura del turno de caja.');
      const available = source?.balance ?? drawer?.balance;
      if (available && available.lt(amount)) conflict('El saldo confirmado del origen es insuficiente.');
      const sourceBalance = available?.minus(amount);
      const targetBalance = (target?.balance ?? drawer!.balance).plus(amount);
      if (source)
        await tx.cashEnvelope.update({ where: { id: source.id }, data: { balance: sourceBalance } });
      if (target)
        await tx.cashEnvelope.update({ where: { id: target.id }, data: { balance: targetBalance } });
      const now = new Date();
      const movement = await tx.envelopeMovement.create({
        data: {
          id: input.id,
          companyId,
          authorId: actor.userId,
          authorName: author.name,
          kind,
          sourceId,
          targetId,
          sourceName: source?.name ?? (isOpening ? 'Efectivo separado' : 'Caja general'),
          targetName: target?.name ?? 'Caja general',
          amount,
          sourceBalance,
          targetBalance,
          reason: input.reason,
          createdAt: now,
        },
      });
      const notice = drawer
        ? {
            transactionId: input.id,
            companyId,
            type: 'Transferencia interna',
            amount: amount.toNumber(),
            isIncome: !!source,
            paymentMethod: 'Efectivo',
            bankAccountId: null,
            bankAccountAlias: null,
            shift: drawer.shift,
            tableNumber: null,
            updatedAt: now.toISOString(),
          }
        : null;
      if (notice)
        await tx.transaction.create({
          data: {
            id: input.id,
            clientOpId: input.id,
            companyId,
            time: now.toLocaleTimeString('es-PE', { timeZone: 'America/Lima' }),
            date: 'Hoy',
            timestamp: now,
            type: notice.type,
            description: kind,
            amount,
            isIncome: notice.isIncome,
            shift: notice.shift,
            paymentMethod: 'Efectivo',
          },
        });
      await auditOperation(
        tx,
        actor,
        companyId,
        isOpening ? 'abrir_sobre' : 'transferir_efectivo',
        input.id,
      );
      return { movement, notice };
    })
    .then(({ movement, notice }) => {
      if (notice) emitTransactionChanged(companyId, notice);
      return plain(movement);
    });
}

export function editEnvelope(
  companyId: string,
  id: string,
  input: z.infer<typeof edit>,
  actor: OperationActor,
) {
  return prisma.$transaction(async (tx) => {
    await lockCompanyCash(tx, companyId);
    const current = await envelope(tx, companyId, id);
    if ('deleted' in input && !current.balance.isZero())
      conflict('Devuelva el saldo antes de eliminar el sobre.');
    await tx.cashEnvelope.update({ where: { id }, data: input });
    await auditOperation(tx, actor, companyId, 'actualizar_sobre', id);
  });
}
