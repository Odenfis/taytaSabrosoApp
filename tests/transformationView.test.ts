import test from 'node:test';
import assert from 'node:assert/strict';
import { portionBalance } from '../server/src/lib/portion-math.ts';
import { balanceSegments, estimatedYield, readiness, stockUsage, yieldTone } from '../src/lib/transformationView.ts';

const out = (quantity: string, equivalentQuantity = '200', equivalentUnit = 'g') => ({ quantity, equivalentQuantity, equivalentUnit });

test('balance cuadrado: resultados y merma suman el consumo', () => {
  const balance = portionBalance('10', 'kg', [out('30'), out('15')]); // 6 kg + 3 kg, merma 1 kg
  const view = balanceSegments(10, balance, ['Filete', 'Trozos']);
  assert.equal(view.state, 'balanced');
  assert.deepEqual(view.segments.map(s => [s.label, s.value, s.pct]), [['Filete', 6, 60], ['Trozos', 3, 30], ['Merma', 1, 10]]);
});

test('merma declarada menor deja un tramo sin asignar; mayor marca exceso', () => {
  const missing = balanceSegments(10, portionBalance('10', 'kg', [out('30')], { quantity: '1', unit: 'kg' }), ['Filete']);
  assert.equal(missing.state, 'missing');
  assert.deepEqual(missing.segments.map(s => s.label), ['Filete', 'Merma', 'Sin asignar']);
  assert.equal(missing.segments.at(-1)!.value, 3);
  const excess = balanceSegments(1, portionBalance('1', 'kg', [out('10')]), ['Filete']); // 2 kg de 1 kg
  assert.equal(excess.state, 'excess');
  assert.equal(excess.segments[0].pct, 100);
  assert.equal(excess.excess, 1);
});

test('sin consumo o balance no hay barra', () => {
  assert.equal(balanceSegments(0, null, []).state, 'empty');
  assert.equal(balanceSegments(5, null, []).segments.length, 0);
});

test('uso del stock y aviso de insuficiencia', () => {
  assert.deepEqual(stockUsage('2.5', 10), { pct: 25, insufficient: false, remaining: 7.5 });
  assert.equal(stockUsage('11', 10).insufficient, true);
  assert.equal(stockUsage('11', 10).pct, 100);
  assert.equal(stockUsage('', 0).insufficient, true);
  assert.equal(stockUsage('', 10).remaining, null);
});

test('requisitos y rendimiento estimado', () => {
  const none = readiness({ template: false, quantity: '', stockOk: true, balanceOk: false, outputsFilled: false });
  assert.equal(none.filter(i => i.ok).length, 0);
  const all = readiness({ template: true, quantity: '1', stockOk: true, balanceOk: true, outputsFilled: true });
  assert.ok(all.every(i => i.ok));
  assert.equal(readiness({ template: true, quantity: '0', stockOk: true, balanceOk: true, outputsFilled: true }).find(i => i.key === 'quantity')!.ok, false);
  assert.equal(estimatedYield('10', 9), 90);
  assert.equal(estimatedYield('', 9), null);
  assert.equal(yieldTone(90), 'success');
  assert.equal(yieldTone(60), 'warning');
  assert.equal(yieldTone(10), 'danger');
});
