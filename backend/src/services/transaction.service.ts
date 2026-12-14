import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { formatDateStr, isAfterIstToday, toUtcDate } from '../lib/dates.js';
import { computeLotLedger } from '../lib/lotEngine.js';
import { portfolioService } from './portfolio.service.js';
import { historicalPriceService } from './historicalPrice.service.js';
import { logger } from '../lib/logger.js';

export interface CreatePurchaseInput {
  portfolioId: string;
  stockId: string;
  purchaseDate: string;
  quantity: number;
  pricePerShare: number;
  charges?: number;
  notes?: string;
}

export interface UpdatePurchaseInput {
  purchaseDate?: string;
  quantity?: number;
  pricePerShare?: number;
  charges?: number;
  notes?: string | null;
}

export interface CreateSaleInput {
  portfolioId: string;
  stockId: string;
  saleDate: string;
  quantity: number;
  pricePerShare: number;
  charges?: number;
  notes?: string;
}

export const transactionService = {
  async listTransactions(userId: string, portfolioId?: string, stockId?: string) {
    const portfolios = await prisma.portfolio.findMany({
      where: { userId, ...(portfolioId ? { id: portfolioId } : {}) },
      select: { id: true },
    });
    const portfolioIds = portfolios.map((p) => p.id);
    if (portfolioIds.length === 0) {
      return { purchases: [], sales: [] };
    }

    const [purchases, sales] = await Promise.all([
      prisma.purchaseTransaction.findMany({
        where: {
          portfolioId: { in: portfolioIds },
          ...(stockId ? { stockId } : {}),
        },
        include: { stock: true, portfolio: { select: { id: true, name: true } } },
        orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }],
      }),
      prisma.saleTransaction.findMany({
        where: {
          portfolioId: { in: portfolioIds },
          ...(stockId ? { stockId } : {}),
        },
        include: { stock: true, portfolio: { select: { id: true, name: true } } },
        orderBy: [{ saleDate: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);

    return {
      purchases: purchases.map((p) => ({
        id: p.id,
        portfolioId: p.portfolioId,
        portfolioName: p.portfolio.name,
        stockId: p.stockId,
        stock: {
          id: p.stock.id,
          companyName: p.stock.companyName,
          symbol: p.stock.symbol,
          exchange: p.stock.exchange,
          isin: p.stock.isin,
        },
        purchaseDate: formatDateStr(p.purchaseDate),
        quantity: Number(p.quantity),
        pricePerShare: Number(p.pricePerShare),
        charges: Number(p.charges),
        totalAmount: Number(p.quantity) * Number(p.pricePerShare) + Number(p.charges),
        notes: p.notes,
        dataClassification: 'ACTUAL_RECORDED_TRANSACTION' as const,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      })),
      sales: sales.map((s) => ({
        id: s.id,
        portfolioId: s.portfolioId,
        portfolioName: s.portfolio.name,
        stockId: s.stockId,
        stock: {
          id: s.stock.id,
          companyName: s.stock.companyName,
          symbol: s.stock.symbol,
          exchange: s.stock.exchange,
          isin: s.stock.isin,
        },
        saleDate: formatDateStr(s.saleDate),
        quantity: Number(s.quantity),
        pricePerShare: Number(s.pricePerShare),
        charges: Number(s.charges),
        totalProceeds: Number(s.quantity) * Number(s.pricePerShare) - Number(s.charges),
        notes: s.notes,
        dataClassification: 'ACTUAL_RECORDED_TRANSACTION' as const,
        createdAt: s.createdAt.toISOString(),
      })),
    };
  },

  async createPurchase(userId: string, input: CreatePurchaseInput) {
    await portfolioService.getPortfolioOwnedByUser(input.portfolioId, userId);

    const stock = await prisma.stock.findUnique({ where: { id: input.stockId } });
    if (!stock) {
      throw new AppError(404, 'STOCK_NOT_FOUND', 'Selected stock does not exist.');
    }

    if (isAfterIstToday(input.purchaseDate)) {
      throw new AppError(400, 'INVALID_PURCHASE_DATE', 'Purchase date cannot be in the future.');
    }

    // Sync historical market data incrementally around purchaseDate -> today
    let syncWarning: string | null = null;
    try {
      await historicalPriceService.ensureDateCoverage(stock.id, input.purchaseDate);
    } catch (err) {
      syncWarning =
        'Transaction saved, but external historical price sync failed temporarily. Cached data will be used until sync succeeds.';
      logger.warn('Sync warning while creating purchase', {
        stockId: stock.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // Validate against earliest known historical trading date if market data is available
    const earliestPrice = await prisma.historicalPrice.findFirst({
      where: { stockId: stock.id, exchange: stock.exchange },
      orderBy: { tradingDate: 'asc' },
    });
    const latestPrice = await prisma.historicalPrice.findFirst({
      where: { stockId: stock.id, exchange: stock.exchange },
      orderBy: { tradingDate: 'desc' },
    });

    if (earliestPrice) {
      const earliestStr = formatDateStr(earliestPrice.tradingDate);
      if (input.purchaseDate < earliestStr && stock.exchange === 'NSE' && earliestStr > '2010-02-01') {
        syncWarning = `Note: Earliest exchange price cached for ${stock.symbol} is ${earliestStr} (may indicate listing date or symbol transition).`;
      }
    }
    if (latestPrice && stock.isDelisted) {
      const latestStr = formatDateStr(latestPrice.tradingDate);
      if (input.purchaseDate > latestStr) {
        throw new AppError(
          400,
          'DATE_AFTER_LAST_TRADING_DAY',
          `Purchase date ${input.purchaseDate} is after ${stock.symbol}'s last recorded trading date (${latestStr}).`,
        );
      }
    }

    const created = await prisma.purchaseTransaction.create({
      data: {
        portfolioId: input.portfolioId,
        stockId: input.stockId,
        purchaseDate: toUtcDate(input.purchaseDate),
        quantity: input.quantity,
        pricePerShare: input.pricePerShare,
        charges: input.charges ?? 0,
        notes: input.notes?.trim() || null,
      },
      include: { stock: true },
    });

    return {
      transaction: {
        id: created.id,
        portfolioId: created.portfolioId,
        stockId: created.stockId,
        symbol: created.stock.symbol,
        exchange: created.stock.exchange,
        companyName: created.stock.companyName,
        purchaseDate: formatDateStr(created.purchaseDate),
        quantity: Number(created.quantity),
        pricePerShare: Number(created.pricePerShare),
        charges: Number(created.charges),
        notes: created.notes,
      },
      syncWarning,
    };
  },

  async updatePurchase(userId: string, transactionId: string, input: UpdatePurchaseInput) {
    const existing = await prisma.purchaseTransaction.findUnique({
      where: { id: transactionId },
      include: { portfolio: true, stock: true },
    });

    if (!existing || existing.portfolio.userId !== userId) {
      throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Purchase transaction not found.');
    }

    if (input.purchaseDate && isAfterIstToday(input.purchaseDate)) {
      throw new AppError(400, 'INVALID_PURCHASE_DATE', 'Purchase date cannot be in the future.');
    }

    // Ensure updating quantity or date doesn't make recorded sales exceed available holdings
    const nextDate = input.purchaseDate ?? formatDateStr(existing.purchaseDate);
    const nextQty = input.quantity ?? Number(existing.quantity);

    const [allPurchases, allSales, allActions] = await Promise.all([
      prisma.purchaseTransaction.findMany({
        where: { portfolioId: existing.portfolioId, stockId: existing.stockId },
      }),
      prisma.saleTransaction.findMany({
        where: { portfolioId: existing.portfolioId, stockId: existing.stockId },
        orderBy: { saleDate: 'asc' },
      }),
      prisma.corporateAction.findMany({
        where: { stockId: existing.stockId },
      }),
    ]);

    if (allSales.length > 0) {
      const simulatedPurchases = allPurchases.map((p) =>
        p.id === existing.id
          ? {
              id: p.id,
              purchaseDate: nextDate,
              quantity: nextQty,
              pricePerShare: input.pricePerShare ?? Number(p.pricePerShare),
              charges: input.charges ?? Number(p.charges),
            }
          : {
              id: p.id,
              purchaseDate: formatDateStr(p.purchaseDate),
              quantity: Number(p.quantity),
              pricePerShare: Number(p.pricePerShare),
              charges: Number(p.charges),
            },
      );
      try {
        computeLotLedger({
          purchases: simulatedPurchases,
          sales: allSales.map((s) => ({
            id: s.id,
            saleDate: formatDateStr(s.saleDate),
            quantity: Number(s.quantity),
            pricePerShare: Number(s.pricePerShare),
            charges: Number(s.charges),
          })),
          actions: allActions.map((a) => ({
            id: a.id,
            actionType: a.actionType,
            exDate: formatDateStr(a.exDate),
            ratio: a.ratio,
            ratioNum: a.ratioNum !== null ? Number(a.ratioNum) : null,
            ratioDen: a.ratioDen !== null ? Number(a.ratioDen) : null,
            dividendPerShare: a.dividendPerShare !== null ? Number(a.dividendPerShare) : null,
            description: a.description,
          })),
          asOfDate: '9999-12-31',
        });
      } catch (err) {
        throw new AppError(
          400,
          'INSUFFICIENT_QUANTITY_FOR_RECORDED_SALES',
          err instanceof Error
            ? err.message
            : 'Updating this purchase would leave recorded sales exceeding available shares.',
        );
      }
    }

    if (input.purchaseDate) {
      try {
        await historicalPriceService.ensureDateCoverage(existing.stockId, input.purchaseDate);
      } catch (err) {
        logger.warn('Sync warning while updating purchase', {
          stockId: existing.stockId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const updated = await prisma.purchaseTransaction.update({
      where: { id: transactionId },
      data: {
        ...(input.purchaseDate ? { purchaseDate: toUtcDate(input.purchaseDate) } : {}),
        ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
        ...(input.pricePerShare !== undefined ? { pricePerShare: input.pricePerShare } : {}),
        ...(input.charges !== undefined ? { charges: input.charges } : {}),
        ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
      },
      include: { stock: true },
    });

    return {
      id: updated.id,
      portfolioId: updated.portfolioId,
      stockId: updated.stockId,
      symbol: updated.stock.symbol,
      exchange: updated.stock.exchange,
      companyName: updated.stock.companyName,
      purchaseDate: formatDateStr(updated.purchaseDate),
      quantity: Number(updated.quantity),
      pricePerShare: Number(updated.pricePerShare),
      charges: Number(updated.charges),
      notes: updated.notes,
    };
  },

  async deletePurchase(userId: string, transactionId: string) {
    const existing = await prisma.purchaseTransaction.findUnique({
      where: { id: transactionId },
      include: { portfolio: true },
    });
    if (!existing || existing.portfolio.userId !== userId) {
      throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Purchase transaction not found.');
    }

    const [allPurchases, allSales, allActions] = await Promise.all([
      prisma.purchaseTransaction.findMany({
        where: { portfolioId: existing.portfolioId, stockId: existing.stockId },
      }),
      prisma.saleTransaction.findMany({
        where: { portfolioId: existing.portfolioId, stockId: existing.stockId },
      }),
      prisma.corporateAction.findMany({
        where: { stockId: existing.stockId },
      }),
    ]);

    if (allSales.length > 0) {
      const remainingPurchases = allPurchases
        .filter((p) => p.id !== existing.id)
        .map((p) => ({
          id: p.id,
          purchaseDate: formatDateStr(p.purchaseDate),
          quantity: Number(p.quantity),
          pricePerShare: Number(p.pricePerShare),
          charges: Number(p.charges),
        }));
      try {
        computeLotLedger({
          purchases: remainingPurchases,
          sales: allSales.map((s) => ({
            id: s.id,
            saleDate: formatDateStr(s.saleDate),
            quantity: Number(s.quantity),
            pricePerShare: Number(s.pricePerShare),
            charges: Number(s.charges),
          })),
          actions: allActions.map((a) => ({
            id: a.id,
            actionType: a.actionType,
            exDate: formatDateStr(a.exDate),
            ratio: a.ratio,
            ratioNum: a.ratioNum !== null ? Number(a.ratioNum) : null,
            ratioDen: a.ratioDen !== null ? Number(a.ratioDen) : null,
            dividendPerShare: a.dividendPerShare !== null ? Number(a.dividendPerShare) : null,
            description: a.description,
          })),
          asOfDate: '9999-12-31',
        });
      } catch {
        throw new AppError(
          400,
          'CANNOT_DELETE_COVERED_PURCHASE',
          'Cannot delete this purchase because recorded sale transactions rely on these shares.',
        );
      }
    }

    await prisma.purchaseTransaction.delete({ where: { id: transactionId } });
    return { deleted: true, id: transactionId };
  },

  async createRecordedSale(userId: string, input: CreateSaleInput) {
    await portfolioService.getPortfolioOwnedByUser(input.portfolioId, userId);

    if (isAfterIstToday(input.saleDate)) {
      throw new AppError(400, 'INVALID_SALE_DATE', 'Sale date cannot be in the future.');
    }

    const [purchases, sales, actions] = await Promise.all([
      prisma.purchaseTransaction.findMany({
        where: { portfolioId: input.portfolioId, stockId: input.stockId },
      }),
      prisma.saleTransaction.findMany({
        where: { portfolioId: input.portfolioId, stockId: input.stockId },
      }),
      prisma.corporateAction.findMany({ where: { stockId: input.stockId } }),
    ]);

    const ledger = computeLotLedger({
      purchases: purchases.map((p) => ({
        id: p.id,
        purchaseDate: formatDateStr(p.purchaseDate),
        quantity: Number(p.quantity),
        pricePerShare: Number(p.pricePerShare),
        charges: Number(p.charges),
      })),
      sales: sales.map((s) => ({
        id: s.id,
        saleDate: formatDateStr(s.saleDate),
        quantity: Number(s.quantity),
        pricePerShare: Number(s.pricePerShare),
        charges: Number(s.charges),
      })),
      actions: actions.map((a) => ({
        id: a.id,
        actionType: a.actionType,
        exDate: formatDateStr(a.exDate),
        ratio: a.ratio,
        ratioNum: a.ratioNum !== null ? Number(a.ratioNum) : null,
        ratioDen: a.ratioDen !== null ? Number(a.ratioDen) : null,
        dividendPerShare: a.dividendPerShare !== null ? Number(a.dividendPerShare) : null,
        description: a.description,
      })),
      asOfDate: input.saleDate,
    });

    if (input.quantity > ledger.totalAdjustedRemainingQty + 1e-6) {
      throw new AppError(
        400,
        'INSUFFICIENT_QUANTITY',
        `Insufficient holdings as of ${input.saleDate}. Available: ${ledger.totalAdjustedRemainingQty.toFixed(4)}, requested: ${input.quantity}.`,
      );
    }

    const created = await prisma.saleTransaction.create({
      data: {
        portfolioId: input.portfolioId,
        stockId: input.stockId,
        saleDate: toUtcDate(input.saleDate),
        quantity: input.quantity,
        pricePerShare: input.pricePerShare,
        charges: input.charges ?? 0,
        notes: input.notes?.trim() || null,
      },
      include: { stock: true },
    });

    return {
      id: created.id,
      portfolioId: created.portfolioId,
      stockId: created.stockId,
      symbol: created.stock.symbol,
      exchange: created.stock.exchange,
      saleDate: formatDateStr(created.saleDate),
      quantity: Number(created.quantity),
      pricePerShare: Number(created.pricePerShare),
      charges: Number(created.charges),
      notes: created.notes,
    };
  },

  async deleteRecordedSale(userId: string, saleId: string) {
    const existing = await prisma.saleTransaction.findUnique({
      where: { id: saleId },
      include: { portfolio: true },
    });
    if (!existing || existing.portfolio.userId !== userId) {
      throw new AppError(404, 'SALE_NOT_FOUND', 'Sale transaction not found.');
    }
    await prisma.saleTransaction.delete({ where: { id: saleId } });
    return { deleted: true, id: saleId };
  },
};
