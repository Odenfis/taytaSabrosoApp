import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requirePermission } from '../lib/auth.js';
import { getCompanyAnalysis, getReportSummary } from '../services/analytics.service.js';
import { reportCompany } from '../lib/report-access.js';
import { prisma } from '../lib/prisma.js';
import { toNum } from '../lib/utils.js';

const router = Router();
router.use('/reports', requireAuth, requirePermission('reports.financial'));

router.get('/reports/employee-advances', async (req, res, next) => {
  try {
    const q = z.object({ companyId: z.string().default('all'), dni: z.string().regex(/^\d{8}$/), from: z.string().date().optional(), to: z.string().date().optional() }).refine(q => !q.from || !q.to || q.from <= q.to, { message: 'El rango de fechas no es válido.' }).parse(req.query);
    const companyId = reportCompany(req.auth!.user, q.companyId);
    const start = q.from ? new Date(`${q.from}T00:00:00-05:00`) : undefined;
    const end = q.to ? new Date(new Date(`${q.to}T00:00:00-05:00`).getTime() + 86400000) : undefined;
    const rows = await prisma.transaction.findMany({
      where: { type: 'Adelanto a trabajador', isIncome: false, isDeleted: false, employeeDni: q.dni, ...(companyId === 'all' ? {} : { companyId }), ...(start || end ? { timestamp: { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) } } : {}) },
      orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
      select: { id: true, companyId: true, timestamp: true, employeeDni: true, employeeName: true, employeeNameSource: true, amount: true, bankAccountAlias: true, referenceNumber: true, description: true },
    });
    res.set('Cache-Control', 'no-store').json({ total: rows.reduce((sum, row) => sum + Math.round(toNum(row.amount) * 100), 0) / 100, rows: rows.map(row => ({ ...row, amount: toNum(row.amount) })) });
  } catch (err) { next(err); }
});

router.get('/reports/ratios', async (req, res, next) => {
  try {
    const q = z
      .object({ companyId: z.string().optional().default('all') })
      .parse(req.query);
    const user = req.auth!.user;
    res.json(await getCompanyAnalysis(reportCompany(user, q.companyId), !!(user.companyId || user.assignedCompanyId)));
  } catch (err) {
    next(err);
  }
});

router.get('/reports/summary', async (req, res, next) => {
  try {
    const q = z
      .object({ companyId: z.string().optional().default('all') })
      .parse(req.query);
    const user = req.auth!.user;
    res.json(await getReportSummary(reportCompany(user, q.companyId), !user.companyId && !user.assignedCompanyId));
  } catch (err) {
    next(err);
  }
});

export default router;
