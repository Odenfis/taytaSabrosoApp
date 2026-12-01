import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/lib/prisma.js';
import { editEnvelope, envelopeSummary, saveMovement } from '../src/services/envelopes.service.js';
import { createManualTransaction, switchCompanyShift } from '../src/services/shift.service.js';
import { getReportSummary } from '../src/services/analytics.service.js';

export async function checkEnvelopes() {
  assert.match(process.env.ORDER_TEST_DATABASE ?? '', /^tayta_orders_test_[a-f0-9]{32}$/);
  const companyId = randomUUID(),
    actor = { userId: 'test-user', deviceId: 'envelope-test' };
  await prisma.company.create({
    data: {
      id: companyId,
      name: 'Sobres',
      tradeName: 'Sobres',
      ruc: '20777777777',
      specialty: '',
      themeColor: '',
      accentColor: '',
      badgeText: '',
      address: '',
    },
  });
  await prisma.companyShift.create({
    data: { companyId, currentShift: 'Día', initialCash: 100, openedBy: 'Test', openedAt: 'Hoy' },
  });
  const save = (input: Parameters<typeof saveMovement>[2]) => saveMovement(companyId, actor, input);
  const open = (name: string, amount: string) =>
    save({ id: randomUUID(), name, amount, reason: 'Conteo físico' });
  const expectedOpening = (await envelopeSummary(companyId)).openedUtc;
  const move = (source: string | null, target: string | null, amount: string) => ({
    id: randomUUID(),
    source,
    target,
    amount,
    expectedOpening,
    reason: 'Reserva',
  });
  const a = await open('Luz', '0'),
    b = await open('Alquiler', '1.01');
  const attempts = await Promise.allSettled([save(move(null, a.id, '75')), save(move(null, b.id, '75'))]);
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
  const winner = attempts[0].status === 'fulfilled' ? a : b,
    other = winner === a ? b : a;
  const between = move(winner.id, other.id, '0.01');
  await Promise.all([save(between), save(between)]);
  assert.equal(await prisma.envelopeMovement.count({ where: { id: between.id } }), 1);
  await assert.rejects(save({ ...between, amount: '0.02' }));
  await assert.rejects(saveMovement('el-tayta', actor, move(null, a.id, '1')));
  await editEnvelope(companyId, winner.id, { active: false }, actor);
  await assert.rejects(save(move(winner.id, null, '1')));
  await assert.rejects(editEnvelope(companyId, winner.id, { deleted: true }, actor));
  await editEnvelope(companyId, winner.id, { active: true }, actor);
  await assert.rejects(
    saveMovement(companyId, { ...actor, deviceId: 'x'.repeat(200) }, move(winner.id, null, '2')),
  );
  assert.equal(Number((await envelopeSummary(companyId)).drawer), 25);
  const receipt = move(winner.id, null, '10');
  await save(receipt);
  await save(receipt);
  const report = await getReportSummary(companyId);
  assert.deepEqual([report.totalIngresos, report.totalEgresos, report.saldoActual], [0, 0, 35]);
  const [close, transfer] = await Promise.allSettled([
    switchCompanyShift({ companyId, targetShift: 'Noche', reportedCash: 35, initialCashForNext: 50 }),
    save(move(winner.id, null, '2')),
  ]);
  assert.equal(close.status, 'fulfilled');
  if (close.status === 'fulfilled')
    assert.equal(Number(close.value.systemCashExpected), transfer.status === 'fulfilled' ? 37 : 35);
  assert.equal(Number((await envelopeSummary(companyId)).drawer), 50);
  await assert.rejects(save(move(winner.id, null, '1')), /turno cambió/);
  const current = await envelopeSummary(companyId);
  const reserve = {...move(null,winner.id,'40.01'), expectedOpening:current.openedUtc};
  const spend = {companyId,type:'Caja Chica',description:'Gasto concurrente',amount:40.01,isIncome:false,clientOpId:randomUUID()};
  const race = await Promise.allSettled([save(reserve),createManualTransaction(spend,actor)]);
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(Number((await envelopeSummary(companyId)).drawer),9.99);
  const empty = await open('Temporal','0');
  await editEnvelope(companyId,empty.id,{name:'Reserva temporal'},actor);
  await editEnvelope(companyId,empty.id,{deleted:true},actor);
  assert.ok(!(await envelopeSummary(companyId)).envelopes.some(e=>e.id===empty.id));
  assert.equal((await prisma.envelopeMovement.findUniqueOrThrow({where:{id:empty.id}})).targetName,'Temporal');

}
