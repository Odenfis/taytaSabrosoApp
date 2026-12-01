// F3/F4: firma y envío con SUNAT simulado. Base efímera; no contacta a SUNAT.
import assert from 'node:assert/strict';
import { randomUUID, createPrivateKey } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prisma } from '../src/lib/prisma.js';
import { fiscalProductionProfileSchema, saveFiscalProductionProfile, setFiscalProductionEnabled } from '../src/services/fiscal-production.service.js';
import { prepareProductionDocument } from '../src/services/fiscal-emission.service.js';
import { correctProductionDocument } from '../src/services/fiscal-credit.service.js';
import {
  consultProductionDocument, deliverProductionDocument, deliveryStatus, retryProductionDocument, runDeliverySweep, signProductionDocument,
} from '../src/services/fiscal-sunat.service.js';
import { clearFiscalCredentialCache } from '../src/lib/fiscal-credentials.js';
import { fiscalDigestValue } from '../src/lib/fiscal-text.js';
import type { FiscalTransport, TransportResult } from '../src/lib/fiscal-transport.js';

assert.match(process.env.USER_TEST_DATABASE ?? '', /^tayta_users_test_[a-f0-9]{32}$/);
assert.ok(process.env.DATABASE_URL?.includes(';database=' + process.env.USER_TEST_DATABASE));
const actor = { userId: 'sunat-jefe', deviceId: 'test-device' };
const code = (e: unknown) => (e as { code?: string }).code;
const rejectsWith = async (p: Promise<unknown>, expected: string) => { await assert.rejects(p, (e: unknown) => { assert.equal(code(e), expected); return true; }); };
process.env.FISCAL_PROD_ENABLED = 'true';
process.env.FISCAL_EMISSION_GRACE_SECONDS = '0';
delete process.env.NODE_ENV;

// Respuestas programadas por número; registra el orden real de envío.
const sent: string[] = [], consulted: string[] = [];
const plan = new Map<string, TransportResult[]>();
const cdr = Buffer.from('CDR');
const accepted = (): TransportResult => ({ state: 'accepted', code: '0', message: 'Aceptado', cdr });
let delayMs = 0;
const transport: FiscalTransport = {
  async sendBill(_target, doc, signedXml) {
    assert.match(signedXml, /<ds:SignatureValue>/);
    sent.push(doc.number);
    if (delayMs) await new Promise(r => setTimeout(r, delayMs));
    return plan.get(doc.number)?.shift() ?? accepted();
  },
  async getStatusCdr(_target, doc) { consulted.push(doc.number); return plan.get('consult:' + doc.number)?.shift() ?? accepted(); },
};
const options = { transport, actor };

const keysDir = await mkdtemp(join(tmpdir(), 'tayta-sunat-sql-'));
async function certificate(ruc: string) {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(keysDir, 'tmp.key'), '-out', join(keysDir, `${ruc}.cert.pem`), '-days', '2', '-subj', `/C=PE/O=EMISOR PRUEBA/OU=${ruc}/CN=PRUEBA CDT ${ruc}`], { stdio: 'ignore' });
  const encrypted = createPrivateKey(await readFile(join(keysDir, 'tmp.key'), 'utf8')).export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'frase-de-prueba-larga' });
  await writeFile(join(keysDir, `${ruc}.key.pem`), encrypted);
  await rm(join(keysDir, 'tmp.key'));
}
process.env.FISCAL_PROD_KEYS_DIR = keysDir;
process.env.FISCAL_PROD_KEY_PASSPHRASE = 'frase-de-prueba-larga';

