import test from 'node:test';
import assert from 'node:assert/strict';
import { envelopeShare, movementStyle, transferPreview } from '../src/lib/envelopeView.ts';

const summary = {
  drawer: 2177.34,
  openedUtc: '2026-12-02T13:00:00Z',
  envelopes: [
    { id: 'a', name: 'Ahorro de Personal', balance: 100, active: true },
    { id: 'b', name: 'Reserva', balance: 0.3, active: true },
  ],
};

test('caja a sobre: saldos resultantes en céntimos exactos', () => {
  const p = transferPreview(summary, '', 'a', '0.10');
  assert.deepEqual(p.warnings, []);
  assert.equal(p.source.name, 'Caja general');
  assert.equal(p.source.after, 2177.24);
  assert.equal(p.target.after, 100.1);
});

test('sobre a sobre sin flotantes: 0.30 - 0.10', () => {
  const p = transferPreview(summary, 'b', 'a', '0.1');
  assert.equal(p.source.after, 0.2);
  assert.equal(p.target.after, 100.1);
});

test('avisos: mismo origen/destino, importe mayor al saldo y falta de turno', () => {
  assert.deepEqual(transferPreview(summary, 'a', 'a', '5').warnings, ['same']);
  assert.deepEqual(transferPreview(summary, 'b', '', '0.31').warnings, ['insufficient']);
  const closed = { ...summary, openedUtc: null };
  const p = transferPreview(closed, '', 'a', '5');
  assert.deepEqual(p.warnings, ['noShift']);
  assert.equal(p.source.before, null);
  assert.equal(p.source.after, null);
  assert.deepEqual(transferPreview(closed, 'a', 'b', '5').warnings, []);
});

test('importe vacío o inválido no calcula saldos resultantes', () => {
  for (const raw of ['', '0', '-1', 'abc']) {
    const p = transferPreview(summary, '', 'a', raw);
    assert.equal(p.amount, null, raw);
    assert.equal(p.target.after, null, raw);
    assert.equal(p.target.before, 100);
  }
  assert.equal(transferPreview(null, '', 'a', '1').source.before, null);
});

test('proporción de cada sobre y estilos del historial', () => {
  assert.equal(envelopeShare(100, 400), 25);
  assert.equal(envelopeShare(0, 0), 0);
  assert.equal(envelopeShare(5, 0), 0);
  assert.equal(envelopeShare(1, 3), 33.3);
  assert.equal(movementStyle('Caja a sobre').icon, 'savings');
  assert.equal(movementStyle('Sobre a caja').direction, 'out');
  assert.equal(movementStyle('desconocido').icon, 'sync_alt');
});
