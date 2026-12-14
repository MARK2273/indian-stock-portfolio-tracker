import { Router } from 'express';
import { z } from 'zod';
import { historicalPriceService } from '../services/historicalPrice.service.js';
import { syncService } from '../services/sync.service.js';
import { getAuthenticatedUserId, requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';

export const marketDataRouter = Router();

const historyQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const syncBodySchema = z.object({
  stockId: z.string().uuid().optional(),
  portfolioId: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  forceRefresh: z.boolean().optional().default(false),
});

marketDataRouter.get('/sync-status', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const portfolioId = req.query.portfolioId
      ? z.string().uuid().parse(req.query.portfolioId)
      : undefined;
    const status = await syncService.getSyncStatus(userId, portfolioId);
    res.json(status);
  } catch (err) {
    next(err);
  }
});

marketDataRouter.get('/:stockId/history', requireAuth, async (req, res, next) => {
  try {
    const stockId = z.string().uuid().parse(req.params.stockId);
    const query = historyQuerySchema.parse(req.query);
    const result = await historicalPriceService.getHistoricalBars(stockId, query.from, query.to);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

marketDataRouter.post('/sync', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const body = syncBodySchema.parse(req.body ?? {});

    if (body.stockId) {
      const result = await historicalPriceService.syncStockHistory(body.stockId, {
        from: body.from,
        forceRefresh: body.forceRefresh,
      });
      res.json({ synced: [result], errors: [] });
      return;
    }

    const batch = await syncService.syncPortfolioStocks(
      userId,
      body.portfolioId,
      body.forceRefresh,
    );
    res.json(batch);
  } catch (err) {
    next(err);
  }
});
