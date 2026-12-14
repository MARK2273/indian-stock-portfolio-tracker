import { Router } from 'express';
import { z } from 'zod';
import { portfolioService } from '../services/portfolio.service.js';
import { getAuthenticatedUserId, requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';

export const portfolioRouter = Router();

const createPortfolioSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(300).optional(),
});

const summaryQuerySchema = z.object({
  method: z.enum(['FIFO', 'WEIGHTED_AVERAGE']).optional().default('FIFO'),
});

portfolioRouter.get('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const portfolios = await portfolioService.listPortfolios(userId);
    res.json({ portfolios });
  } catch (err) {
    next(err);
  }
});

portfolioRouter.post('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const body = createPortfolioSchema.parse(req.body);
    const portfolio = await portfolioService.createPortfolio(userId, body.name, body.description);
    res.status(201).json({ portfolio });
  } catch (err) {
    next(err);
  }
});

portfolioRouter.get('/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const portfolioId = z.string().uuid().parse(req.params.id);
    const portfolio = await portfolioService.getPortfolioOwnedByUser(portfolioId, userId);
    res.json({ portfolio });
  } catch (err) {
    next(err);
  }
});

portfolioRouter.get('/:id/summary', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const portfolioId = z.string().uuid().parse(req.params.id);
    const { method } = summaryQuerySchema.parse(req.query);
    const summary = await portfolioService.getPortfolioSummary(portfolioId, userId, method);
    res.json(summary);
  } catch (err) {
    next(err);
  }
});
