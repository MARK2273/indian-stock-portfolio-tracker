import cron from 'node-cron';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { historicalPriceService } from './historicalPrice.service.js';
import { stockService } from './stock.service.js';

let syncJobStarted = false;
let lastBatchRunAt: string | null = null;
let isBatchRunning = false;

export const syncService = {
  async syncPortfolioStocks(userId: string, portfolioId?: string, forceRefresh = false) {
    const portfolios = await prisma.portfolio.findMany({
      where: { userId, ...(portfolioId ? { id: portfolioId } : {}) },
      select: { id: true },
    });
    const portfolioIds = portfolios.map((p) => p.id);
    if (portfolioIds.length === 0) {
      return { synced: [], errors: [] };
    }

    const purchases = await prisma.purchaseTransaction.findMany({
      where: { portfolioId: { in: portfolioIds } },
      select: { stockId: true },
      distinct: ['stockId'],
    });

    const results = [];
    const errors = [];

    for (const { stockId } of purchases) {
      try {
        const res = await historicalPriceService.syncStockHistory(stockId, { forceRefresh });
        results.push(res);
      } catch (err) {
        errors.push({
          stockId,
          error: err instanceof Error ? err.message : 'Sync failed',
        });
      }
    }

    lastBatchRunAt = new Date().toISOString();
    return { synced: results, errors };
  },

  async getSyncStatus(userId: string, portfolioId?: string) {
    const portfolios = await prisma.portfolio.findMany({
      where: { userId, ...(portfolioId ? { id: portfolioId } : {}) },
      select: { id: true },
    });
    const portfolioIds = portfolios.map((p) => p.id);

    const stockIds = portfolioIds.length
      ? (
          await prisma.purchaseTransaction.findMany({
            where: { portfolioId: { in: portfolioIds } },
            select: { stockId: true },
            distinct: ['stockId'],
          })
        ).map((p) => p.stockId)
      : [];

    const stocks = stockIds.length
      ? await prisma.stock.findMany({
          where: { id: { in: stockIds } },
          orderBy: { symbol: 'asc' },
        })
      : [];

    const latestTradingDate = stocks.reduce<string | null>((max, s) => {
      const d = s.latestTradingDate ? s.latestTradingDate.toISOString().slice(0, 10) : null;
      if (!d) return max;
      return !max || d > max ? d : max;
    }, null);

    const lastSyncedAt = stocks.reduce<string | null>((max, s) => {
      const ts = s.lastSyncedAt ? s.lastSyncedAt.toISOString() : null;
      if (!ts) return max;
      return !max || ts > max ? ts : max;
    }, null);

    return {
      isBatchRunning,
      lastBatchRunAt,
      lastSyncedAt,
      latestTradingDate,
      primaryProvider: env.TEJHQ_API_KEY
        ? 'TejHQ Indian Markets (Free API Key + Adjusted)'
        : 'TejHQ Indian Markets (Keyless Open EOD)',
      fallbackProvider: 'Yahoo Finance (.NS / .BO)',
      stocks: stocks.map((s) => ({
        stockId: s.id,
        symbol: s.symbol,
        exchange: s.exchange,
        companyName: s.companyName,
        syncStatus: s.syncStatus,
        syncMessage: s.syncMessage,
        dataSource: s.dataSource,
        latestTradingDate: s.latestTradingDate
          ? s.latestTradingDate.toISOString().slice(0, 10)
          : null,
        lastSyncedAt: s.lastSyncedAt ? s.lastSyncedAt.toISOString() : null,
      })),
    };
  },

  async runBackgroundEodSync(): Promise<void> {
    if (isBatchRunning) return;
    isBatchRunning = true;
    try {
      const activeStockIds = await prisma.purchaseTransaction.findMany({
        select: { stockId: true },
        distinct: ['stockId'],
      });

      logger.info('Starting scheduled background EOD market sync', {
        stockCount: activeStockIds.length,
      });

      for (const { stockId } of activeStockIds) {
        try {
          await historicalPriceService.syncStockHistory(stockId);
        } catch (err) {
          logger.warn('Background sync failed for stock', {
            stockId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      lastBatchRunAt = new Date().toISOString();
    } finally {
      isBatchRunning = false;
    }
  },

  startBackgroundJobs(): void {
    if (syncJobStarted || !env.ENABLE_BACKGROUND_SYNC) return;
    syncJobStarted = true;

    // Warm up the NSE/BSE stock master directory in the background on startup
    void stockService.ensureCatalogReady().catch((err) => {
      logger.warn('Initial stock catalog warmup failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    });

    // TejHQ refreshes NSE/BSE bhavcopy at 18:30 IST (and 21:30 IST retry).
    // Schedule daily EOD sync at 18:50 IST and 21:45 IST (Mon-Fri)
    cron.schedule(
      '50 18 * * 1-5',
      () => {
        void this.runBackgroundEodSync();
      },
      { timezone: 'Asia/Kolkata' },
    );
    cron.schedule(
      '45 21 * * 1-5',
      () => {
        void this.runBackgroundEodSync();
      },
      { timezone: 'Asia/Kolkata' },
    );

    logger.info('Scheduled background EOD market data sync jobs (18:50 and 21:45 IST Mon-Fri)');
  },
};
