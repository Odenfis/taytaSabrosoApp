import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/utils.js';
import { auditOperation, type OperationActor } from '../lib/operation-audit.js';
import { calculateFiscalLines, fiscalCents, type FiscalCalculation } from '../lib/fiscal-document.js';
import { limaDateTime } from '../lib/fiscal-text.js';
import type { FiscalSnapshot } from '../lib/fiscal-artifacts.js';
import {
  fiscalProductionProfileSchema, isFiscalProductionServerEnabled, requireFiscalProductionServer,
  reserveFiscalProductionNumber, type FiscalProductionProfileInput,
} from './fiscal-production.service.js';
import { ANONYMOUS_RECEIPT_LIMIT_CENTS, ANONYMOUS_RECIPIENT_ID } from './fiscal.service.js';

/**
 * Emisión real posterior al cobro. Nunca participa en la transacción del pago:
 * lee ventas y cuentas ya cobradas y prepara su comprobante en una transacción propia.
 * Solo considera cobros posteriores a la activación del POS (antes emitía el sistema anterior).
 * La firma y el envío a SUNAT (fiscal-sunat.service.ts) siguen sobre los documentos `prepared`.
 */
export const FISCAL_SYSTEM_ACTOR: OperationActor = { userId: 'sistema-fiscal', deviceId: 'servidor' };
export const ANONYMOUS_RECIPIENT_NAME = 'CLIENTES VARIOS';
/** Margen tras el cobro para que caja complete datos de factura antes de la emisión automática. */
export function emissionGraceMs() {
  const seconds = Number(process.env.FISCAL_EMISSION_GRACE_SECONDS ?? 180);
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= 3600 ? seconds * 1000 : 180_000;
}

export type FiscalSource = { orderId: string; billId?: string };
/** Clave del primer comprobante de la venta o cuenta; las reemisiones agregan `#02`, `#03`… */
export const sourceKey = (s: FiscalSource) => (s.billId ? `bill:${s.billId}` : `order:${s.orderId}`);
export const MAX_REVISIONS = 99;
export const revisionKey = (s: FiscalSource, revision: number) => (revision <= 1 ? sourceKey(s) : `${sourceKey(s)}#${String(revision).padStart(2, '0')}`);
/** Los datos previos al cobro de producción comparten tabla con pruebas, con prefijo propio. */
const intentKey = (s: FiscalSource) => `prod:${sourceKey(s)}`;

export const productionIntentSchema = z.object({
  orderId: z.string().min(1).max(36), billId: z.string().min(1).max(36).optional(), expectedVersion: z.number().int().nonnegative(),
  documentType: z.enum(['01', '03']), recipientName: z.string().trim().min(1).max(200),
  recipientId: z.string().regex(/^\d{8}$|^\d{11}$/), recipientAddress: z.string().trim().max(200).default(''),
}).strict().refine(p => p.documentType !== '01' || p.recipientId.length === 11, 'Factura requiere RUC de 11 dígitos.');
export type ProductionIntent = z.infer<typeof productionIntentSchema>;
export type StoredIntent = Omit<ProductionIntent, 'expectedVersion'>;

export type Tx = Prisma.TransactionClient | typeof prisma;
type Recipient = { documentType: '01' | '03'; name: string; id: string; address: string; origin: 'intent' | 'bill' | 'default' };

const fail = (message: string, code: string, status = 409) => new AppError(message, status, code);

export async function activeProfile(db: Tx, companyId: string) {
  const row = await db.fiscalProductionProfile.findUnique({ where: { companyId } });
  if (!row?.enabled || !row.enabledAt) throw fail('La facturación electrónica no está activa para esta empresa.', 'FISCAL_PRODUCTION_INACTIVE');
  const profile = fiscalProductionProfileSchema.parse(JSON.parse(row.configuration));
  const { date } = limaDateTime();
  if (date < profile.effectiveFrom || date > profile.effectiveTo) throw fail('La tasa configurada no está vigente hoy.', 'FISCAL_PROFILE_EXPIRED');
  return { profile, version: row.version, enabledAt: row.enabledAt };
}

