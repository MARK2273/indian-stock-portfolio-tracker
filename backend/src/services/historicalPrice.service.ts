import { Exchange, SyncStatus, type HistoricalPrice } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import {
  addDaysStr,
  formatDateStr,
  isAfterIstToday,
  latestExpectedEodDateStr,
  todayIstDateStr,
  toUtcDate,
} from '../lib/dates.js';
import { logger } from '../lib/logger.js';
import { marketDataService, type NormalizedOhlcvBar } from './marketData.service.js';
import { corporateActionService } from './corporateAction.service.js';

export interface HistoricalBarDto {
  tradingDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  previousClose: number | null;
  volume: number;
  adjustedClose: number | null;
  adjFactorCumulative: number | null;
  dataSource: string;
  fetchedAt: string;
}

export interface ResolvedClosingPrice {
  requestedDate: string;
  actualPriceDate: string;
  isExactTradingDay: boolean;
  isFallbackPreviousClose: boolean;
  close: number;
  adjustedClose: number | null;
  open: number;
  high: number;
  low: number;
  previousClose: number | null;
  volume: number;
  dataSource: string;
  fetchedAt: string;
}

function toBarDto(row: HistoricalPrice): HistoricalBarDto {
  return {
    tradingDate: formatDateStr(row.tradingDate),
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close),
    previousClose: row.previousClose !== null ? Number(row.previousClose) : null,
    volume: Number(row.volume),
    adjustedClose: row.adjustedClose !== null ? Number(row.adjustedClose) : null,
    adjFactorCumulative: row.adjFactorCumulative !== null ? Number(row.adjFactorCumulative) : null,
    dataSource: row.dataSource,
    fetchedAt: row.fetchedAt.toISOString(),
  };
}

type SyncStockResult = {
  stockId: string;
  symbol: string;
  exchange: Exchange;
  insertedCount: number;
  latestTradingDate: string | null;
  providerUsed: string;
  status: SyncStatus;
  message: string;
};

const inFlightSyncs = new Map<string, Promise<SyncStockResult>>();

