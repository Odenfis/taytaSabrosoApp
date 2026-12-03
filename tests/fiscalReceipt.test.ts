import test from 'node:test';
import assert from 'node:assert/strict';
import { receiptNeedsSave, stateTone } from '../src/lib/fiscalReceipt.ts';

const blank = { documentType: '03' as const, recipientId: '', recipientName: '', recipientAddress: '' };

test('boleta sin datos y sin intención guardada no requiere guardar', () => {
  assert.equal(receiptNeedsSave(blank, null), false);
  assert.equal(receiptNeedsSave({ ...blank, recipientName: '  ' }, null), false);
  assert.equal(receiptNeedsSave({ ...blank, recipientName: 'CLIENTES VARIOS' }, null), false);
});

test('factura o DNI nuevos requieren guardar al confirmar', () => {
  assert.equal(receiptNeedsSave({ ...blank, documentType: '01', recipientId: '20613333755', recipientName: 'ACME SAC' }, null), true);
  assert.equal(receiptNeedsSave({ ...blank, recipientId: '12345678', recipientName: 'ANA' }, null), true);
});

test('con intención guardada solo se guarda si algo cambió (ignorando espacios)', () => {
  const saved = { documentType: '01' as const, recipientId: '20613333755', recipientName: 'ACME SAC', recipientAddress: 'Lima' };
  assert.equal(receiptNeedsSave({ ...saved, recipientName: 'ACME SAC ' }, saved), false);
  assert.equal(receiptNeedsSave({ ...saved, recipientAddress: 'Piura' }, saved), true);
  assert.equal(receiptNeedsSave(blank, saved), true);
});

test('cada estado tiene etiqueta, icono y tono propios', () => {
  assert.match(stateTone('accepted').className, /success/);
  assert.match(stateTone('rejected').className, /danger/);
  assert.match(stateTone('review_required').className, /warning/);
  assert.equal(stateTone('sending').spin, true);
  assert.equal(stateTone('desconocido').label, 'desconocido');
});
