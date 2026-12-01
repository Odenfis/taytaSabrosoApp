import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../lib/auth.js';
import { enforceRoutePermission } from '../lib/route-permissions.js';
import { canAccessCompany } from '../lib/permissions.js';
import { operationActor } from '../lib/operation-audit.js';
import { AppError } from '../lib/utils.js';
import {
  fiscalProductionProfileSchema, fiscalProductionStatus, getFiscalProductionProfile,
  requireFiscalProductionServer, saveFiscalProductionProfile, setFiscalProductionEnabled,
} from '../services/fiscal-production.service.js';
import {
  listProductionDocuments, pendingProductionSources, prepareProductionDocument, productionIntentSchema,
  productionSourceStatus, saveProductionIntent,
} from '../services/fiscal-emission.service.js';
import { correctionSchema, correctProductionDocument, creditNoteSchema, prepareProductionCreditNote } from '../services/fiscal-credit.service.js';
import { deliverProductionDocument, deliveryStatus, retryProductionDocument } from '../services/fiscal-sunat.service.js';
import { fiscalTarget } from '../lib/fiscal-credentials.js';
import { fiscalPdf } from '../lib/fiscal-representation.js';
import type { FiscalSnapshot } from '../lib/fiscal-artifacts.js';
import { prisma } from '../lib/prisma.js';
const sourceQuery = z.object({ orderId: z.string().min(1).max(36), billId: z.string().min(1).max(36).optional() });

/** Emisión real ante SUNAT. Separada de /fiscal (pruebas) y apagada salvo FISCAL_PROD_ENABLED=true. */
const router = Router();
router.use(requireAuth, enforceRoutePermission('fiscal-production'));
router.use((req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    const companyId = z.string().min(1).max(36).parse(req.query.companyId);
    if (!canAccessCompany(req.auth!.user, companyId)) throw new AppError('Empresa no autorizada.', 403, 'FORBIDDEN');
    if (req.offline || req.get('x-offline-replay') === '1' || req.body?.__proof) throw new AppError('La facturación electrónica requiere conexión.', 409, 'ONLINE_ONLY');
    next();
  } catch (e) { next(e); }
});
router.get('/status', async (req, res, next) => { try { res.json({ ...await fiscalProductionStatus(String(req.query.companyId)), target: fiscalTarget() }); } catch (e) { next(e); } });
router.use((_req, _res, next) => { try { requireFiscalProductionServer(); next(); } catch (e) { next(e); } });
router.get('/profile', async (req, res, next) => { try { res.json(await getFiscalProductionProfile(String(req.query.companyId))); } catch (e) { next(e); } });
router.patch('/profile', async (req, res, next) => {
  try {
    const body = z.object({ profile: fiscalProductionProfileSchema, expectedVersion: z.number().int().nonnegative() }).strict().parse(req.body);
    res.json(await saveFiscalProductionProfile(String(req.query.companyId), body.profile, body.expectedVersion, operationActor(req)));
  } catch (e) { next(e); }
});
router.post('/enabled', async (req, res, next) => {
  try {
    const body = z.object({ enabled: z.boolean(), expectedVersion: z.number().int().nonnegative() }).strict().parse(req.body);
    res.json(await setFiscalProductionEnabled(String(req.query.companyId), body.enabled, body.expectedVersion, operationActor(req)));
  } catch (e) { next(e); }
});
router.get('/source', async (req, res, next) => { try { const q = sourceQuery.parse({ orderId: req.query.orderId, billId: req.query.billId }); res.json(await productionSourceStatus(String(req.query.companyId), q)); } catch (e) { next(e); } });
router.patch('/intent', async (req, res, next) => { try { res.json(await saveProductionIntent(String(req.query.companyId), productionIntentSchema.parse(req.body), operationActor(req))); } catch (e) { next(e); } });
router.get('/documents', async (req, res, next) => { try { res.json(await listProductionDocuments(String(req.query.companyId))); } catch (e) { next(e); } });
router.post('/documents', async (req, res, next) => { try { res.status(201).json(await prepareProductionDocument(String(req.query.companyId), sourceQuery.strict().parse(req.body), operationActor(req))); } catch (e) { next(e); } });
const documentId = (value: unknown) => z.string().uuid().parse(value);
router.post('/documents/:id/credit-note', async (req, res, next) => { try { res.status(201).json(await prepareProductionCreditNote(String(req.query.companyId), documentId(req.params.id), creditNoteSchema.parse(req.body), operationActor(req))); } catch (e) { next(e); } });
router.post('/documents/:id/correction', async (req, res, next) => { try { res.status(201).json(await correctProductionDocument(String(req.query.companyId), documentId(req.params.id), correctionSchema.parse(req.body), operationActor(req))); } catch (e) { next(e); } });
router.get('/delivery', async (req, res, next) => { try { res.json(await deliveryStatus(String(req.query.companyId))); } catch (e) { next(e); } });
router.post('/documents/:id/deliver', async (req, res, next) => { try { res.json(await deliverProductionDocument(String(req.query.companyId), documentId(req.params.id), { actor: operationActor(req) })); } catch (e) { next(e); } });
router.post('/documents/:id/retry', async (req, res, next) => { try { res.json(await retryProductionDocument(String(req.query.companyId), documentId(req.params.id), operationActor(req))); } catch (e) { next(e); } });
const fileFormat = z.enum(['ticket', 'a4', 'xml', 'cdr']);
router.get('/documents/:id/file', async (req, res, next) => {
  try {
    const format = fileFormat.parse(req.query.format);
    const row = await prisma.fiscalDocument.findFirst({ where: { id: documentId(req.params.id), companyId: String(req.query.companyId) }, select: { number: true, state: true, snapshot: true, signedXml: true, digestValue: true, cdr: true } });
    if (!row) throw new AppError('Comprobante no encontrado.', 404, 'NOT_FOUND');
    const snapshot = JSON.parse(row.snapshot) as FiscalSnapshot;
    if (format !== 'cdr' && !row.signedXml) throw new AppError('El comprobante aún no está firmado.', 409, 'FISCAL_SIGNATURE_REQUIRED');
    if (format === 'cdr' && !row.cdr?.length) throw new AppError('SUNAT aún no entregó la constancia (CDR).', 409, 'FISCAL_CDR_REQUIRED');
    // En beta el documento no tiene validez: se imprime con la marca de prueba.
    const beta = fiscalTarget() !== 'production';
    const name = `${snapshot.emitter.ruc}-${snapshot.documentType}-${row.number}`;
    const file = format === 'xml' ? Buffer.from(row.signedXml!) : format === 'cdr' ? Buffer.from(row.cdr!)
      : await fiscalPdf(beta ? { ...snapshot, mode: 'test' } : snapshot, format, { state: beta ? row.state : undefined, digest: row.digestValue ?? undefined });
    res.json({ filename: `${beta ? 'BETA-' : ''}${format === 'cdr' ? 'R-' : ''}${name}${format === 'ticket' ? '-ticket' : ''}.${format === 'xml' ? 'xml' : format === 'cdr' ? 'zip' : 'pdf'}`, mime: format === 'xml' ? 'application/xml' : format === 'cdr' ? 'application/zip' : 'application/pdf', base64: file.toString('base64'), beta });
  } catch (e) { next(e); }
});
router.get('/pending', async (req, res, next) => { try { res.json(await pendingProductionSources(String(req.query.companyId))); } catch (e) { next(e); } });
export default router;
