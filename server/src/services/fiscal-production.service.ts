import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/utils.js';
import { auditOperation, type OperationActor } from '../lib/operation-audit.js';
import { limaDateTime } from '../lib/fiscal-text.js';

/**
 * Configuración de emisión real ante SUNAT (SEE-Del Contribuyente).
 * Doble interruptor: FISCAL_PROD_ENABLED en el servidor y `enabled` por empresa (apagado por defecto).
 * Credenciales (certificado, usuario SOL) nunca se guardan aquí.
 */
export function isFiscalProductionServerEnabled() { return process.env.FISCAL_PROD_ENABLED === 'true'; }
export function requireFiscalProductionServer() {
  if (!isFiscalProductionServerEnabled()) throw new AppError('Facturación electrónica de producción deshabilitada en este servidor.', 409, 'FISCAL_PRODUCTION_DISABLED');
}

const MAX_NUMBER = 99_999_999;
const series = (prefix: 'F' | 'B') => z.string().regex(prefix === 'F' ? /^F[A-Z0-9]{3}$/ : /^B[A-Z0-9]{3}$/);
const firstNumber = z.number().int().min(1).max(MAX_NUMBER);
export const fiscalProductionProfileSchema = z.object({
  mode: z.literal('production'),
  ruc: z.string().regex(/^\d{11}$/), name: z.string().trim().min(1).max(200),
  tradeName: z.string().trim().min(1).max(100), phone: z.string().trim().max(30).optional(),
  address: z.string().trim().min(1).max(200), ubigeo: z.string().regex(/^\d{6}$/), establishment: z.string().regex(/^\d{4}$/),
  invoiceSeries: series('F'), receiptSeries: series('B'),
  invoiceCreditSeries: series('F'), receiptCreditSeries: series('B'),
  firstNumbers: z.object({ invoice: firstNumber, receipt: firstNumber, invoiceCredit: firstNumber, receiptCredit: firstNumber }).strict(),
  rateBasisPoints: z.number().int().min(1).max(10000), effectiveFrom: z.string().date(), effectiveTo: z.string().date(),
  signatureAlgorithm: z.enum(['rsa-sha256', 'rsa-sha1']).default('rsa-sha256'),
}).strict()
  .refine(p => p.effectiveTo >= p.effectiveFrom, 'Vigencia inválida.')
  .refine(p => new Set([p.invoiceSeries, p.receiptSeries, p.invoiceCreditSeries, p.receiptCreditSeries]).size === 4, 'Cada tipo de comprobante requiere una serie distinta.');
export type FiscalProductionProfileInput = z.infer<typeof fiscalProductionProfileSchema>;
export type FiscalProductionKind = keyof FiscalProductionProfileInput['firstNumbers'];

const SERIES_FIELD: Record<FiscalProductionKind, 'invoiceSeries' | 'receiptSeries' | 'invoiceCreditSeries' | 'receiptCreditSeries'> = {
  invoice: 'invoiceSeries', receipt: 'receiptSeries', invoiceCredit: 'invoiceCreditSeries', receiptCredit: 'receiptCreditSeries',
};
/** Campos que identifican la numeración ya usada: no cambian después del primer comprobante. */
const LOCKED_FIELDS = ['ruc', 'establishment', 'invoiceSeries', 'receiptSeries', 'invoiceCreditSeries', 'receiptCreditSeries', 'firstNumbers'] as const;

type Tx = Prisma.TransactionClient;
const lockCompany = (tx: Tx, companyId: string) => tx.$queryRaw`SELECT id FROM empresas WITH (UPDLOCK,HOLDLOCK) WHERE id=${companyId}`;
const sequenceEntity = (serie: string) => `fiscal:${serie}`;

export async function getFiscalProductionProfile(companyId: string) {
  const [row, issued] = await Promise.all([
    prisma.fiscalProductionProfile.findUnique({ where: { companyId } }),
    prisma.fiscalDocument.count({ where: { companyId } }),
  ]);
  if (!row) return { profile: null, version: 0, enabled: false, documentsIssued: issued };
  return { profile: fiscalProductionProfileSchema.parse(JSON.parse(row.configuration)), version: row.version, enabled: row.enabled, documentsIssued: issued };
}

