import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/utils.js';
import { auditOperation, type OperationActor } from '../lib/operation-audit.js';
import { fiscalUnsignedXml, type FiscalSnapshot } from '../lib/fiscal-artifacts.js';
import { signFiscalXml } from '../lib/fiscal-signature.js';
import { validateFiscalXml } from '../lib/fiscal-validation.js';
import { fiscalDigestValue } from '../lib/fiscal-text.js';
import {
  FiscalCredentialError, fiscalCertificateInfo, fiscalTarget, loadFiscalCertificate, solConfigured, solCredentials, type FiscalTarget,
} from '../lib/fiscal-credentials.js';
import { sunatTransport, type DocumentRef, type FiscalTransport, type TransportResult } from '../lib/fiscal-transport.js';
import { fiscalProductionProfileSchema, isFiscalProductionServerEnabled, requireFiscalProductionServer } from './fiscal-production.service.js';
import { FISCAL_SYSTEM_ACTOR, documentSummary, summarize } from './fiscal-emission.service.js';

/**
 * F3/F4: firma con el Certificado Digital Tributario y envío individual a SUNAT.
 * prepared → signed → sending → accepted | rejected | outcome_unknown | review_required.
 * El envío se reserva (`sending`) antes de la red y nunca dentro de una transacción SQL.
 * Orden: el original debe estar aceptado antes que su nota, y la nota antes que el reemplazo.
 * Una respuesta incierta se consulta (getStatusCdr) antes de reenviar; beta no tiene consulta.
 */
type Tx = Prisma.TransactionClient;
const lock = (tx: Tx, companyId: string) => tx.$queryRaw`SELECT id FROM empresas WITH (UPDLOCK,HOLDLOCK) WHERE id=${companyId}`;
const fail = (message: string, code: string, status = 409) => new AppError(message, status, code);
const FINAL = ['accepted', 'rejected'];
const BACKOFF_MINUTES = [1, 5, 15, 30, 60];
const backoff = (attempts: number, now: Date) => new Date(now.getTime() + BACKOFF_MINUTES[Math.min(Math.max(attempts - 1, 0), BACKOFF_MINUTES.length - 1)] * 60_000);
const STUCK_SENDING_MS = 2 * 60_000;
const BETA_AUDIT = 'respuesta_comprobante_beta';

/** El destino debe estar declarado; beta nunca corre en una instalación de producción del cliente. */
export function requireDeliveryTarget(): FiscalTarget {
  const target = fiscalTarget();
  if (!target) throw fail('Defina FISCAL_PROD_TARGET (beta o production) para enviar a SUNAT.', 'FISCAL_TARGET_REQUIRED');
  if (target === 'beta' && process.env.NODE_ENV === 'production' && process.env.FISCAL_BETA_ON_PRODUCTION_BUILD !== 'true') {
    throw fail('El envío a beta no se permite en la instalación del cliente.', 'FISCAL_BETA_ISOLATION_REQUIRED');
  }
  return target;
}

const refOf = (snapshot: FiscalSnapshot): DocumentRef => ({ ruc: snapshot.emitter.ruc, type: snapshot.documentType, number: snapshot.number });

