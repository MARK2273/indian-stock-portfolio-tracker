import { Router } from 'express';
import { Exchange } from '@prisma/client';
import { z } from 'zod';
import { stockService } from '../services/stock.service.js';
import { requireAuth } from '../middleware/auth.js';

export const stockRouter = Router();

const listQuerySchema = z.object({
  q: z.string().optional().default(''),
  exchange: z.enum(['NSE', 'BSE']).optional(),
  series: z.string().max(10).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(10).max(200).optional().default(50),
  sortBy: z.enum(['symbol', 'companyName', 'exchange', 'latestTradingDate']).optional().default('symbol'),
  sortOrder: z.enum(['asc', 'desc']).optional().default('asc'),
});

const searchQuerySchema = z.object({
  q: z.string().optional().default(''),
  exchange: z.enum(['NSE', 'BSE']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
});

stockRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const parsed = listQuerySchema.parse(req.query);
    const data = await stockService.listAllStocks({
      q: parsed.q,
      exchange: parsed.exchange ? (parsed.exchange as Exchange) : undefined,
      series: parsed.series || undefined,
      page: parsed.page,
      pageSize: parsed.pageSize,
      sortBy: parsed.sortBy,
      sortOrder: parsed.sortOrder,
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

stockRouter.get('/search', requireAuth, async (req, res, next) => {
  try {
    const parsed = searchQuerySchema.parse(req.query);
    const data = await stockService.searchStocks(
      parsed.q,
      parsed.exchange ? (parsed.exchange as Exchange) : undefined,
      parsed.limit,
    );
    res.json(data);
  } catch (err) {
    next(err);
  }
});

stockRouter.post('/catalog/refresh', requireAuth, async (_req, res, next) => {
  try {
    const result = await stockService.refreshStockCatalogFromMarketSnapshots();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

stockRouter.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const stockId = z.string().uuid().parse(req.params.id);
    const detail = await stockService.getStockDetail(stockId);
    res.json(detail);
  } catch (err) {
    next(err);
  }
});
