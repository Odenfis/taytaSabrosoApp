import { Prisma } from '@prisma/client';
import { AppError } from './utils.js';

export async function lockCompanyCash(tx: Prisma.TransactionClient, companyId: string) {
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM dbo.empresas WITH (UPDLOCK,HOLDLOCK) WHERE id = ${companyId}`;
  if (!rows.length) throw new AppError('Empresa no encontrada.', 404, 'COMPANY_NOT_FOUND');
}

export async function confirmedDrawer(tx: Prisma.TransactionClient, companyId: string) {
  const state = await tx.companyShift.findUnique({ where: { companyId } });
  const shift = state?.currentShift ?? 'Día';
  const totals = await tx.transaction.groupBy({
    by: ['isIncome'],
    where: {
      companyId,
      bankAccountId: null,
      isDeleted: false,
      OR: [{ shift }, { shift: null }],
      ...(state && { timestamp: { gte: state.openedUtc } }),
    },
    _sum: { amount: true },
  });
  const balance = totals.reduce(
    (sum, t) => {
      const amount = t._sum.amount ?? 0;
      return t.isIncome ? sum.plus(amount) : sum.minus(amount);
    },
    new Prisma.Decimal(state?.initialCash ?? 350),
  );
  return { shift, balance, openedUtc: state?.openedUtc.toISOString() ?? null };
}

// The caller holds the company lock from before the first financial write.
export async function requireDrawerFunds(
  tx: Prisma.TransactionClient,
  companyId: string,
  amount: Prisma.Decimal.Value,
) {
  if ((await confirmedDrawer(tx, companyId)).balance.lt(amount)) {
    throw new AppError('El efectivo confirmado en caja es insuficiente.', 409, 'INSUFFICIENT_CASH');
  }
}