/** Datos del cliente: lo guardado para producción, luego lo pedido en la cuenta, si no «clientes varios». */
function resolveRecipient(intent: StoredIntent | null, bill: { documentType: string; recipientName: string | null; recipientId: string | null } | null): Recipient {
  if (intent) return { documentType: intent.documentType, name: intent.recipientName, id: intent.recipientId, address: intent.recipientAddress, origin: 'intent' };
  const id = bill?.recipientId?.trim() ?? '', name = bill?.recipientName?.trim() ?? '';
  if (bill?.documentType === 'factura' && /^\d{11}$/.test(id) && name) return { documentType: '01', name, id, address: '', origin: 'bill' };
  if (bill?.documentType === 'factura' || bill?.documentType === 'boleta') {
    if (/^(\d{8}|\d{11})$/.test(id) && name) return { documentType: '03', name, id, address: '', origin: 'bill' };
    if (bill.documentType === 'factura') return { documentType: '01', name, id, address: '', origin: 'bill' }; // falta RUC: queda pendiente
    return { documentType: '03', name: name || ANONYMOUS_RECIPIENT_NAME, id: ANONYMOUS_RECIPIENT_ID, address: '', origin: 'bill' };
  }
  return { documentType: '03', name: ANONYMOUS_RECIPIENT_NAME, id: ANONYMOUS_RECIPIENT_ID, address: '', origin: 'default' };
}

export type PreparedRequest = {
  recipient: Recipient; calculation: FiscalCalculation; paidAt: Date; ticketNumber: string;
  cashier?: string; payments: { method: string; amountCents: number }[];
};

/** Valida la fuente y arma el pedido de comprobante, sin reservar numeración. */
export async function buildRequest(db: Tx, companyId: string, source: FiscalSource, profile: FiscalProductionProfileInput, enabledAt: Date, override?: StoredIntent): Promise<PreparedRequest> {
  const order = await db.order.findFirst({ where: { id: source.orderId, companyId, isDeleted: false }, include: { items: true, dinerBills: { select: { id: true } } } });
  if (!order || order.status === 'anulado') throw fail('Venta no disponible.', 'FISCAL_SOURCE_INVALID');
  let lines: { description: string; quantity: number; unitPriceCents: number }[];
  let totalCents: number, paidAt: Date | null, ticketNumber: string;
  let bill: { documentType: string; recipientName: string | null; recipientId: string | null } | null = null;
  if (source.billId) {
    const row = await db.dinerBill.findFirst({ where: { id: source.billId, orderId: order.id, companyId }, include: { items: { include: { orderItem: true } } } });
    if (!row || row.status !== 'pagada') throw fail('La cuenta aún no está saldada.', 'FISCAL_SOURCE_NOT_PAID');
    bill = row;
    lines = row.items.map(i => ({ description: i.orderItem.name, quantity: Number(i.quantity), unitPriceCents: fiscalCents(Number(i.orderItem.price)) }));
    totalCents = fiscalCents(Number(row.total)); paidAt = row.closedUtc; ticketNumber = row.ticketNumber;
  } else {
    if (order.dinerBills.length) throw fail('La venta tiene cuentas por comensal: se emite un comprobante por cuenta.', 'FISCAL_SOURCE_INVALID');
    if (order.status !== 'cobrado') throw fail('La venta aún no está cobrada.', 'FISCAL_SOURCE_NOT_PAID');
    lines = order.items.map(i => ({ description: i.name, quantity: Number(i.quantity), unitPriceCents: fiscalCents(Number(i.price)) }));
    totalCents = fiscalCents(Number(order.total)); paidAt = order.closedUtc; ticketNumber = order.ticketNumber;
  }
  if (!paidAt) throw fail('El cobro no tiene hora registrada.', 'FISCAL_SOURCE_INVALID');
  if (paidAt < enabledAt) throw fail('Cobrada antes de activar la facturación en el POS: corresponde al sistema anterior.', 'FISCAL_BEFORE_ACTIVATION');
  let calculation: FiscalCalculation;
  try { calculation = calculateFiscalLines(lines, profile.rateBasisPoints); }
  catch { throw fail('La venta tiene cantidades o importes no admitidos para emisión automática.', 'FISCAL_SOURCE_UNSUPPORTED'); }
  if (calculation.totalCents !== totalCents) throw fail('El total de la venta no coincide con el detalle. Requiere revisión.', 'FISCAL_TOTAL_MISMATCH');

  const intentRow = override ? null : await db.fiscalTestIntent.findUnique({ where: { sourceKey: intentKey(source) } });
  const recipient = resolveRecipient(override ?? (intentRow ? JSON.parse(intentRow.data) as StoredIntent : null), bill);
  if (recipient.documentType === '01' && !/^\d{11}$/.test(recipient.id)) throw fail('Factura solicitada sin RUC válido. Complete los datos del cliente.', 'FISCAL_RECIPIENT_REQUIRED');
  if (recipient.documentType === '03' && recipient.id === ANONYMOUS_RECIPIENT_ID && calculation.totalCents > ANONYMOUS_RECEIPT_LIMIT_CENTS) throw fail('Boletas mayores a S/ 700 requieren DNI del cliente.', 'FISCAL_RECIPIENT_REQUIRED');

  // Medios de pago y cajero: informativos en la representación impresa.
  const transactions = await db.transaction.findMany({ where: { orderId: order.id, dinerBillId: source.billId ?? null, isIncome: true, isDeleted: false }, select: { id: true, paymentMethod: true, amount: true } });
  const byMethod = new Map<string, number>();
  for (const t of transactions) byMethod.set(t.paymentMethod || 'Efectivo', (byMethod.get(t.paymentMethod || 'Efectivo') ?? 0) + Math.round(Number(t.amount) * 100));
  let payments = [...byMethod].filter(([, cents]) => cents > 0).map(([method, amountCents]) => ({ method: method.slice(0, 60), amountCents }))
    .sort((a, b) => b.amountCents - a.amountCents || a.method.localeCompare(b.method));
  if (payments.reduce((sum, p) => sum + p.amountCents, 0) !== calculation.totalCents) payments = [];
  let cashier: string | undefined;
  if (transactions.length) {
    const audit = await db.operationAudit.findFirst({ where: { entityId: { in: transactions.map(t => t.id) }, action: { in: ['cobrar_mesa', 'abonar_cuenta'] } }, orderBy: { createdAt: 'desc' }, select: { actorUserId: true } });
    if (audit) cashier = (await db.user.findUnique({ where: { id: audit.actorUserId }, select: { name: true } }))?.name?.slice(0, 60);
  }
  return { recipient, calculation, paidAt, ticketNumber, cashier, payments };
}

