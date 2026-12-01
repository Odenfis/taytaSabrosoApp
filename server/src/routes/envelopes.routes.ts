import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../lib/auth.js';
import { enforceRoutePermission } from '../lib/route-permissions.js';
import { canAccessCompany } from '../lib/permissions.js';
import { operationActor } from '../lib/operation-audit.js';
import { AppError, plain } from '../lib/utils.js';
import { prisma } from '../lib/prisma.js';
import {
  opening,
  transfer,
  edit,
  envelopeSummary,
  saveMovement,
  editEnvelope,
} from '../services/envelopes.service.js';
const router = Router();
router.use(requireAuth, enforceRoutePermission('envelopes'));
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const company = z.string().min(1).max(36).parse(req.query.companyId);
  if (!canAccessCompany(req.auth!.user, company))
    throw new AppError('Empresa no autorizada.', 403, 'FORBIDDEN');
  if (req.offline || req.get('x-offline-replay') === '1' || req.body?.__proof)
    throw new AppError('Los sobres requieren conexión.', 409, 'ONLINE_ONLY');
  next();
});
router.get('/summary', async (req, res) => {
  res.json(await envelopeSummary(String(req.query.companyId)));
});
router.post('/open', async (req, res) => {
  res.json(await saveMovement(String(req.query.companyId), operationActor(req), opening.parse(req.body)));
});
router.post('/transfer', async (req, res) => {
  res.json(await saveMovement(String(req.query.companyId), operationActor(req), transfer.parse(req.body)));
});
router.patch('/:id', async (req, res) => {
  await editEnvelope(
    String(req.query.companyId),
    z.uuid().parse(req.params.id),
    edit.parse(req.body),
    operationActor(req),
  );
  res.json({ ok: true });
});
router.get('/history', async (req, res) => {
  const q = z
    .object({
      id: z.uuid().optional(),
      date: z.iso.date().optional(),
      kind: z.enum(['Apertura', 'Entre sobres', 'Caja a sobre', 'Sobre a caja']).optional(),
      skip: z.coerce.number().int().nonnegative().default(0),
    })
    .parse(req.query);
  const from = q.date ? new Date(q.date + 'T00:00:00-05:00') : null;
  res.json(
    plain(
      await prisma.envelopeMovement.findMany({
        where: {
          companyId: String(req.query.companyId),
          kind: q.kind,
          ...(q.id && { OR: [{ sourceId: q.id }, { targetId: q.id }] }),
          ...(from && { createdAt: { gte: from, lt: new Date(from.getTime() + 86400000) } }),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: q.skip,
        take: 50,
      }),
    ),
  );
});
export default router;