/** Firma un comprobante preparado. Idempotente; no envía. */
export async function signProductionDocument(companyId: string, id: string, actor: OperationActor = FISCAL_SYSTEM_ACTOR, now = new Date()) {
  requireFiscalProductionServer();
  const row = await prisma.fiscalDocument.findFirst({ where: { id, companyId }, select: { state: true, snapshot: true } });
  if (!row) throw fail('Comprobante no encontrado.', 'NOT_FOUND', 404);
  if (row.state !== 'prepared') return { id, state: row.state };
  const snapshot = JSON.parse(row.snapshot) as FiscalSnapshot;
  const profileRow = await prisma.fiscalProductionProfile.findUnique({ where: { companyId } });
  if (!profileRow) throw fail('Configure el emisor.', 'FISCAL_PROFILE_REQUIRED');
  const profile = fiscalProductionProfileSchema.parse(JSON.parse(profileRow.configuration));
  let signed: string;
  try {
    const credentials = await loadFiscalCertificate(snapshot.emitter.ruc, now);
    signed = signFiscalXml(fiscalUnsignedXml(snapshot), credentials.key, credentials.certificatePem, now, profile.signatureAlgorithm);
    await validateFiscalXml(signed);
  } catch (e) {
    const code = e instanceof FiscalCredentialError ? e.code : 'FISCAL_SIGNATURE_INVALID';
    await prisma.fiscalDocument.updateMany({ where: { id, state: 'prepared' }, data: { responseCode: code.slice(0, 30), responseMessage: `No se pudo firmar: ${(e as Error).message}`.slice(0, 1000), nextAttemptAt: new Date(now.getTime() + 5 * 60_000) } });
    throw fail(`No se pudo firmar ${snapshot.number}: ${(e as Error).message}`, code);
  }
  const digestValue = fiscalDigestValue(signed);
  return prisma.$transaction(async tx => {
    await lock(tx, companyId);
    const updated = await tx.fiscalDocument.updateMany({ where: { id, companyId, state: 'prepared' }, data: { state: 'signed', signedXml: signed, digestValue, responseCode: null, responseMessage: null, nextAttemptAt: now } });
    if (updated.count) await auditOperation(tx, actor, companyId, 'firmar_comprobante', id);
    const current = await tx.fiscalDocument.findUniqueOrThrow({ where: { id }, select: { state: true } });
    return { id, state: current.state };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/** Motivo por el que aún no corresponde enviar, o null si puede enviarse ya. */
async function orderingBlock(db: Tx | typeof prisma, doc: { id: string; documentType: string; referenceId: string | null; orderId: string; billId: string | null; sourceKey: string; createdAt: Date }) {
  if (doc.documentType === '07') {
    const original = doc.referenceId ? await db.fiscalDocument.findUnique({ where: { id: doc.referenceId }, select: { number: true, state: true } }) : null;
    if (!original) return 'Nota sin comprobante original.';
    return original.state === 'accepted' ? null : `Esperando que SUNAT acepte ${original.number}.`;
  }
  // Reemisión: el comprobante anterior debe estar resuelto y su nota aceptada.
  // Las claves ordenan las revisiones: `order:x` < `order:x#02` < `order:x#03`.
  if (!/#\d+$/.test(doc.sourceKey)) return null;
  const siblings = await db.fiscalDocument.findMany({ where: { orderId: doc.orderId, billId: doc.billId, documentType: { in: ['01', '03'] }, id: { not: doc.id } }, select: { id: true, number: true, state: true, sourceKey: true } });
  const earlier = siblings.filter(d => d.sourceKey < doc.sourceKey);
  const notes = earlier.length ? await db.fiscalDocument.findMany({ where: { documentType: '07', referenceId: { in: earlier.map(d => d.id) } }, select: { number: true, state: true } }) : [];
  const blocking = notes.find(n => n.state !== 'accepted') ?? earlier.find(d => !FINAL.includes(d.state));
  return blocking ? `Esperando que SUNAT resuelva ${blocking.number}.` : null;
}

type DeliveryOptions = { transport?: FiscalTransport; actor?: OperationActor; now?: Date };

/** Envía un comprobante firmado (o consulta uno incierto en producción). */
export async function deliverProductionDocument(companyId: string, id: string, options: DeliveryOptions = {}) {
  requireFiscalProductionServer();
  const target = requireDeliveryTarget();
  const transport = options.transport ?? sunatTransport, actor = options.actor ?? FISCAL_SYSTEM_ACTOR, now = options.now ?? new Date();
  const initial = await prisma.fiscalDocument.findFirst({ where: { id, companyId }, select: { state: true } });
  if (!initial) throw fail('Comprobante no encontrado.', 'NOT_FOUND', 404);
  if (initial.state === 'prepared') await signProductionDocument(companyId, id, actor, now);
  if (initial.state === 'outcome_unknown') return consultProductionDocument(companyId, id, options);

  if (target === 'production' && await prisma.operationAudit.findFirst({ where: { companyId, action: BETA_AUDIT }, select: { id: true } })) {
    throw fail('Esta base tiene envíos a beta: use una base limpia para producción.', 'FISCAL_BETA_DATABASE');
  }
  const claim = await prisma.$transaction(async tx => {
    await lock(tx, companyId);
    const row = await tx.fiscalDocument.findFirst({ where: { id, companyId } });
    if (!row) throw fail('Comprobante no encontrado.', 'NOT_FOUND', 404);
    if (row.state !== 'signed' || !row.signedXml) return { row, send: false as const, blocked: null };
    const blocked = await orderingBlock(tx, row);
    if (blocked) {
      await tx.fiscalDocument.update({ where: { id }, data: { responseCode: 'WAITING', responseMessage: blocked, nextAttemptAt: new Date(now.getTime() + 60_000) } });
      return { row, send: false as const, blocked };
    }
    const credentials = solCredentials(row.snapshot ? JSON.parse(row.snapshot).emitter.ruc : '', target);
    await tx.fiscalDocument.update({ where: { id }, data: { state: 'sending', sendingAt: now, attempts: { increment: 1 }, responseCode: null, responseMessage: null } });
    await auditOperation(tx, actor, companyId, target === 'beta' ? 'enviar_comprobante_beta' : 'enviar_comprobante', id);
    return { row, send: true as const, credentials, blocked: null };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 }).catch(e => {
    if (e instanceof FiscalCredentialError) throw fail(e.message, e.code);
    throw e;
  });
  if (!claim.send) {
    const current = await prisma.fiscalDocument.findUniqueOrThrow({ where: { id }, select: documentSummary });
    return summarize(current);
  }
  const snapshot = JSON.parse(claim.row.snapshot) as FiscalSnapshot;
  let result: TransportResult;
  try { result = await transport.sendBill(target, refOf(snapshot), claim.row.signedXml!, claim.credentials); }
  catch { result = { state: 'outcome_unknown', code: 'TRANSPORT', message: 'Sin respuesta verificable. Se consultará antes de reenviar.' }; }
  return recordResult(companyId, id, result, ['sending'], target, actor, now, claim.row.attempts + 1);
}

/** Guarda el resultado; si el estado cambió entretanto (otra terminal), no lo pisa. */
async function recordResult(companyId: string, id: string, result: TransportResult, from: string[], target: FiscalTarget, actor: OperationActor, now: Date, attempts: number) {
  return prisma.$transaction(async tx => {
    await lock(tx, companyId);
    const row = await tx.fiscalDocument.findFirst({ where: { id, companyId }, select: { state: true } });
    if (!row || !from.includes(row.state)) throw fail('El comprobante cambió durante el envío.', 'FISCAL_STATE_CONFLICT');
    const prefix = target === 'beta' ? 'BETA · ' : '';
    const base = { responseCode: result.code.slice(0, 30), responseMessage: (prefix + result.message).slice(0, 1000), lastCheckedAt: now };
    let data: Prisma.FiscalDocumentUpdateInput;
    switch (result.state) {
      case 'accepted': case 'rejected':
        data = { ...base, state: result.state, nextAttemptAt: null, ...(result.cdr.length ? { cdr: result.cdr } : {}) }; break;
      case 'retry': case 'not_found':
        // SUNAT no lo tiene: vuelve a la cola de envío.
        data = { ...base, state: 'signed', nextAttemptAt: backoff(attempts, now) }; break;
      case 'outcome_unknown':
        data = { ...base, state: 'outcome_unknown', nextAttemptAt: new Date(now.getTime() + 5 * 60_000) }; break;
      default:
        data = { ...base, state: 'review_required', nextAttemptAt: null };
    }
    const updated = await tx.fiscalDocument.update({ where: { id }, data, select: documentSummary });
    await auditOperation(tx, actor, companyId, target === 'beta' ? BETA_AUDIT : 'respuesta_comprobante', id);
    return summarize(updated);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/** Resultado incierto: consulta la CDR en producción. Si SUNAT no lo tiene, vuelve a la cola. */
export async function consultProductionDocument(companyId: string, id: string, options: DeliveryOptions = {}) {
  requireFiscalProductionServer();
  const target = requireDeliveryTarget();
  const transport = options.transport ?? sunatTransport, actor = options.actor ?? FISCAL_SYSTEM_ACTOR, now = options.now ?? new Date();
  const row = await prisma.fiscalDocument.findFirst({ where: { id, companyId } });
  if (!row) throw fail('Comprobante no encontrado.', 'NOT_FOUND', 404);
  // Beta no ofrece getStatusCdr: queda incierto hasta un reintento manual (inocuo en beta).
  if (row.state !== 'outcome_unknown' || target === 'beta') return summarize(await prisma.fiscalDocument.findUniqueOrThrow({ where: { id }, select: documentSummary }));
  const snapshot = JSON.parse(row.snapshot) as FiscalSnapshot;
  let credentials;
  try { credentials = solCredentials(snapshot.emitter.ruc, target); } catch (e) { throw fail((e as Error).message, (e as FiscalCredentialError).code ?? 'FISCAL_SOL_MISSING'); }
  let result: TransportResult;
  try { result = await transport.getStatusCdr(target, refOf(snapshot), credentials); }
  catch { result = { state: 'outcome_unknown', code: 'TRANSPORT', message: 'Consulta sin respuesta.' }; }
  return recordResult(companyId, id, result, ['outcome_unknown'], target, actor, now, row.attempts);
}

/**
 * Acción manual (Jefe/Administrador): vuelve a encolar lo que SUNAT no recibió.
 * - review_required sin CDR (credenciales, firma, formato) → se vuelve a firmar o enviar.
 * - outcome_unknown en beta (sin consulta disponible): reenviar es inocuo.
 * Nunca reabre un comprobante aceptado o rechazado.
 */
export async function retryProductionDocument(companyId: string, id: string, actor: OperationActor, options: DeliveryOptions = {}) {
  requireFiscalProductionServer();
  const target = requireDeliveryTarget();
  const now = options.now ?? new Date();
  await prisma.$transaction(async tx => {
    await lock(tx, companyId);
    const row = await tx.fiscalDocument.findFirst({ where: { id, companyId }, select: { state: true, signedXml: true, cdr: true } });
    if (!row) throw fail('Comprobante no encontrado.', 'NOT_FOUND', 404);
    const retriable = (row.state === 'review_required' && !row.cdr) || (row.state === 'outcome_unknown' && target === 'beta') || row.state === 'signed' || row.state === 'prepared';
    if (!retriable) throw fail(row.state === 'outcome_unknown' ? 'Primero se consulta a SUNAT; no se reenvía un comprobante incierto.' : 'Este comprobante ya tiene un resultado definitivo.', 'FISCAL_STATE_CONFLICT');
    if (row.state === 'review_required' || row.state === 'outcome_unknown') {
      await tx.fiscalDocument.update({ where: { id }, data: { state: row.signedXml ? 'signed' : 'prepared', nextAttemptAt: now } });
      await auditOperation(tx, actor, companyId, 'reintentar_comprobante', id);
    } else {
      await tx.fiscalDocument.update({ where: { id }, data: { nextAttemptAt: now } });
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  return deliverProductionDocument(companyId, id, { ...options, actor, now });
}

/** Un ciclo de firma y envío. Los errores de un comprobante no detienen a los demás. */
export async function runDeliverySweep(options: DeliveryOptions & { perCompany?: number } = {}) {
  const result = { signed: 0, sent: 0, consulted: 0, errors: 0 };
  if (!isFiscalProductionServerEnabled()) return result;
  const now = options.now ?? new Date();
  const target = fiscalTarget();
  // Envíos interrumpidos (reinicio del proceso): quedan inciertos y se consultan.
  await prisma.fiscalDocument.updateMany({
    where: { state: 'sending', sendingAt: { lt: new Date(now.getTime() - STUCK_SENDING_MS) } },
    data: { state: 'outcome_unknown', responseCode: 'INTERRUPTED', responseMessage: 'Envío interrumpido. Se consultará a SUNAT antes de reenviar.', nextAttemptAt: now },
  });
  const due = { OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] };
  const companies = await prisma.fiscalProductionProfile.findMany({ select: { companyId: true } });
  for (const { companyId } of companies) {
    const rows = await prisma.fiscalDocument.findMany({
      where: { companyId, AND: [due], state: { in: target ? ['prepared', 'signed', ...(target === 'production' ? ['outcome_unknown'] : [])] : ['prepared'] } },
      select: { id: true, state: true }, orderBy: { createdAt: 'asc' }, take: options.perCompany ?? 25,
    });
    for (const row of rows) {
      try {
        if (row.state === 'prepared') { await signProductionDocument(companyId, row.id, FISCAL_SYSTEM_ACTOR, now); result.signed++; }
        if (!target) continue;
        if (row.state === 'outcome_unknown') { await consultProductionDocument(companyId, row.id, options); result.consulted++; continue; }
        const sent = await deliverProductionDocument(companyId, row.id, { ...options, now });
        if (sent.state !== 'signed') result.sent++;
      } catch { result.errors++; }
    }
  }
  return result;
}

/** Estado del certificado, usuario SOL y destino, sin secretos. */
export async function deliveryStatus(companyId: string) {
  requireFiscalProductionServer();
  const row = await prisma.fiscalProductionProfile.findUnique({ where: { companyId } });
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { ruc: true } });
  const ruc = row ? fiscalProductionProfileSchema.parse(JSON.parse(row.configuration)).ruc : company?.ruc ?? '';
  const counts = await prisma.fiscalDocument.groupBy({ by: ['state'], where: { companyId }, _count: { _all: true } });
  return {
    target: fiscalTarget(),
    ruc,
    certificate: ruc ? await fiscalCertificateInfo(ruc) : { configured: false, error: 'Empresa sin RUC.' },
    solConfigured: ruc ? solConfigured(ruc) : false,
    states: Object.fromEntries(counts.map(c => [c.state, c._count._all])),
  };
}