async function company(id: string, ruc: string) {
  await prisma.company.create({ data: { id, name: id, tradeName: 'EL TAYTA', ruc, specialty: '', themeColor: '', accentColor: '', badgeText: '', address: '' } });
  const profile = fiscalProductionProfileSchema.parse({ mode: 'production', ruc, name: 'EMISOR PRUEBA SAC', tradeName: 'EL TAYTA', address: 'AV. PRUEBA 1', ubigeo: '200501', establishment: '0000',
    invoiceSeries: 'FF02', receiptSeries: 'BF02', invoiceCreditSeries: 'FC02', receiptCreditSeries: 'BC02', firstNumbers: { invoice: 1, receipt: 1, invoiceCredit: 1, receiptCredit: 1 }, rateBasisPoints: 1050, effectiveFrom: '2020-01-01', effectiveTo: '2099-12-31' });
  const saved = await saveFiscalProductionProfile(id, profile, 0, actor);
  await setFiscalProductionEnabled(id, true, saved.version, actor);
}
async function sale(companyId: string, ticket: string, price: number) {
  const id = randomUUID(), closedUtc = new Date(Date.now() + 1000);
  await prisma.order.create({ data: { id, companyId, ticketNumber: ticket, zone: 'Salón', waiter: 'Mozo', createdAt: '12:00', subtotal: 0, igv: 0, total: price, status: 'cobrado', closedUtc, clientOpId: randomUUID(),
    items: { create: [{ id: randomUUID(), name: 'POLLO A LA BRASA', price, quantity: 1, status: 'servido', addedAt: '12:00' }] } } });
  await prisma.transaction.create({ data: { id: randomUUID(), companyId, time: '12:00', date: '2026-12-01', timestamp: closedUtc, type: 'Venta (Mesa)', description: 'Venta', amount: price, paymentMethod: 'Efectivo', orderId: id, ticketNumber: ticket, clientOpId: randomUUID() } });
  return id;
}
const state = async (id: string) => (await prisma.fiscalDocument.findUniqueOrThrow({ where: { id } })).state;
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