export const documentSummary = { id: true, number: true, documentType: true, state: true, issueDate: true, totalCents: true, orderId: true, billId: true, referenceId: true, responseCode: true, responseMessage: true, createdAt: true } as const;
export const summarize = <T extends { totalCents: bigint }>(row: T) => ({ ...row, totalCents: Number(row.totalCents) });

/** Comprobante vigente de la venta o cuenta: la última emisión (las reemisiones ordenan después). */
export function currentProductionDocument(db: Tx, source: FiscalSource) {
  return db.fiscalDocument.findFirst({
    where: { orderId: source.orderId, billId: source.billId ?? null, documentType: { in: ['01', '03'] } },
    orderBy: { sourceKey: 'desc' }, select: { ...documentSummary, companyId: true, sourceKey: true },
  });
}

/** Reserva número y guarda el comprobante preparado. Requiere el bloqueo de la empresa. */
export async function createProductionDocument(tx: Prisma.TransactionClient, companyId: string, source: FiscalSource, options: {
  key: string; request: PreparedRequest; profile: FiscalProductionProfileInput; version: number; issuedAt: Date; actor: OperationActor;
  requestKey?: string; requestHash?: string;
}) {
  const { request, profile } = options;
  const number = await reserveFiscalProductionNumber(tx, companyId, profile, request.recipient.documentType === '01' ? 'invoice' : 'receipt');
  const { date, time } = limaDateTime(options.issuedAt);
  const snapshot: FiscalSnapshot = {
    mode: 'production', date, time, number, documentType: request.recipient.documentType, profileVersion: options.version, emitter: profile,
    recipient: { name: request.recipient.name, id: request.recipient.id, address: request.recipient.address },
    calculation: request.calculation, source: { orderId: source.orderId, billId: source.billId ?? null, ticketNumber: request.ticketNumber },
    ...(request.cashier ? { cashier: request.cashier } : {}), ...(request.payments.length ? { payments: request.payments } : {}),
  };
  const created = await tx.fiscalDocument.create({
    data: {
      id: randomUUID(), companyId, orderId: source.orderId, billId: source.billId ?? null, sourceKey: options.key, requestKey: options.requestKey ?? randomUUID(),
      requestHash: options.requestHash ?? createHash('sha256').update(JSON.stringify({ source, recipient: request.recipient })).digest('hex'),
      number, documentType: request.recipient.documentType, issueDate: date, totalCents: BigInt(request.calculation.totalCents),
      snapshot: JSON.stringify(snapshot), state: 'prepared', nextAttemptAt: new Date(),
    },
    select: documentSummary,
  });
  await auditOperation(tx, options.actor, companyId, 'preparar_comprobante', created.id);
  return created;
}

