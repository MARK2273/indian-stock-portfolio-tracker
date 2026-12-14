import { Router } from 'express';
import { z } from 'zod';
import { transactionService } from '../services/transaction.service.js';
import { getAuthenticatedUserId, requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';

export const transactionRouter = Router();

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

const createPurchaseSchema = z.object({
  portfolioId: z.string().uuid(),
  stockId: z.string().uuid(),
  purchaseDate: dateSchema,
  quantity: z.coerce.number().positive().max(100_000_000),
  pricePerShare: z.coerce.number().positive().max(10_000_000),
  charges: z.coerce.number().min(0).max(10_000_000).optional().default(0),
  notes: z.string().max(500).optional(),
});

const updatePurchaseSchema = z.object({
  purchaseDate: dateSchema.optional(),
  quantity: z.coerce.number().positive().max(100_000_000).optional(),
  pricePerShare: z.coerce.number().positive().max(10_000_000).optional(),
  charges: z.coerce.number().min(0).max(10_000_000).optional(),
  notes: z.string().max(500).nullable().optional(),
});

const createSaleSchema = z.object({
  portfolioId: z.string().uuid(),
  stockId: z.string().uuid(),
  saleDate: dateSchema,
  quantity: z.coerce.number().positive().max(100_000_000),
  pricePerShare: z.coerce.number().positive().max(10_000_000),
  charges: z.coerce.number().min(0).max(10_000_000).optional().default(0),
  notes: z.string().max(500).optional(),
});

const listQuerySchema = z.object({
  portfolioId: z.string().uuid().optional(),
  stockId: z.string().uuid().optional(),
});

transactionRouter.get('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const query = listQuerySchema.parse(req.query);
    const result = await transactionService.listTransactions(
      userId,
      query.portfolioId,
      query.stockId,
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

transactionRouter.post('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const body = createPurchaseSchema.parse(req.body);
    const result = await transactionService.createPurchase(userId, body);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

transactionRouter.put('/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const transactionId = z.string().uuid().parse(req.params.id);
    const body = updatePurchaseSchema.parse(req.body);
    const updated = await transactionService.updatePurchase(userId, transactionId, body);
    res.json({ transaction: updated });
  } catch (err) {
    next(err);
  }
});

transactionRouter.delete('/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const transactionId = z.string().uuid().parse(req.params.id);
    const result = await transactionService.deletePurchase(userId, transactionId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

transactionRouter.post('/sales', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const body = createSaleSchema.parse(req.body);
    const sale = await transactionService.createRecordedSale(userId, body);
    res.status(201).json({ sale });
  } catch (err) {
    next(err);
  }
});

transactionRouter.delete('/sales/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = getAuthenticatedUserId(req);
    const saleId = z.string().uuid().parse(req.params.id);
    const result = await transactionService.deleteRecordedSale(userId, saleId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});
