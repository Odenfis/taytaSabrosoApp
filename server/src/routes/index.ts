import { Router } from 'express';
import authRoutes from './auth.routes.js';
import catalogsRoutes from './catalogs.routes.js';
import operationsRoutes from './operations.routes.js';
import reportsRoutes from './reports.routes.js';
import syncRoutes from './sync.routes.js';
import usersRoutes from './users.routes.js';
import fiscalRoutes from './fiscal.routes.js';
import fiscalProductionRoutes from './fiscal-production.routes.js';
import documentRoutes from './documents.routes.js';

import transformationRoutes from './transformations.routes.js';
import envelopes from './envelopes.routes.js';
const router = Router();
router.use('/envelopes',envelopes);
router.use('/transformations', transformationRoutes);

router.use('/auth', authRoutes);
router.use('/catalogs', catalogsRoutes);
router.use('/operations', operationsRoutes);
router.use('/sync', syncRoutes);
router.use('/users', usersRoutes);
router.use('/fiscal', fiscalRoutes);
router.use('/fiscal-production', fiscalProductionRoutes);
router.use('/documents', documentRoutes);
router.use(reportsRoutes);

export default router;
