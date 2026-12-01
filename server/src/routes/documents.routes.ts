import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requirePermission } from '../lib/auth.js';
import { lookupDni } from '../services/document-lookup.service.js';

const router = Router();
router.use(requireAuth, requirePermission('cash.manual'));
router.post('/dni', async (req, res, next) => {
  try {
    const { dni } = z.object({ dni: z.string().regex(/^\d{8}$/) }).parse(req.body);
    res.set('Cache-Control', 'no-store').json(await lookupDni(dni));
  } catch (error) { next(error); }
});
export default router;
