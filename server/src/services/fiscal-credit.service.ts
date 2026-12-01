import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/utils.js';
import { auditOperation, type OperationActor } from '../lib/operation-audit.js';
import { limaDateTime } from '../lib/fiscal-text.js';
import type { FiscalSnapshot } from '../lib/fiscal-artifacts.js';
import { fiscalProductionProfileSchema, requireFiscalProductionServer, reserveFiscalProductionNumber } from './fiscal-production.service.js';
import {
  activeProfile, buildRequest, createProductionDocument, currentProductionDocument, documentSummary, MAX_REVISIONS,
  revisionKey, summarize, type FiscalSource,
} from './fiscal-emission.service.js';

/**
 * Nota de crédito 07 de producción (anulación total) y reemisión del comprobante corregido.
 * Solo notas por el total del comprobante: no hay devoluciones parciales ni notas de débito.
 * No toca la venta, la caja ni los pagos. El envío respeta el orden: original, nota y reemisión.
 */
export const CREDIT_REASONS = {
  '01': 'ANULACIÓN DE LA OPERACIÓN',
  '02': 'ANULACIÓN POR ERROR EN EL RUC',
  '06': 'DEVOLUCIÓN TOTAL',
} as const;
type ReasonCode = keyof typeof CREDIT_REASONS;
/** Estados en que el original existe o puede existir ante SUNAT y requiere nota para dejarlo sin efecto. */
const CREDITABLE_STATES = ['prepared', 'signed', 'sending', 'outcome_unknown', 'accepted'];

const reason = z.string().trim().min(5).max(250);
export const creditNoteSchema = z.object({
  reasonCode: z.enum(['01', '02', '06']), reason, requestKey: z.string().uuid(),
}).strict();
const recipientSchema = z.object({
  documentType: z.enum(['01', '03']), recipientName: z.string().trim().min(1).max(200),
  recipientId: z.string().regex(/^\d{8}$|^\d{11}$/), recipientAddress: z.string().trim().max(200).default(''),
}).strict()
  .refine(p => p.documentType !== '01' || p.recipientId.length === 11, 'Factura requiere RUC de 11 dígitos.');
export const correctionSchema = z.object({
  reasonCode: z.enum(['01', '02']), reason, requestKey: z.string().uuid(), recipient: recipientSchema,
}).strict();

type Tx = Prisma.TransactionClient;
const fail = (message: string, code: string, status = 409) => new AppError(message, status, code);
const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const lock = (tx: Tx, companyId: string) => tx.$queryRaw`SELECT id FROM empresas WITH (UPDLOCK,HOLDLOCK) WHERE id=${companyId}`;

/** Reintento con la misma clave: devuelve el resultado anterior o rechaza si cambió el pedido. */
async function previousResult(tx: Tx, companyId: string, requestKey: string, hash: string) {
  const row = await tx.fiscalDocument.findUnique({ where: { requestKey }, select: { companyId: true, requestHash: true, id: true, orderId: true, billId: true, documentType: true } });
  if (!row) return null;
  if (row.companyId !== companyId || row.requestHash !== hash) throw fail('Reintento distinto de la solicitud original.', 'FISCAL_REQUEST_CONFLICT');
  const source = { orderId: row.orderId, billId: row.billId ?? undefined };
  const creditNote = row.documentType === '07' ? await tx.fiscalDocument.findUniqueOrThrow({ where: { id: row.id }, select: documentSummary }) : null;
  const current = await currentProductionDocument(tx, source);
  return { creditNote: creditNote ? summarize(creditNote) : null, document: current ? summarize((({ companyId: _c, sourceKey: _k, ...rest }) => rest)(current)) : null };
}

async function loadOriginal(tx: Tx, companyId: string, documentId: string) {
  const original = await tx.fiscalDocument.findFirst({ where: { id: documentId, companyId } });
  if (!original || !['01', '03'].includes(original.documentType)) throw fail('Comprobante no encontrado.', 'NOT_FOUND', 404);
  const source: FiscalSource = { orderId: original.orderId, billId: original.billId ?? undefined };
  const current = await currentProductionDocument(tx, source);
  if (current?.id !== original.id) throw fail('Este comprobante ya fue reemplazado por otro. Actualice.', 'FISCAL_NOT_CURRENT');
  const credited = await tx.fiscalDocument.findFirst({ where: { referenceId: original.id, documentType: '07' }, select: { number: true } });
  return { original, source, credited };
}

