import { Router } from 'express';
import { z } from 'zod';
import { performanceService } from '../services/performance.service.js';
import { getAuthenticatedUserId, requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';

export const performanceRouter = Router();

const overviewQuerySchema = z.object({
  portfolioId: z.string().uuid(),
});

const timelineQuerySchema = z.object({
  portfolioId: z.string().uuid(),
  range: z.enum(['1M', '3M', '6M', '1Y', '3Y', '5Y', 'ALL', 'CUSTOM']).optional().default('1Y'),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  method: z.enum(['FIFO', 'WEIGHTED_AVERAGE']).optional().default('FIFO'),
});

const valuationQuerySchema = z.object({
  portfolioId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  method: z.enum(['FIFO', 'WEIGHTED_AVERAGE']).optional().default('FIFO'),
});

performanceRouter.get('/overview', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const { portfolioId } = overviewQuerySchema.parse(req.query);
    const result = await performanceService.getPerformanceOverview(userId, portfolioId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

performanceRouter.get('/timeline', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const query = timelineQuerySchema.parse(req.query);
    const result = await performanceService.getPerformanceTimeline(userId, query.portfolioId, {
      range: query.range,
      from: query.from,
      to: query.to,
      costBasisMethod: query.method,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

performanceRouter.get('/valuation', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const query = valuationQuerySchema.parse(req.query);
    const result = await performanceService.getPortfolioValuationOnDate(
      userId,
      query.portfolioId,
      query.date,
      query.method,
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});