try {
  const B = 'sunat-beta', ruc = '20000000041';
  await certificate(ruc);
  await company(B, ruc);

  // Sin destino declarado: firma, pero no envía.
  delete process.env.FISCAL_PROD_TARGET;
  const s1 = await sale(B, 'T1', 38);
  await new Promise(r => setTimeout(r, 1100));
  const d1 = await prepareProductionDocument(B, { orderId: s1 });
  await runDeliverySweep({ ...options, now: later(1) });
  const signed = await prisma.fiscalDocument.findUniqueOrThrow({ where: { id: d1.id } });
  assert.equal(signed.state, 'signed');
  assert.equal(signed.digestValue, fiscalDigestValue(signed.signedXml!));
  assert.match(signed.signedXml!, /<ds:X509Certificate>/);
  assert.equal(sent.length, 0);
  await rejectsWith(deliverProductionDocument(B, d1.id, options), 'FISCAL_TARGET_REQUIRED');

  // Beta: envío, aceptación y CDR guardada; la base queda marcada como beta.
  process.env.FISCAL_PROD_TARGET = 'beta';
  await runDeliverySweep({ ...options, now: later(1) });
  const ok = await prisma.fiscalDocument.findUniqueOrThrow({ where: { id: d1.id } });
  assert.equal(ok.state, 'accepted'); assert.deepEqual(Buffer.from(ok.cdr!), cdr); assert.match(ok.responseMessage!, /^BETA · /);
  assert.deepEqual(sent, ['BF02-1']);
  assert.ok(await prisma.operationAudit.findFirst({ where: { companyId: B, action: 'respuesta_comprobante_beta', entityId: d1.id } }));
  assert.equal((await deliverProductionDocument(B, d1.id, options)).state, 'accepted', 'aceptado no se reenvía');
  assert.equal(sent.length, 1);

  // Orden: original incierto → la nota y el reemplazo esperan.
  const s2 = await sale(B, 'T2', 21);
  await new Promise(r => setTimeout(r, 1100));
  const d2 = await prepareProductionDocument(B, { orderId: s2 });
  plan.set('BF02-2', [{ state: 'outcome_unknown', code: 'NETWORK', message: 'sin respuesta' }]);
  await deliverProductionDocument(B, d2.id, options);
  assert.equal(await state(d2.id), 'outcome_unknown');
  const corrected = await correctProductionDocument(B, d2.id, { reasonCode: '01', reason: 'CLIENTE PIDE FACTURA', requestKey: randomUUID(), recipient: { documentType: '01', recipientName: 'CLIENTE DEMO SAC', recipientId: '20000000002', recipientAddress: 'PAITA' } }, actor);
  const note = corrected.creditNote!, replacement = corrected.document!;
  await runDeliverySweep({ ...options, now: later(2) });
  assert.equal(await state(note.id), 'signed');
  assert.match((await prisma.fiscalDocument.findUniqueOrThrow({ where: { id: note.id } })).responseMessage!, /Esperando que SUNAT acepte BF02-2/);
  assert.equal(await state(replacement.id), 'signed');
  assert.deepEqual(sent, ['BF02-1', 'BF02-2']);
  // Beta no tiene consulta: el Jefe reintenta (inocuo en beta). Luego salen nota y reemplazo, en ese orden.
  await rejectsWith(consultProductionDocument(B, d2.id, options).then(r => { if (r.state === 'outcome_unknown') throw Object.assign(new Error('sigue incierto'), { code: 'STILL_UNKNOWN' }); }), 'STILL_UNKNOWN');
  await retryProductionDocument(B, d2.id, actor, options);
  assert.equal(await state(d2.id), 'accepted');
  await runDeliverySweep({ ...options, now: later(5) });
  assert.deepEqual(sent.slice(-3), ['BF02-2', 'BC02-1', 'FF02-1']);
  assert.deepEqual([await state(note.id), await state(replacement.id)], ['accepted', 'accepted']);

  // Falla temporal: vuelve a la cola con espera; no se reenvía antes de tiempo.
  const s3 = await sale(B, 'T3', 15);
  await new Promise(r => setTimeout(r, 1100));
  const d3 = await prepareProductionDocument(B, { orderId: s3 });
  plan.set('BF02-3', [{ state: 'retry', code: '0109', message: 'no disponible' }]);
  const now = new Date();
  await deliverProductionDocument(B, d3.id, { ...options, now });
  const waiting = await prisma.fiscalDocument.findUniqueOrThrow({ where: { id: d3.id } });
  assert.equal(waiting.state, 'signed'); assert.equal(waiting.attempts, 1); assert.ok(waiting.nextAttemptAt! > now);
  const count = sent.length;
  await runDeliverySweep({ ...options, now });
  assert.equal(sent.length, count, 'respeta la espera');
  await runDeliverySweep({ ...options, now: new Date(now.getTime() + 2 * 60_000) });
  assert.equal(await state(d3.id), 'accepted');

  // Rechazo definitivo y configuración incorrecta.
  const s4 = await sale(B, 'T4', 12), s5 = await sale(B, 'T5', 13);
  await new Promise(r => setTimeout(r, 1100));
  const d4 = await prepareProductionDocument(B, { orderId: s4 }), d5 = await prepareProductionDocument(B, { orderId: s5 });
  plan.set('BF02-4', [{ state: 'rejected', code: '2335', message: 'alterado', cdr: Buffer.alloc(0) }]);
  plan.set('BF02-5', [{ state: 'review_required', code: '0102', message: 'usuario incorrecto' }]);
  await deliverProductionDocument(B, d4.id, options); await deliverProductionDocument(B, d5.id, options);
  assert.equal(await state(d4.id), 'rejected');
  assert.equal(await state(d5.id), 'review_required');
  await rejectsWith(retryProductionDocument(B, d4.id, actor, options), 'FISCAL_STATE_CONFLICT');
  await retryProductionDocument(B, d5.id, actor, options);
  assert.equal(await state(d5.id), 'accepted');

  // Concurrencia: dos terminales envían a la vez; SUNAT recibe una sola vez.
  const s6 = await sale(B, 'T6', 9);
  await new Promise(r => setTimeout(r, 1100));
  const d6 = await prepareProductionDocument(B, { orderId: s6 });
  await signProductionDocument(B, d6.id);
  delayMs = 300;
  const before = sent.length;
  await Promise.allSettled([deliverProductionDocument(B, d6.id, options), deliverProductionDocument(B, d6.id, options)]);
  delayMs = 0;
  assert.equal(sent.length - before, 1);
  assert.equal(await state(d6.id), 'accepted');

  // Envío interrumpido (reinicio): pasa a incierto, sin reenviar.
  const s7 = await sale(B, 'T7', 8);
  await new Promise(r => setTimeout(r, 1100));
  const d7 = await prepareProductionDocument(B, { orderId: s7 });
  await signProductionDocument(B, d7.id);
  await prisma.fiscalDocument.update({ where: { id: d7.id }, data: { state: 'sending', sendingAt: later(-10) } });
  await runDeliverySweep({ ...options, now: new Date() });
  assert.equal(await state(d7.id), 'outcome_unknown');

  // Producción sobre una base con envíos beta: bloqueado.
  process.env.FISCAL_PROD_TARGET = 'production';
  await rejectsWith(retryProductionDocument(B, d7.id, actor, options), 'FISCAL_STATE_CONFLICT');
  const s8 = await sale(B, 'T8', 7);
  await new Promise(r => setTimeout(r, 1100));
  const d8 = await prepareProductionDocument(B, { orderId: s8 });
  await rejectsWith(deliverProductionDocument(B, d8.id, options), 'FISCAL_BETA_DATABASE');

  // Producción en una empresa limpia: exige usuario SOL; incierto → consulta CDR → aceptado.
  const P = 'sunat-prod', prodRuc = '20000000042';
  await certificate(prodRuc);
  await company(P, prodRuc);
  const p1 = await sale(P, 'P1', 25);
  await new Promise(r => setTimeout(r, 1100));
  const dp = await prepareProductionDocument(P, { orderId: p1 });
  await rejectsWith(deliverProductionDocument(P, dp.id, options), 'FISCAL_SOL_MISSING');
  assert.equal(await state(dp.id), 'signed', 'sin usuario SOL queda firmado');
  process.env[`FISCAL_SOL_${prodRuc}_USER`] = 'POSEMITE'; process.env[`FISCAL_SOL_${prodRuc}_PASSWORD`] = 'clave';
  plan.set('BF02-1', [{ state: 'outcome_unknown', code: 'NETWORK', message: 'timeout' }]);
  plan.set('consult:BF02-1', [{ state: 'not_found', code: '0011', message: 'no existe' }]);
  await deliverProductionDocument(P, dp.id, options);
  assert.equal(await state(dp.id), 'outcome_unknown');
  await rejectsWith(retryProductionDocument(P, dp.id, actor, options), 'FISCAL_STATE_CONFLICT');
  // La consulta dice que SUNAT no lo tiene: vuelve a la cola y se envía.
  await runDeliverySweep({ ...options, now: later(6) });
  assert.equal(await state(dp.id), 'signed');
  assert.deepEqual(consulted, ['BF02-1']);
  await runDeliverySweep({ ...options, now: later(10) });
  assert.equal(await state(dp.id), 'accepted');
  const status = await deliveryStatus(P);
  assert.equal(status.target, 'production'); assert.equal(status.solConfigured, true); assert.equal(status.certificate.configured, true);

  // Sin certificado: queda preparado con el motivo; nada se envía.
  const N = 'sunat-sin-cert';
  await company(N, '20000000043');
  const n1 = await sale(N, 'N1', 5);
  await new Promise(r => setTimeout(r, 1100));
  const dn = await prepareProductionDocument(N, { orderId: n1 });
  clearFiscalCredentialCache();
  await runDeliverySweep({ ...options, now: later(1) });
  const unsigned = await prisma.fiscalDocument.findUniqueOrThrow({ where: { id: dn.id } });
  assert.equal(unsigned.state, 'prepared'); assert.equal(unsigned.responseCode, 'FISCAL_CERT_MISSING');
  assert.equal((await deliveryStatus(N)).certificate.configured, false);

  // Ventas y caja intactas.
  assert.equal(await prisma.order.count({ where: { companyId: B, status: 'cobrado' } }), 8);
  console.log('fiscal-sunat.sql: firma, envío, orden, reintentos, incertidumbre, concurrencia y aislamiento beta/producción OK');
} finally {
  await rm(keysDir, { recursive: true, force: true });
  await prisma.$disconnect();
}
