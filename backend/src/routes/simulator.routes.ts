import { Router } from 'express';
import { z } from 'zod';
import { historicalSimulatorService } from '../services/historicalSimulator.service.js';
import { getAuthenticatedUserId, requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';

export const simulatorRouter = Router();

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

const sellSimSchema = z.object({
  portfolioId: z.string().uuid(),
  stockId: z.string().uuid(),
  saleDate: dateSchema,
  quantity: z.coerce.number().positive().optional(),
  costBasisMethod: z.enum(['FIFO', 'WEIGHTED_AVERAGE']).optional().default('FIFO'),
  saveRun: z.boolean().optional().default(true),
});

const portfolioSimSchema = z.object({
  portfolioId: z.string().uuid(),
  saleDate: dateSchema,
  costBasisMethod: z.enum(['FIFO', 'WEIGHTED_AVERAGE']).optional().default('FIFO'),
  saveRun: z.boolean().optional().default(true),
});

simulatorRouter.post('/sell', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const body = sellSimSchema.parse(req.body);
    const result = await historicalSimulatorService.simulateStockSale(userId, body);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

simulatorRouter.post('/portfolio', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const body = portfolioSimSchema.parse(req.body);
    const result = await historicalSimulatorService.simulatePortfolioSale(userId, body);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

simulatorRouter.get('/history', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const portfolioId = req.query.portfolioId
      ? z.string().uuid().parse(req.query.portfolioId)
      : undefined;
    const limit = req.query.limit ? z.coerce.number().int().min(1).max(50).parse(req.query.limit) : 20;
    const runs = await historicalSimulatorService.getSimulationHistory(userId, portfolioId, limit);
    res.json({ runs });
  } catch (err) {
    next(err);
  }
});
