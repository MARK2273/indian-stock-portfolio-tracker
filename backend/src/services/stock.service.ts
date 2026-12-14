import { Exchange } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { marketDataService } from './marketData.service.js';
import { historicalPriceService } from './historicalPrice.service.js';
import { corporateActionService } from './corporateAction.service.js';

export interface StockSearchResultDto {
  id: string;
  companyName: string;
  symbol: string;
  exchange: Exchange;
  series: string | null;
  instrumentType: string;
  isin: string | null;
  isDelisted: boolean;
  previousSymbol: string | null;
  successorSymbol: string | null;
  latestTradingDate: string | null;
  dataSource: string | null;
}

let catalogInitialized = false;
let catalogInitPromise: Promise<void> | null = null;

function mapInstrumentType(exchange: Exchange, series: string): string {
  const s = series.toUpperCase().trim();
  if (exchange === Exchange.NSE) {
    if (s === 'EQ' || s === 'BE' || s === 'BZ' || s === 'SM' || s === 'ST') return 'EQUITY';
    if (s === 'ETF' || s === 'MF') return 'ETF / MF';
    return s ? `EQUITY (${s})` : 'EQUITY';
  }
  if (s === 'A' || s === 'B' || s === 'T' || s === 'X' || s === 'XT') return 'EQUITY';
  return s ? `EQUITY (${s})` : 'EQUITY';
}