export const historicalPriceService = {
  async saveBars(
    stockId: string,
    exchange: Exchange,
    bars: NormalizedOhlcvBar[],
  ): Promise<number> {
    if (bars.length === 0) return 0;

    // Atomic upsert in batches using createMany + update for adjustedClose if needed
    const existingDates = new Set(
      (
        await prisma.historicalPrice.findMany({
          where: {
            stockId,
            exchange,
            tradingDate: { in: bars.map((b) => toUtcDate(b.tradingDate)) },
          },
          select: { tradingDate: true },
        })
      ).map((r) => formatDateStr(r.tradingDate)),
    );

    const newBars = bars.filter((b) => !existingDates.has(b.tradingDate));
    if (newBars.length > 0) {
      await prisma.historicalPrice.createMany({
        data: newBars.map((b) => ({
          stockId,
          exchange,
          tradingDate: toUtcDate(b.tradingDate),
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          previousClose: b.previousClose,
          volume: BigInt(b.volume),
          adjustedClose: b.adjustedClose,
          adjFactorCumulative: b.adjFactorCumulative,
          dataSource: b.dataSource,
          fetchedAt: new Date(),
        })),
        skipDuplicates: true,
      });
    }

    // Replace existing rows when TejHQ official data upgrades Yahoo fallback or adds adjustedClose
    const tezhqUpdates = bars.filter(
      (b) =>
        existingDates.has(b.tradingDate) &&
        (b.dataSource.startsWith('TEJHQ') || b.adjustedClose !== null),
    );
    if (tezhqUpdates.length > 0) {
      const datesToReplace = tezhqUpdates.map((b) => toUtcDate(b.tradingDate));
      await prisma.$transaction([
        prisma.historicalPrice.deleteMany({
          where: {
            stockId,
            exchange,
            tradingDate: { in: datesToReplace },
          },
        }),
        prisma.historicalPrice.createMany({
          data: tezhqUpdates.map((b) => ({
            stockId,
            exchange,
            tradingDate: toUtcDate(b.tradingDate),
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            previousClose: b.previousClose,
            volume: BigInt(b.volume),
            adjustedClose: b.adjustedClose,
            adjFactorCumulative: b.adjFactorCumulative,
            dataSource: b.dataSource,
            fetchedAt: new Date(),
          })),
          skipDuplicates: true,
        }),
      ]);
    }

    return newBars.length;
  },

  /**
   * Incrementally synchronizes historical prices for a stock without re-downloading full history
   * if it already exists locally in PostgreSQL.
   */
  async syncStockHistory(
    stockId: string,
    options?: { from?: string; to?: string; forceRefresh?: boolean },
  ): Promise<SyncStockResult> {
    if (!options?.forceRefresh) {
      const existing = inFlightSyncs.get(stockId);
      if (existing) return existing;
    }

    const promise = this._runSyncStockHistory(stockId, options).finally(() => {
      inFlightSyncs.delete(stockId);
    });
    inFlightSyncs.set(stockId, promise);
    return promise;
  },

  async _runSyncStockHistory(
    stockId: string,
    options?: { from?: string; to?: string; forceRefresh?: boolean },
  ): Promise<SyncStockResult> {
    const stock = await prisma.stock.findUnique({ where: { id: stockId } });
    if (!stock) {
      throw new Error(`Stock not found: ${stockId}`);
    }

    const today = todayIstDateStr();
    const targetTo = options?.to && !isAfterIstToday(options.to) ? options.to : today;
    const defaultStart = stock.exchange === Exchange.NSE ? '2010-01-04' : '2018-01-01';
    const desiredFrom = options?.from ?? defaultStart;

    await prisma.stock.update({
      where: { id: stockId },
      data: { syncStatus: SyncStatus.SYNCING },
    });

    try {
      const aggregate = await prisma.historicalPrice.aggregate({
        where: { stockId, exchange: stock.exchange },
        _min: { tradingDate: true },
        _max: { tradingDate: true },
        _count: { id: true },
      });

      const rangesToFetch: Array<{ from: string; to: string }> = [];

      if (options?.forceRefresh || aggregate._count.id === 0 || !aggregate._min.tradingDate || !aggregate._max.tradingDate) {
        rangesToFetch.push({ from: desiredFrom, to: targetTo });
      } else {
        const minCached = formatDateStr(aggregate._min.tradingDate);
        const maxCached = formatDateStr(aggregate._max.tradingDate);

        if (desiredFrom < minCached) {
          rangesToFetch.push({ from: desiredFrom, to: addDaysStr(minCached, -1) });
        }
        // Only fetch forward gap if maxCached is older than targetTo
        if (maxCached < targetTo) {
          const forwardFrom = addDaysStr(maxCached, -5); // 5-day overlap safely picks up EOD updates
          rangesToFetch.push({ from: forwardFrom, to: targetTo });
        }
      }

      let totalInserted = 0;
      let providerUsed = stock.dataSource ?? 'TEJHQ';

      for (const range of rangesToFetch) {
        if (range.from > range.to) continue;
        const result = await marketDataService.fetchHistoricalOhlcvWithFallback(
          stock.exchange,
          stock.symbol,
          range.from,
          range.to,
        );
        if (result.bars.length > 0) {
          totalInserted += await this.saveBars(stock.id, stock.exchange, result.bars);
          providerUsed = result.providerUsed;
        }
      }

      // Sync corporate actions on initial sync, manual refresh, or if > 12h since last sync
      const actionsStale =
        !stock.lastSyncedAt || Date.now() - stock.lastSyncedAt.getTime() > 12 * 60 * 60 * 1000;
      if (options?.forceRefresh || (rangesToFetch.length > 0 && actionsStale)) {
        await corporateActionService.syncCorporateActionsForStock(stock.id);
      }

      const latestRow = await prisma.historicalPrice.findFirst({
        where: { stockId: stock.id, exchange: stock.exchange },
        orderBy: { tradingDate: 'desc' },
      });

      const latestTradingDateStr = latestRow ? formatDateStr(latestRow.tradingDate) : null;
      const isPossiblyDelisted =
        latestTradingDateStr !== null &&
        addDaysStr(latestTradingDateStr, 25) < today &&
        rangesToFetch.length > 0;

      const updatedStatus = latestRow ? SyncStatus.SYNCED : SyncStatus.PARTIAL;
      const message =
        rangesToFetch.length === 0
          ? 'Already up to date from local PostgreSQL cache.'
          : totalInserted > 0
            ? `Synced ${totalInserted} new EOD price records via ${providerUsed}.`
            : 'No newer trading days published yet by provider.';

      await prisma.stock.update({
        where: { id: stock.id },
        data: {
          syncStatus: updatedStatus,
          syncMessage: message,
          dataSource: providerUsed,
          lastSyncedAt: new Date(),
          latestTradingDate: latestRow ? latestRow.tradingDate : null,
          ...(isPossiblyDelisted ? { isDelisted: true } : {}),
        },
      });

      return {
        stockId: stock.id,
        symbol: stock.symbol,
        exchange: stock.exchange,
        insertedCount: totalInserted,
        latestTradingDate: latestTradingDateStr,
        providerUsed,
        status: updatedStatus,
        message,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'External market data provider error';
      logger.error('Stock sync failed', { stockId, symbol: stock.symbol, error: msg });
      await prisma.stock.update({
        where: { id: stock.id },
        data: {
          syncStatus: SyncStatus.FAILED,
          syncMessage: `Sync failed (serving cached PostgreSQL data if available): ${msg}`,
        },
      });
      throw err;
    }
  },

  async ensureDateCoverage(stockId: string, requiredDateStr: string): Promise<void> {
    const stock = await prisma.stock.findUnique({ where: { id: stockId } });
    if (!stock) return;

    const today = todayIstDateStr();
    const expectedEod = latestExpectedEodDateStr();
    const cappedDate = requiredDateStr > today ? today : requiredDateStr;
    const targetForward = cappedDate > expectedEod ? expectedEod : cappedDate;

    const agg = await prisma.historicalPrice.aggregate({
      where: { stockId, exchange: stock.exchange },
      _min: { tradingDate: true },
      _max: { tradingDate: true },
      _count: { id: true },
    });

    if (agg._count.id === 0) {
      await this.syncStockHistory(stockId, { from: addDaysStr(cappedDate, -30), to: today });
      return;
    }

    const minStr = agg._min.tradingDate ? formatDateStr(agg._min.tradingDate) : cappedDate;
    const maxStr = agg._max.tradingDate ? formatDateStr(agg._max.tradingDate) : cappedDate;

    // Avoid redundant external syncs on every page load when already synced recently
    const recentlySynced =
      stock.lastSyncedAt !== null && Date.now() - stock.lastSyncedAt.getTime() < 30 * 60 * 1000;

    if (cappedDate < minStr) {
      await this.syncStockHistory(stockId, { from: addDaysStr(cappedDate, -30), to: minStr });
    } else if (targetForward > maxStr && !recentlySynced) {
      await this.syncStockHistory(stockId, { from: maxStr, to: today });
    }
  },

  async getHistoricalBars(
    stockId: string,
    fromStr?: string,
    toStr?: string,
  ): Promise<{ bars: HistoricalBarDto[]; dataSource: string; lastSyncedAt: string | null }> {
    const stock = await prisma.stock.findUnique({ where: { id: stockId } });
    if (!stock) {
      throw new Error('Stock not found');
    }

    if (fromStr) {
      try {
        await this.ensureDateCoverage(stockId, fromStr);
      } catch (err) {
        logger.warn('ensureDateCoverage failed; falling back to local cache', {
          stockId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const rows = await prisma.historicalPrice.findMany({
      where: {
        stockId,
        exchange: stock.exchange,
        ...(fromStr || toStr
          ? {
              tradingDate: {
                ...(fromStr ? { gte: toUtcDate(fromStr) } : {}),
                ...(toStr ? { lte: toUtcDate(toStr) } : {}),
              },
            }
          : {}),
      },
      orderBy: { tradingDate: 'asc' },
    });

    const refreshedStock = await prisma.stock.findUnique({ where: { id: stockId } });
    return {
      bars: rows.map(toBarDto),
      dataSource: refreshedStock?.dataSource ?? 'TEJHQ',
      lastSyncedAt: refreshedStock?.lastSyncedAt ? refreshedStock.lastSyncedAt.toISOString() : null,
    };
  },

  /**
   * Resolves the closing price on `targetDateStr`.
   * If `targetDateStr` is a market holiday or weekend, falls back to the most recent
   * available previous trading-day close (never a future price and never today's price!)
   * and returns the exact `actualPriceDate` and `isFallbackPreviousClose` flag.
   */
  async resolveClosingPriceOnOrBefore(
    stockId: string,
    exchange: Exchange,
    targetDateStr: string,
  ): Promise<ResolvedClosingPrice | null> {
    try {
      await this.ensureDateCoverage(stockId, targetDateStr);
    } catch (err) {
      logger.warn('Could not sync before price lookup; using cached PostgreSQL data', {
        stockId,
        targetDateStr,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const row = await prisma.historicalPrice.findFirst({
      where: {
        stockId,
        exchange,
        tradingDate: { lte: toUtcDate(targetDateStr) },
      },
      orderBy: { tradingDate: 'desc' },
    });

    if (!row) return null;

    const actualPriceDate = formatDateStr(row.tradingDate);
    // Reject stale fallback > 30 calendar days only? No—return exact actualPriceDate and let caller inspect staleness if delisted!
    const isExact = actualPriceDate === targetDateStr;

    return {
      requestedDate: targetDateStr,
      actualPriceDate,
      isExactTradingDay: isExact,
      isFallbackPreviousClose: !isExact,
      close: Number(row.close),
      adjustedClose: row.adjustedClose !== null ? Number(row.adjustedClose) : null,
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      previousClose: row.previousClose !== null ? Number(row.previousClose) : null,
      volume: Number(row.volume),
      dataSource: row.dataSource,
      fetchedAt: row.fetchedAt.toISOString(),
    };
  },

  async getLatestClosingPrice(
    stockId: string,
    exchange: Exchange,
  ): Promise<ResolvedClosingPrice | null> {
    const today = todayIstDateStr();
    return this.resolveClosingPriceOnOrBefore(stockId, exchange, today);
  },
};