export async function fiscalProductionStatus(companyId: string) {
  const serverEnabled = isFiscalProductionServerEnabled();
  if (!serverEnabled) return { serverEnabled, companyEnabled: false, configured: false };
  const row = await prisma.fiscalProductionProfile.findUnique({ where: { companyId }, select: { enabled: true } });
  return { serverEnabled, companyEnabled: !!row?.enabled, configured: !!row };
}

export async function saveFiscalProductionProfile(companyId: string, input: FiscalProductionProfileInput, expectedVersion: number, actor: OperationActor) {
  requireFiscalProductionServer();
  return prisma.$transaction(async tx => {
    await lockCompany(tx, companyId);
    const company = await tx.company.findUnique({ where: { id: companyId }, select: { ruc: true } });
    if (!company) throw new AppError('Empresa no encontrada.', 404, 'NOT_FOUND');
    if (company.ruc !== input.ruc) throw new AppError('El RUC no coincide con el registrado para esta empresa.', 409, 'FISCAL_RUC_MISMATCH');
    const old = await tx.fiscalProductionProfile.findUnique({ where: { companyId } });
    if ((old?.version ?? 0) !== expectedVersion) throw new AppError('La configuración cambió. Actualice.', 409, 'VERSION_CONFLICT');
    if (old && await tx.fiscalDocument.count({ where: { companyId } })) {
      const previous = fiscalProductionProfileSchema.parse(JSON.parse(old.configuration));
      const changed = LOCKED_FIELDS.filter(field => JSON.stringify(previous[field]) !== JSON.stringify(input[field]));
      if (changed.length) throw new AppError('RUC, establecimiento, series y correlativos iniciales no cambian después de emitir.', 409, 'FISCAL_PROFILE_LOCKED');
    }
    const configuration = JSON.stringify(input);
    const row = await tx.fiscalProductionProfile.upsert({ where: { companyId }, create: { companyId, configuration }, update: { configuration, version: { increment: 1 } } });
    await auditOperation(tx, actor, companyId, 'configurar_fiscal_produccion', companyId);
    return { profile: input, version: row.version, enabled: row.enabled };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function setFiscalProductionEnabled(companyId: string, enabled: boolean, expectedVersion: number, actor: OperationActor) {
  requireFiscalProductionServer();
  return prisma.$transaction(async tx => {
    await lockCompany(tx, companyId);
    const row = await tx.fiscalProductionProfile.findUnique({ where: { companyId } });
    if (!row) throw new AppError('Configure el emisor antes de activar.', 409, 'FISCAL_PROFILE_REQUIRED');
    if (row.version !== expectedVersion) throw new AppError('La configuración cambió. Actualice.', 409, 'VERSION_CONFLICT');
    if (enabled) {
      const profile = fiscalProductionProfileSchema.parse(JSON.parse(row.configuration));
      const { date } = limaDateTime();
      if (date < profile.effectiveFrom || date > profile.effectiveTo) throw new AppError('La tasa configurada no está vigente hoy.', 409, 'FISCAL_PROFILE_EXPIRED');
    }
    if (row.enabled === enabled) return { enabled, version: row.version };
    const updated = await tx.fiscalProductionProfile.update({ where: { companyId }, data: { enabled, ...(enabled ? { enabledAt: new Date() } : {}), version: { increment: 1 } } });
    await auditOperation(tx, actor, companyId, enabled ? 'activar_fiscal_produccion' : 'desactivar_fiscal_produccion', companyId);
    return { enabled: updated.enabled, version: updated.version };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/**
 * Reserva el siguiente correlativo de la serie. Llamar dentro de una transacción
 * que ya tenga el bloqueo de la empresa; el primer uso arranca en `firstNumbers`.
 */
export async function reserveFiscalProductionNumber(tx: Tx, companyId: string, profile: FiscalProductionProfileInput, kind: FiscalProductionKind) {
  const serie = profile[SERIES_FIELD[kind]];
  const sequence = await tx.numberingSequence.upsert({
    where: { companyId_entity: { companyId, entity: sequenceEntity(serie) } },
    create: { companyId, entity: sequenceEntity(serie), lastNumber: profile.firstNumbers[kind] },
    update: { lastNumber: { increment: 1 } },
  });
  if (sequence.lastNumber > MAX_NUMBER) throw new AppError(`La serie ${serie} alcanzó el correlativo máximo.`, 409, 'FISCAL_SERIES_EXHAUSTED');
  return `${serie}-${sequence.lastNumber}`;
}
