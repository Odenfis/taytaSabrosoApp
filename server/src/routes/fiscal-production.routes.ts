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
router.get('/status', async (req, res, next) => { try { res.json(await fiscalProductionStatus(String(req.query.companyId))); } catch (e) { next(e); } });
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
router.get('/pending', async (req, res, next) => { try { res.json(await pendingProductionSources(String(req.query.companyId))); } catch (e) { next(e); } });
export default router;