/** Prepara (una sola vez por venta o cuenta) el comprobante productivo. Idempotente. */
export async function prepareProductionDocument(companyId: string, source: FiscalSource, actor: OperationActor = FISCAL_SYSTEM_ACTOR) {
  requireFiscalProductionServer();
  const row = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM empresas WITH (UPDLOCK,HOLDLOCK) WHERE id=${companyId}`;
    const existing = await currentProductionDocument(tx, source);
    if (existing) {
      if (existing.companyId !== companyId) throw fail('Documento de otra empresa.', 'FORBIDDEN', 403);
      const { companyId: _c, sourceKey: _k, ...rest } = existing; return rest;
    }
    const { profile, version, enabledAt } = await activeProfile(tx, companyId);
    const request = await buildRequest(tx, companyId, source, profile, enabledAt);
    return createProductionDocument(tx, companyId, source, { key: sourceKey(source), request, profile, version, issuedAt: request.paidAt, actor });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
  return summarize(row);
}

/** Datos del cliente antes o después del cobro, mientras no exista el comprobante. */
export async function saveProductionIntent(companyId: string, input: ProductionIntent, actor: OperationActor) {
  requireFiscalProductionServer();
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM empresas WITH (UPDLOCK,HOLDLOCK) WHERE id=${companyId}`;
    const order = await tx.order.findFirst({ where: { id: input.orderId, companyId, isDeleted: false }, select: { status: true } });
    if (!order || order.status === 'anulado') throw fail('Venta no disponible.', 'FISCAL_SOURCE_INVALID');
    if (input.billId && !await tx.dinerBill.findFirst({ where: { id: input.billId, orderId: input.orderId, companyId } })) throw fail('Cuenta no disponible.', 'NOT_FOUND', 404);
    const source = { orderId: input.orderId, billId: input.billId };
    if (await currentProductionDocument(tx, source)) throw fail('El comprobante ya fue emitido; para cambiar sus datos use «Corregir comprobante».', 'FISCAL_SOURCE_EXISTS');
    const old = await tx.fiscalTestIntent.findUnique({ where: { sourceKey: intentKey(source) } });
    if ((old?.version ?? 0) !== input.expectedVersion) throw fail('Los datos cambiaron en otra terminal. Recargue antes de guardar.', 'VERSION_CONFLICT');
    const { expectedVersion: _v, ...fields } = input;
    const data = JSON.stringify(fields);
    const row = await tx.fiscalTestIntent.upsert({ where: { sourceKey: intentKey(source) }, create: { sourceKey: intentKey(source), companyId, orderId: input.orderId, billId: input.billId, data }, update: { data, version: { increment: 1 } } });
    await auditOperation(tx, actor, companyId, 'guardar_datos_comprobante', input.billId ?? input.orderId);
    return { ...fields, version: row.version };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/** Estado para la pantalla de cobro o ticket: datos guardados, comprobante y qué se emitiría. */
export async function productionSourceStatus(companyId: string, source: FiscalSource) {
  requireFiscalProductionServer();
  const order = await prisma.order.findFirst({ where: { id: source.orderId, companyId, isDeleted: false }, select: { status: true } });
  if (!order) throw fail('Venta no disponible.', 'NOT_FOUND', 404);
  const bill = source.billId ? await prisma.dinerBill.findFirst({ where: { id: source.billId, orderId: source.orderId, companyId }, select: { status: true, documentType: true, recipientName: true, recipientId: true } }) : null;
  if (source.billId && !bill) throw fail('Cuenta no disponible.', 'NOT_FOUND', 404);
  const [intent, current, profile] = await Promise.all([
    prisma.fiscalTestIntent.findUnique({ where: { sourceKey: intentKey(source) } }),
    currentProductionDocument(prisma, source),
    prisma.fiscalProductionProfile.findUnique({ where: { companyId }, select: { enabled: true } }),
  ]);
  const document = current && current.companyId === companyId ? (({ companyId: _c, sourceKey: _k, ...rest }) => rest)(current) : null;
  const creditNote = document ? await prisma.fiscalDocument.findFirst({ where: { referenceId: document.id, documentType: '07' }, select: documentSummary }) : null;
  const stored = intent ? JSON.parse(intent.data) as StoredIntent : null;
  return {
    enabled: !!profile?.enabled,
    paid: bill ? bill.status === 'pagada' : order.status === 'cobrado',
    intent: stored ? { ...stored, version: intent!.version } : null,
    expected: resolveRecipient(stored, bill),
    document: document ? summarize(document) : null,
    creditNote: creditNote ? summarize(creditNote) : null,
  };
}

export async function listProductionDocuments(companyId: string) {
  requireFiscalProductionServer();
  const rows = await prisma.fiscalDocument.findMany({ where: { companyId }, select: documentSummary, orderBy: { createdAt: 'desc' }, take: 200 });
  return rows.map(summarize);
}

async function candidateSources(companyId: string, enabledAt: Date, before: Date, take: number): Promise<(FiscalSource & { paidAt: Date })[]> {
  if (before < enabledAt) return [];
  const [orders, bills] = await Promise.all([
    prisma.order.findMany({ where: { companyId, status: 'cobrado', isDeleted: false, dinerBills: { none: {} }, closedUtc: { gte: enabledAt, lte: before }, productionFiscalDocuments: { none: {} } }, select: { id: true, closedUtc: true }, orderBy: { closedUtc: 'asc' }, take }),
    prisma.dinerBill.findMany({ where: { companyId, status: 'pagada', closedUtc: { gte: enabledAt, lte: before }, productionFiscalDocuments: { none: {} }, order: { isDeleted: false, status: { not: 'anulado' } } }, select: { id: true, orderId: true, closedUtc: true }, orderBy: { closedUtc: 'asc' }, take }),
  ]);
  return [...orders.map(o => ({ orderId: o.id, paidAt: o.closedUtc! })), ...bills.map(b => ({ orderId: b.orderId, billId: b.id, paidAt: b.closedUtc! }))]
    .sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime()).slice(0, take);
}

