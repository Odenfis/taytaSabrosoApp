import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/lib/prisma.js';
import { createManualTransaction } from '../src/services/shift.service.js';
import { getReportSummary } from '../src/services/analytics.service.js';

export async function checkAdvances() {
  assert.match(process.env.ORDER_TEST_DATABASE ?? '', /^tayta_orders_test_[a-f0-9]{32}$/);
  const companyId = randomUUID();
  const actor = { userId: 'advance-test', deviceId: 'terminal-test' };
  await prisma.company.create({ data: { id: companyId, name: 'Adelantos', tradeName: 'Adelantos', ruc: '20555555555', specialty: '', themeColor: '', accentColor: '', badgeText: '', address: '' } });
  await prisma.companyShift.create({ data: { companyId, currentShift: 'Día', initialCash: 100, openedBy: 'Test', openedAt: 'Hoy' } });
  const bank = await prisma.bankAccount.create({ data: { id: randomUUID(), companyId, bankName: 'BCP', accountNumber: 'test', accountType: 'Ahorros', currency: 'PEN', holderName: 'Prueba', alias: 'Yape', currentBalance: 100 } });
  const input = { companyId, type: 'Adelanto a trabajador', description: 'Adelanto', amount: 10.25, isIncome: false, employeeDni: '01234567', employeeName: 'Nombre Prueba', employeeNameSource: 'manual' as const, clientOpId: randomUUID() };
  const first = await createManualTransaction(input, actor);
  assert.equal((await createManualTransaction(input, actor)).id, first.id);
  await createManualTransaction({ ...input, amount: 5.50, bankAccountId: bank.id, clientOpId: randomUUID(), employeeNameSource: 'consulta' }, actor);
  await assert.rejects(createManualTransaction({ ...input, employeeDni: '123', clientOpId: randomUUID() }, actor));
  await assert.rejects(createManualTransaction({ ...input, isIncome: true, clientOpId: randomUUID() }, actor));
  await assert.rejects(createManualTransaction({ ...input, clientOpId: randomUUID() }, { ...actor, userId: 'x'.repeat(100) }));
  const rows = await prisma.transaction.findMany({ where: { companyId, employeeDni: '01234567' } });
  assert.equal(rows.length, 2);
  assert.equal(rows.reduce((sum, row) => sum + Number(row.amount), 0), 15.75);
  assert.equal(Number((await prisma.bankAccount.findUniqueOrThrow({ where: { id: bank.id } })).currentBalance), 94.5);
  const summary = await getReportSummary(companyId);
  assert.equal(summary.saldoActual, 89.75);
  assert.equal(summary.totalEgresos, 15.75);
  assert.equal(await prisma.operationAudit.count({ where: { entityId: first.id, action: 'crear_movimiento_caja' } }), 1);
}