export const stockService = {
  /**
   * Populates the PostgreSQL Stock master directory from real TejHQ NSE & BSE daily snapshots.
   * Uses upsert / skipDuplicates on (symbol, exchange) so duplicate records are never created.
   */
  async refreshStockCatalogFromMarketSnapshots(): Promise<{
    nseCount: number;
    bseCount: number;
    tradingDate: string;
  }> {
    const nseSnap = await marketDataService.fetchLatestTradingSnapshot(Exchange.NSE);
    const bseSnap = await marketDataService.fetchLatestTradingSnapshot(Exchange.BSE);

    const upsertExchangeRows = async (
      exchange: Exchange,
      rows: typeof nseSnap.rows,
      tradingDate: string,
    ): Promise<number> => {
      if (rows.length === 0) return 0;

      const filtered = rows.filter((r) => Boolean(r.symbol && r.name));

      const existing = await prisma.stock.findMany({
        where: { exchange },
        select: { id: true, symbol: true, companyName: true, isin: true },
      });
      const existingMap = new Map(existing.map((s) => [s.symbol, s]));

      const toCreate = filtered
        .filter((r) => !existingMap.has(r.symbol.toUpperCase()))
        .map((r) => ({
          companyName: r.name.trim(),
          symbol: r.symbol.toUpperCase().trim(),
          exchange,
          series: r.series || null,
          instrumentType: mapInstrumentType(exchange, r.series),
          isin: r.isin || null,
          dataSource: 'TEJHQ',
        }));

      if (toCreate.length > 0) {
        await prisma.stock.createMany({
          data: toCreate,
          skipDuplicates: true,
        });
      }

      // Store the latest EOD snapshot price bar for all catalog stocks so the All Shares directory displays real prices immediately
      const allStocksForExchange = await prisma.stock.findMany({
        where: { exchange },
        select: { id: true, symbol: true },
      });
      const idBySymbol = new Map(allStocksForExchange.map((s) => [s.symbol, s.id]));
      const tradingDateObj = new Date(`${tradingDate}T00:00:00.000Z`);

      const priceBars = filtered
        .map((r) => {
          const stockId = idBySymbol.get(r.symbol.toUpperCase().trim());
          if (!stockId || !Number.isFinite(r.close) || r.close <= 0) return null;
          return {
            stockId,
            exchange,
            tradingDate: tradingDateObj,
            open: Number.isFinite(r.open) && r.open > 0 ? r.open : r.close,
            high: Number.isFinite(r.high) && r.high > 0 ? r.high : r.close,
            low: Number.isFinite(r.low) && r.low > 0 ? r.low : r.close,
            close: r.close,
            previousClose: Number.isFinite(r.prev_close) ? r.prev_close : null,
            volume: BigInt(Math.max(0, Math.round(r.volume ?? 0))),
            adjustedClose: null,
            adjFactorCumulative: null,
            dataSource: 'TEJHQ',
            fetchedAt: new Date(),
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      if (priceBars.length > 0) {
        await prisma.historicalPrice.createMany({
          data: priceBars,
          skipDuplicates: true,
        });
        await prisma.stock.updateMany({
          where: {
            id: { in: priceBars.map((b) => b.stockId) },
            OR: [
              { latestTradingDate: null },
              { latestTradingDate: { lt: tradingDateObj } },
            ],
          },
          data: {
            latestTradingDate: tradingDateObj,
            dataSource: 'TEJHQ',
          },
        });
      }

      logger.info('Stock catalog refreshed from TejHQ snapshot', {
        exchange,
        tradingDate,
        totalRows: filtered.length,
        newlyInserted: toCreate.length,
      });

      return filtered.length;
    };

    const nseCount = await upsertExchangeRows(Exchange.NSE, nseSnap.rows, nseSnap.tradingDate);
    const bseCount = await upsertExchangeRows(Exchange.BSE, bseSnap.rows, bseSnap.tradingDate);

    catalogInitialized = true;
    return { nseCount, bseCount, tradingDate: nseSnap.tradingDate };
  },

  async ensureCatalogReady(): Promise<void> {
    if (catalogInitialized) return;
    if (!catalogInitPromise) {
      catalogInitPromise = (async () => {
        const count = await prisma.stock.count();
        if (count < 50) {
          await this.refreshStockCatalogFromMarketSnapshots();
        } else {
          catalogInitialized = true;
        }
      })().finally(() => {
        catalogInitPromise = null;
      });
    }
    await catalogInitPromise;
  },

  async listAllStocks(params: {
    q?: string;
    exchange?: Exchange;
    series?: string;
    page?: number;
    pageSize?: number;
    sortBy?: 'symbol' | 'companyName' | 'exchange' | 'latestTradingDate';
    sortOrder?: 'asc' | 'desc';
  }) {
    await this.ensureCatalogReady();

    const q = (params.q ?? '').trim();
    const upperQ = q.toUpperCase();
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(10, params.pageSize ?? 50));
    const sortBy = params.sortBy ?? 'symbol';
    const sortOrder = params.sortOrder ?? 'asc';

    const where = {
      ...(params.exchange ? { exchange: params.exchange } : {}),
      ...(params.series ? { series: params.series.toUpperCase() } : {}),
      ...(q
        ? {
            OR: [
              { symbol: { contains: upperQ, mode: 'insensitive' as const } },
              { companyName: { contains: q, mode: 'insensitive' as const } },
              { isin: { equals: upperQ, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [totalCount, nseTotal, bseTotal, rows] = await Promise.all([
      prisma.stock.count({ where }),
      prisma.stock.count({ where: { exchange: Exchange.NSE } }),
      prisma.stock.count({ where: { exchange: Exchange.BSE } }),
      prisma.stock.findMany({
        where,
        orderBy: [{ [sortBy]: sortOrder }, { exchange: 'asc' }, { symbol: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          historicalPrices: {
            orderBy: { tradingDate: 'desc' },
            take: 1,
            select: {
              tradingDate: true,
              close: true,
              previousClose: true,
              volume: true,
              dataSource: true,
            },
          },
        },
      }),
    ]);

    return {
      items: rows.map((s) => {
        const latest = s.historicalPrices[0] ?? null;
        const close = latest ? Number(latest.close) : null;
        const prevClose = latest?.previousClose !== null && latest?.previousClose !== undefined
          ? Number(latest.previousClose)
          : null;
        const changePct =
          close !== null && prevClose !== null && prevClose > 0
            ? ((close - prevClose) / prevClose) * 100
            : null;
        return {
          id: s.id,
          companyName: s.companyName,
          symbol: s.symbol,
          exchange: s.exchange,
          series: s.series,
          instrumentType: s.instrumentType,
          isin: s.isin,
          isDelisted: s.isDelisted,
          successorSymbol: s.successorSymbol,
          latestTradingDate: latest
            ? latest.tradingDate.toISOString().slice(0, 10)
            : s.latestTradingDate
              ? s.latestTradingDate.toISOString().slice(0, 10)
              : null,
          latestClose: close,
          previousClose: prevClose,
          changePct,
          latestVolume: latest ? Number(latest.volume) : null,
          dataSource: latest?.dataSource ?? s.dataSource,
        };
      }),
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      exchangeCounts: {
        NSE: nseTotal,
        BSE: bseTotal,
        total: nseTotal + bseTotal,
      },
    };
  },

  async searchStocks(query: string, exchangeFilter?: Exchange, limit = 50): Promise<{
    results: StockSearchResultDto[];
    totalMatches: number;
    transitionHints: string[];
  }> {
    await this.ensureCatalogReady();
    const q = query.trim();

    if (!q) {
      const where = exchangeFilter ? { exchange: exchangeFilter } : {};
      const [totalMatches, rows] = await Promise.all([
        prisma.stock.count({ where }),
        prisma.stock.findMany({
          where,
          orderBy: [{ exchange: 'asc' }, { symbol: 'asc' }],
          take: limit,
        }),
      ]);
      return {
        results: rows.map((s) => ({
          id: s.id,
          companyName: s.companyName,
          symbol: s.symbol,
          exchange: s.exchange,
          series: s.series,
          instrumentType: s.instrumentType,
          isin: s.isin,
          isDelisted: s.isDelisted,
          previousSymbol: s.previousSymbol,
          successorSymbol: s.successorSymbol,
          latestTradingDate: s.latestTradingDate ? s.latestTradingDate.toISOString().slice(0, 10) : null,
          dataSource: s.dataSource,
        })),
        totalMatches,
        transitionHints: [],
      };
    }

    const upperQ = q.toUpperCase();
    const where = {
      ...(exchangeFilter ? { exchange: exchangeFilter } : {}),
      OR: [
        { symbol: { contains: upperQ, mode: 'insensitive' as const } },
        { companyName: { contains: q, mode: 'insensitive' as const } },
        { isin: { equals: upperQ, mode: 'insensitive' as const } },
      ],
    };

    const [totalMatches, rows] = await Promise.all([
      prisma.stock.count({ where }),
      prisma.stock.findMany({
        where,
        take: Math.max(150, limit),
      }),
    ]);

    // Rank exact symbol matches, then prefix symbol matches, then NSE ahead of BSE, then company name
    rows.sort((a, b) => {
      const aExact = a.symbol.toUpperCase() === upperQ ? 0 : 1;
      const bExact = b.symbol.toUpperCase() === upperQ ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;

      const aStarts = a.symbol.toUpperCase().startsWith(upperQ) ? 0 : 1;
      const bStarts = b.symbol.toUpperCase().startsWith(upperQ) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;

      if (a.exchange !== b.exchange) return a.exchange === Exchange.NSE ? -1 : 1;
      return a.companyName.localeCompare(b.companyName);
    });

    const transitionHints: string[] = [];

    // Dynamically resolve historical/renamed tickers via TejHQ /v1/symbols if exact match is absent
    if (
      marketDataService.hasTejApiKey() &&
      /^[A-Z0-9\-&]{2,20}$/.test(upperQ) &&
      !rows.some((r) => r.symbol.toUpperCase() === upperQ)
    ) {
      const targetExchanges = exchangeFilter ? [exchangeFilter] : [Exchange.NSE, Exchange.BSE];
      for (const ex of targetExchanges) {
        try {
          const spans = await marketDataService.fetchTejSymbolHistory(ex, { symbol: upperQ });
          const matchedSpan = spans.find((sp) => sp.symbol.toUpperCase() === upperQ);
          if (matchedSpan) {
            const isinSpans = matchedSpan.isin
              ? await marketDataService.fetchTejSymbolHistory(ex, { isin: matchedSpan.isin })
              : spans;
            const latestSpan = isinSpans[isinSpans.length - 1];
            const successor =
              latestSpan && latestSpan.symbol.toUpperCase() !== upperQ ? latestSpan.symbol : null;
            const existingSuccessor = successor
              ? await prisma.stock.findUnique({
                  where: { symbol_exchange: { symbol: successor, exchange: ex } },
                })
              : null;

            const created = await prisma.stock.upsert({
              where: { symbol_exchange: { symbol: upperQ, exchange: ex } },
              create: {
                companyName: existingSuccessor
                  ? `${existingSuccessor.companyName} (Historical symbol: ${upperQ})`
                  : `${upperQ} (Historical ${ex} listing)`,
                symbol: upperQ,
                exchange: ex,
                series: ex === Exchange.NSE ? 'EQ' : 'A',
                instrumentType: 'EQUITY',
                isin: matchedSpan.isin || null,
                isDelisted: Boolean(successor),
                successorSymbol: successor,
                latestTradingDate: new Date(`${matchedSpan.valid_to}T00:00:00.000Z`),
                dataSource: 'TEJHQ',
              },
              update: {},
            });
            rows.unshift(created);
            if (successor) {
              transitionHints.push(
                `${upperQ} (${ex}) traded from ${matchedSpan.valid_from} to ${matchedSpan.valid_to} under ISIN ${matchedSpan.isin} before transitioning to ${successor}.`,
              );
            }
          }
        } catch (err) {
          logger.warn('Dynamic symbol lookup failed', {
            exchange: ex,
            symbol: upperQ,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    const sliced = rows.slice(0, limit);
    for (const s of sliced) {
      if (s.successorSymbol) {
        const msg = `${s.symbol} (${s.exchange}) transitioned to ${s.successorSymbol}.`;
        if (!transitionHints.includes(msg)) transitionHints.push(msg);
      }
    }

    return {
      results: sliced.map((s) => ({
        id: s.id,
        companyName: s.companyName,
        symbol: s.symbol,
        exchange: s.exchange,
        series: s.series,
        instrumentType: s.instrumentType,
        isin: s.isin,
        isDelisted: s.isDelisted,
        previousSymbol: s.previousSymbol,
        successorSymbol: s.successorSymbol,
        latestTradingDate: s.latestTradingDate ? s.latestTradingDate.toISOString().slice(0, 10) : null,
        dataSource: s.dataSource,
      })),
      totalMatches: Math.max(totalMatches, sliced.length),
      transitionHints,
    };
  },

  async getStockDetail(stockId: string) {
    const stock = await prisma.stock.findUnique({ where: { id: stockId } });
    if (!stock) {
      throw new AppError(404, 'STOCK_NOT_FOUND', 'Stock not found.');
    }

    // Lazily ensure recent historical data and corporate actions are cached if never synced
    if (!stock.lastSyncedAt) {
      try {
        await historicalPriceService.syncStockHistory(stock.id);
      } catch (err) {
        logger.warn('Lazy stock sync failed on detail view', {
          stockId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const updatedStock = await prisma.stock.findUnique({ where: { id: stockId } });
    const latestBar = await prisma.historicalPrice.findFirst({
      where: { stockId, exchange: stock.exchange },
      orderBy: { tradingDate: 'desc' },
    });
    const corporateActions = await corporateActionService.getCorporateActionsSummary(stockId);

    let symbolHistory: Array<{
      isin: string;
      symbol: string;
      validFrom: string;
      validTo: string;
      tradingDays: number;
    }> = [];

    if (marketDataService.hasTejApiKey()) {
      try {
        const spans = await marketDataService.fetchTejSymbolHistory(
          stock.exchange,
          stock.isin ? { isin: stock.isin } : { symbol: stock.symbol },
        );
        symbolHistory = spans.map((sp) => ({
          isin: sp.isin,
          symbol: sp.symbol,
          validFrom: sp.valid_from,
          validTo: sp.valid_to,
          tradingDays: sp.trading_days,
        }));
      } catch (err) {
        logger.warn('Failed to fetch TejHQ symbol history', {
          stockId,
          symbol: stock.symbol,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return {
      stock: {
        id: updatedStock!.id,
        companyName: updatedStock!.companyName,
        symbol: updatedStock!.symbol,
        exchange: updatedStock!.exchange,
        series: updatedStock!.series,
        instrumentType: updatedStock!.instrumentType,
        isin: updatedStock!.isin,
        sector: updatedStock!.sector,
        isDelisted: updatedStock!.isDelisted,
        previousSymbol: updatedStock!.previousSymbol,
        successorSymbol: updatedStock!.successorSymbol,
        lastSyncedAt: updatedStock!.lastSyncedAt?.toISOString() ?? null,
        latestTradingDate: updatedStock!.latestTradingDate
          ? updatedStock!.latestTradingDate.toISOString().slice(0, 10)
          : null,
        syncStatus: updatedStock!.syncStatus,
        syncMessage: updatedStock!.syncMessage,
        dataSource: updatedStock!.dataSource,
      },
      latestPrice: latestBar
        ? {
            tradingDate: latestBar.tradingDate.toISOString().slice(0, 10),
            open: Number(latestBar.open),
            high: Number(latestBar.high),
            low: Number(latestBar.low),
            close: Number(latestBar.close),
            previousClose: latestBar.previousClose !== null ? Number(latestBar.previousClose) : null,
            volume: Number(latestBar.volume),
            adjustedClose: latestBar.adjustedClose !== null ? Number(latestBar.adjustedClose) : null,
            dataSource: latestBar.dataSource,
            fetchedAt: latestBar.fetchedAt.toISOString(),
          }
        : null,
      corporateActions,
      symbolHistory,
    };
  },
};