/** Cobros posteriores a la activación sin comprobante, con el motivo si no puede emitirse. */
export async function pendingProductionSources(companyId: string, now = new Date()) {
  requireFiscalProductionServer();
  const row = await prisma.fiscalProductionProfile.findUnique({ where: { companyId } });
  if (!row?.enabled || !row.enabledAt) return [];
  const profile = fiscalProductionProfileSchema.parse(JSON.parse(row.configuration));
  const candidates = await candidateSources(companyId, row.enabledAt, now, 100);
  const graceLimit = now.getTime() - emissionGraceMs();
  return Promise.all(candidates.map(async c => {
    let reason: { code: string; message: string } = c.paidAt.getTime() > graceLimit
      ? { code: 'WAITING', message: 'En espera: se emitirá automáticamente en unos minutos.' }
      : { code: 'QUEUED', message: 'Se emitirá en el siguiente ciclo.' };
    try { await buildRequest(prisma, companyId, c, profile, row.enabledAt!); }
    catch (e) { reason = { code: (e as AppError).code ?? 'ERROR', message: (e as Error).message }; }
    return { orderId: c.orderId, billId: c.billId ?? null, paidAt: c.paidAt, ...reason };
  }));
}

/** Un ciclo de emisión automática. Los errores de una venta no detienen a las demás. */
export async function runEmissionSweep(now = new Date(), perCompany = 25) {
  const result = { prepared: 0, pending: 0 };
  if (!isFiscalProductionServerEnabled()) return result;
  const profiles = await prisma.fiscalProductionProfile.findMany({ where: { enabled: true, enabledAt: { not: null } }, select: { companyId: true, enabledAt: true } });
  const before = new Date(now.getTime() - emissionGraceMs());
  for (const { companyId, enabledAt } of profiles) {
    // Ventana amplia: ventas bloqueadas (p. ej. sin DNI) no deben impedir emitir las siguientes.
    let prepared = 0;
    for (const source of await candidateSources(companyId, enabledAt!, before, 200)) {
      if (prepared >= perCompany) break;
      try { await prepareProductionDocument(companyId, { orderId: source.orderId, billId: source.billId }); prepared++; result.prepared++; }
      catch { result.pending++; }
    }
  }
  return result;
}

/** Ciclo en segundo plano del servidor; sin superposición y sin bloquear el apagado. */
export function startFiscalEmissionWorker(intervalMs = 30_000) {
  if (!isFiscalProductionServerEnabled()) return () => {};
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    // Preparar → firmar → enviar (F3/F4). Import dinámico: el servicio de envío depende de este módulo.
    runEmissionSweep()
      .catch(() => console.error('Emisión automática: ciclo fallido; se reintentará.'))
      .then(() => import('./fiscal-sunat.service.js'))
      .then(m => m?.runDeliverySweep())
      .catch(() => console.error('Envío a SUNAT: ciclo fallido; se reintentará.'))
      .finally(() => { running = false; });
  }, intervalMs);
  timer.unref();
  console.log('🧾 Emisión automática de comprobantes activa.');
  return () => clearInterval(timer);
}