async function createCreditNote(tx: Tx, companyId: string, original: { id: string; number: string; documentType: string; state: string; snapshot: string; orderId: string; billId: string | null; sourceKey: string },
  reasonCode: ReasonCode, text: string, requestKey: string, requestHash: string, actor: OperationActor) {
  if (!CREDITABLE_STATES.includes(original.state)) throw fail('Solo se anulan comprobantes vigentes o en envío. Un rechazado no tiene validez: corríjalo directamente.', 'FISCAL_REFERENCE_INVALID');
  if (reasonCode === '02' && original.documentType !== '01') throw fail('«Error en el RUC» solo aplica a facturas.', 'FISCAL_REFERENCE_INVALID');
  const row = await tx.fiscalProductionProfile.findUnique({ where: { companyId } });
  if (!row) throw fail('Configure el emisor.', 'FISCAL_PROFILE_REQUIRED');
  const profile = fiscalProductionProfileSchema.parse(JSON.parse(row.configuration));
  const number = await reserveFiscalProductionNumber(tx, companyId, profile, original.documentType === '01' ? 'invoiceCredit' : 'receiptCredit');
  const source = JSON.parse(original.snapshot) as FiscalSnapshot;
  const { date, time } = limaDateTime();
  // Mismos emisor, receptor e importes del original: la nota lo deja sin efecto por el total.
  const { payments: _p, cashier: _c, ...base } = source;
  const snapshot: FiscalSnapshot = {
    ...base, mode: 'production', date, time, number, documentType: '07', profileVersion: row.version,
    reference: { id: original.id, number: original.number, documentType: original.documentType as '01' | '03', reasonCode, reason: text },
  };
  const created = await tx.fiscalDocument.create({
    data: {
      id: randomUUID(), companyId, orderId: original.orderId, billId: original.billId, sourceKey: `credit:${original.id}`, requestKey, requestHash,
      number, documentType: '07', issueDate: date, totalCents: BigInt(source.calculation.totalCents), referenceId: original.id,
      snapshot: JSON.stringify(snapshot), state: 'prepared', nextAttemptAt: new Date(),
    },
    select: documentSummary,
  });
  await auditOperation(tx, actor, companyId, 'preparar_nota_credito', created.id);
  return created;
}

/** Anula por el total un comprobante sin emitir otro. La venta sigue cobrada: devolver dinero es aparte. */
export async function prepareProductionCreditNote(companyId: string, documentId: string, input: z.infer<typeof creditNoteSchema>, actor: OperationActor) {
  requireFiscalProductionServer();
  return prisma.$transaction(async tx => {
    await lock(tx, companyId);
    const hash = hashOf({ kind: 'credit', documentId, ...input });
    const previous = await previousResult(tx, companyId, input.requestKey, hash);
    if (previous) return previous;
    const { original, credited } = await loadOriginal(tx, companyId, documentId);
    if (credited) throw fail(`El comprobante ya tiene la nota de crédito ${credited.number}.`, 'FISCAL_SOURCE_EXISTS');
    const creditNote = await createCreditNote(tx, companyId, original, input.reasonCode, input.reason, input.requestKey, hash, actor);
    return { creditNote: summarize(creditNote), document: null };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
}

/**
 * Corrige el tipo o los datos del cliente: nota de crédito por el total y nuevo comprobante con los mismos importes.
 * Si el original ya tiene nota o fue rechazado, solo emite el nuevo.
 */
export async function correctProductionDocument(companyId: string, documentId: string, input: z.infer<typeof correctionSchema>, actor: OperationActor) {
  requireFiscalProductionServer();
  return prisma.$transaction(async tx => {
    await lock(tx, companyId);
    const hash = hashOf({ kind: 'correction', documentId, ...input });
    const previous = await previousResult(tx, companyId, input.requestKey, hash);
    if (previous) return previous;
    const { original, source, credited } = await loadOriginal(tx, companyId, documentId);
    const { profile, version, enabledAt } = await activeProfile(tx, companyId);
    const revision = Number(/#(\d+)$/.exec(original.sourceKey)?.[1] ?? 1) + 1;
    if (revision > MAX_REVISIONS) throw fail('Demasiadas correcciones para esta venta. Requiere revisión.', 'FISCAL_REVIEW_REQUIRED');
    const { documentType, recipientId, recipientName, recipientAddress } = input.recipient;
    const request = await buildRequest(tx, companyId, source, profile, enabledAt, { ...source, documentType, recipientId, recipientName, recipientAddress });
    const needsCredit = !credited && original.state !== 'rejected';
    const old = JSON.parse(original.snapshot) as FiscalSnapshot;
    if (needsCredit && old.documentType === documentType && old.recipient.id === request.recipient.id && old.recipient.name === request.recipient.name && old.recipient.address === request.recipient.address)
      throw fail('Los datos son iguales a los del comprobante actual.', 'FISCAL_NO_CHANGE');
    if (request.calculation.totalCents !== Number(original.totalCents)) throw fail('El total de la venta ya no coincide con el comprobante. Requiere revisión.', 'FISCAL_TOTAL_MISMATCH');

    const creditNote = needsCredit ? await createCreditNote(tx, companyId, original, input.reasonCode, input.reason, input.requestKey, hash, actor) : null;
    const document = await createProductionDocument(tx, companyId, source, {
      key: revisionKey(source, revision), request, profile, version, issuedAt: new Date(), actor,
      ...(needsCredit ? {} : { requestKey: input.requestKey, requestHash: hash }),
    });
    await auditOperation(tx, actor, companyId, 'corregir_comprobante', document.id);
    return { creditNote: creditNote ? summarize(creditNote) : null, document: summarize(document) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
}
