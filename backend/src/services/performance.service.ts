import dayjs from 'dayjs';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import {
  formatDateStr,
  isAfterIstToday,
  subtractMonthsStr,
  subtractYearsStr,
  todayIstDateStr,
  toUtcDate,
} from '../lib/dates.js';
import { computeLotLedger, type CostBasisMethod } from '../lib/lotEngine.js';
import { portfolioService } from './portfolio.service.js';
import { historicalPriceService } from './historicalPrice.service.js';

export type PerformanceRange = '1M' | '3M' | '6M' | '1Y' | '3Y' | '5Y' | 'ALL' | 'CUSTOM';

export interface HistoricalValuationContribution {
  stockId: string;
  symbol: string;
  exchange: 'NSE' | 'BSE';
  companyName: string;
  quantityHeld: number;
  investedCapital: number;
  historicalClosePrice: number | null;
  actualPriceDate: string | null;
  isFallbackPreviousClose: boolean;
  priceDataSource: string | null;
  marketValue: number | null;
  unrealizedPnL: number | null;
  realizedPnL: number;
  dividendsEarned: number;
  returnPct: number | null;
  portfolioWeightPct: number | null;
}

export interface HistoricalValuationSnapshot {
  portfolioId: string;
  requestedDate: string;
  costBasisMethod: CostBasisMethod;
  totalInvestedCapital: number;
  historicalMarketValue: number;
  unrealizedPnL: number;
  realizedPnL: number;
  dividendsEarned: number;
  returnPct: number;
  missingPriceCount: number;
  contributions: HistoricalValuationContribution[];
  warnings: string[];
}

export interface PerformanceTimelinePoint {
  date: string;
  investedCapital: number;
  marketValue: number;
  unrealizedPnL: number;
  realizedPnL: number;
  dividendsEarned: number;
  returnPct: number;
}

export const performanceService = {
  async getPortfolioValuationOnDate(
    userId: string,
    portfolioId: string,
    targetDateStr: string,
    costBasisMethod: CostBasisMethod = 'FIFO',
  ): Promise<HistoricalValuationSnapshot> {
    await portfolioService.getPortfolioOwnedByUser(portfolioId, userId);

    if (isAfterIstToday(targetDateStr)) {
      throw new AppError(400, 'INVALID_VALUATION_DATE', 'Valuation date cannot be in the future.');
    }

    const [purchases, sales] = await Promise.all([
      prisma.purchaseTransaction.findMany({
        where: { portfolioId, purchaseDate: { lte: toUtcDate(targetDateStr) } },
        include: { stock: true },
        orderBy: [{ purchaseDate: 'asc' }, { createdAt: 'asc' }],
      }),
      prisma.saleTransaction.findMany({
        where: { portfolioId, saleDate: { lte: toUtcDate(targetDateStr) } },
        include: { stock: true },
        orderBy: [{ saleDate: 'asc' }, { createdAt: 'asc' }],
      }),
    ]);

    const stockMap = new Map<string, typeof purchases[number]['stock']>();
    const purchasesByStock = new Map<string, typeof purchases>();
    const salesByStock = new Map<string, typeof sales>();

    for (const p of purchases) {
      stockMap.set(p.stockId, p.stock);
      const arr = purchasesByStock.get(p.stockId) ?? [];
      arr.push(p);
      purchasesByStock.set(p.stockId, arr);
    }
    for (const s of sales) {
      stockMap.set(s.stockId, s.stock);
      const arr = salesByStock.get(s.stockId) ?? [];
      arr.push(s);
      salesByStock.set(s.stockId, arr);
    }

    const stockIds = Array.from(stockMap.keys());
    const allActions = stockIds.length
      ? await prisma.corporateAction.findMany({
          where: { stockId: { in: stockIds }, exDate: { lte: toUtcDate(targetDateStr) } },
          orderBy: { exDate: 'asc' },
        })
      : [];
    const actionsByStock = new Map<string, typeof allActions>();
    for (const a of allActions) {
      const arr = actionsByStock.get(a.stockId) ?? [];
      arr.push(a);
      actionsByStock.set(a.stockId, arr);
    }

    const resolvedPrices = await Promise.all(
      stockIds.map(async (stockId) => {
        const stock = stockMap.get(stockId)!;
        const price = await historicalPriceService.resolveClosingPriceOnOrBefore(
          stockId,
          stock.exchange,
          targetDateStr,
        );
        return [stockId, price] as const;
      }),
    );
    const priceMap = new Map(resolvedPrices);

    const contributions: HistoricalValuationContribution[] = [];
    const warnings: string[] = [];

    for (const stockId of stockIds) {
      const stock = stockMap.get(stockId)!;
      const ledger = computeLotLedger({
        purchases: (purchasesByStock.get(stockId) ?? []).map((p) => ({
          id: p.id,
          purchaseDate: formatDateStr(p.purchaseDate),
          quantity: Number(p.quantity),
          pricePerShare: Number(p.pricePerShare),
          charges: Number(p.charges),
        })),
        sales: (salesByStock.get(stockId) ?? []).map((s) => ({
          id: s.id,
          saleDate: formatDateStr(s.saleDate),
          quantity: Number(s.quantity),
          pricePerShare: Number(s.pricePerShare),
          charges: Number(s.charges),
        })),
        actions: (actionsByStock.get(stockId) ?? []).map((a) => ({
          id: a.id,
          actionType: a.actionType,
          exDate: formatDateStr(a.exDate),
          ratio: a.ratio,
          ratioNum: a.ratioNum !== null ? Number(a.ratioNum) : null,
          ratioDen: a.ratioDen !== null ? Number(a.ratioDen) : null,
          dividendPerShare: a.dividendPerShare !== null ? Number(a.dividendPerShare) : null,
          description: a.description,
        })),
        asOfDate: targetDateStr,
        costBasisMethod,
      });

      if (ledger.totalAdjustedRemainingQty <= 1e-8 && Math.abs(ledger.totalRealizedPnL) < 1e-6) {
        continue;
      }

      const resolved = priceMap.get(stockId) ?? null;
      const marketValue =
        resolved !== null ? ledger.totalAdjustedRemainingQty * resolved.close : null;
      const unrealizedPnL =
        marketValue !== null ? marketValue - ledger.totalRemainingCost : null;
      const returnPct =
        unrealizedPnL !== null && ledger.totalRemainingCost > 0
          ? (unrealizedPnL / ledger.totalRemainingCost) * 100
          : null;

      if (resolved === null && ledger.totalAdjustedRemainingQty > 1e-8) {
        warnings.push(
          `No historical closing price found for ${stock.symbol} (${stock.exchange}) on or before ${targetDateStr}.`,
        );
      } else if (resolved?.isFallbackPreviousClose && ledger.totalAdjustedRemainingQty > 1e-8) {
        warnings.push(
          `${stock.symbol}: ${targetDateStr} was a non-trading day; used close from ${resolved.actualPriceDate}.`,
        );
      }

      contributions.push({
        stockId,
        symbol: stock.symbol,
        exchange: stock.exchange,
        companyName: stock.companyName,
        quantityHeld: ledger.totalAdjustedRemainingQty,
        investedCapital: ledger.totalRemainingCost,
        historicalClosePrice: resolved?.close ?? null,
        actualPriceDate: resolved?.actualPriceDate ?? null,
        isFallbackPreviousClose: resolved?.isFallbackPreviousClose ?? false,
        priceDataSource: resolved?.dataSource ?? null,
        marketValue,
        unrealizedPnL,
        realizedPnL: ledger.totalRealizedPnL,
        dividendsEarned: ledger.totalDividendsEarned,
        returnPct,
        portfolioWeightPct: null,
      });
    }

    const activeContributions = contributions.filter((c) => c.quantityHeld > 1e-8);
    const totalInvestedCapital = activeContributions.reduce((s, c) => s + c.investedCapital, 0);
    const historicalMarketValue = activeContributions.reduce(
      (s, c) => s + (c.marketValue ?? 0),
      0,
    );
    const pricedInvested = activeContributions
      .filter((c) => c.marketValue !== null)
      .reduce((s, c) => s + c.investedCapital, 0);
    const unrealizedPnL = historicalMarketValue - pricedInvested;
    const realizedPnL = contributions.reduce((s, c) => s + c.realizedPnL, 0);
    const dividendsEarned = contributions.reduce((s, c) => s + c.dividendsEarned, 0);
    const returnPct = pricedInvested > 0 ? (unrealizedPnL / pricedInvested) * 100 : 0;

    for (const c of contributions) {
      if (c.marketValue !== null && historicalMarketValue > 0) {
        c.portfolioWeightPct = (c.marketValue / historicalMarketValue) * 100;
      }
    }

    return {
      portfolioId,
      requestedDate: targetDateStr,
      costBasisMethod,
      totalInvestedCapital,
      historicalMarketValue,
      unrealizedPnL,
      realizedPnL,
      dividendsEarned,
      returnPct,
      missingPriceCount: activeContributions.filter((c) => c.historicalClosePrice === null).length,
      contributions,
      warnings: Array.from(new Set(warnings)),
    };
  },

  async getPerformanceTimeline(
    userId: string,
    portfolioId: string,
    params: {
      range?: PerformanceRange;
      from?: string;
      to?: string;
      costBasisMethod?: CostBasisMethod;
    },
  ): Promise<{
    portfolioId: string;
    range: PerformanceRange;
    from: string;
    to: string;
    points: PerformanceTimelinePoint[];
  }> {
    await portfolioService.getPortfolioOwnedByUser(portfolioId, userId);

    const today = todayIstDateStr();
    const range: PerformanceRange = params.range ?? '1Y';
    const to = params.to && !isAfterIstToday(params.to) ? params.to : today;

    const [purchases, sales] = await Promise.all([
      prisma.purchaseTransaction.findMany({
        where: { portfolioId },
        include: { stock: true },
        orderBy: { purchaseDate: 'asc' },
      }),
      prisma.saleTransaction.findMany({
        where: { portfolioId },
        orderBy: { saleDate: 'asc' },
      }),
    ]);

    if (purchases.length === 0) {
      return {
        portfolioId,
        range,
        from: params.from ?? subtractMonthsStr(to, 12),
        to,
        points: [],
      };
    }

    const earliestPurchaseDate = formatDateStr(purchases[0].purchaseDate);
    let from: string;
    if (range === 'CUSTOM' && params.from) {
      from = params.from;
    } else if (range === '1M') {
      from = subtractMonthsStr(to, 1);
    } else if (range === '3M') {
      from = subtractMonthsStr(to, 3);
    } else if (range === '6M') {
      from = subtractMonthsStr(to, 6);
    } else if (range === '1Y') {
      from = subtractYearsStr(to, 1);
    } else if (range === '3Y') {
      from = subtractYearsStr(to, 3);
    } else if (range === '5Y') {
      from = subtractYearsStr(to, 5);
    } else {
      from = earliestPurchaseDate;
    }

    if (from < earliestPurchaseDate) {
      from = earliestPurchaseDate;
    }
    if (from > to) {
      from = to;
    }

    const stockIds = Array.from(new Set(purchases.map((p) => p.stockId)));
    // Ensure cached price coverage from `from` to `to` for all stocks in portfolio
    await Promise.all(
      stockIds.map((sid) =>
        historicalPriceService.ensureDateCoverage(sid, from).catch(() => undefined),
      ),
    );

    const [allPrices, allActions] = await Promise.all([
      prisma.historicalPrice.findMany({
        where: {
          stockId: { in: stockIds },
          tradingDate: { lte: toUtcDate(to) },
        },
        orderBy: { tradingDate: 'asc' },
        select: { stockId: true, tradingDate: true, close: true },
      }),
      prisma.corporateAction.findMany({
        where: { stockId: { in: stockIds }, exDate: { lte: toUtcDate(to) } },
        orderBy: { exDate: 'asc' },
      }),
    ]);

    // Build sorted trading-date list and per-stock close arrays
    const tradingDateSet = new Set<string>();
    const pricesByStock = new Map<string, Array<{ date: string; close: number }>>();
    for (const bar of allPrices) {
      const dStr = formatDateStr(bar.tradingDate);
      if (dStr >= from && dStr <= to) {
        tradingDateSet.add(dStr);
      }
      const list = pricesByStock.get(bar.stockId) ?? [];
      list.push({ date: dStr, close: Number(bar.close) });
      pricesByStock.set(bar.stockId, list);
    }

    const sortedDates = Array.from(tradingDateSet).sort();
    if (sortedDates.length === 0) {
      return { portfolioId, range, from, to, points: [] };
    }

    // Downsample gracefully to <= 160 chart points while always keeping first and last date
    const sampleDates: string[] = [];
    if (sortedDates.length <= 160) {
      sampleDates.push(...sortedDates);
    } else {
      const step = (sortedDates.length - 1) / 159;
      for (let i = 0; i < 160; i += 1) {
        const idx = Math.round(i * step);
        const d = sortedDates[idx];
        if (sampleDates[sampleDates.length - 1] !== d) {
          sampleDates.push(d);
        }
      }
    }

    const purchasesByStock = new Map<string, typeof purchases>();
    for (const p of purchases) {
      const arr = purchasesByStock.get(p.stockId) ?? [];
      arr.push(p);
      purchasesByStock.set(p.stockId, arr);
    }
    const salesByStock = new Map<string, typeof sales>();
    for (const s of sales) {
      const arr = salesByStock.get(s.stockId) ?? [];
      arr.push(s);
      salesByStock.set(s.stockId, arr);
    }
    const actionsByStock = new Map<string, typeof allActions>();
    for (const a of allActions) {
      const arr = actionsByStock.get(a.stockId) ?? [];
      arr.push(a);
      actionsByStock.set(a.stockId, arr);
    }

    const pricePointer = new Map<string, number>();
    const costBasisMethod: CostBasisMethod = params.costBasisMethod ?? 'FIFO';

    const lookupCloseOnOrBefore = (stockId: string, dStr: string): number | null => {
      const arr = pricesByStock.get(stockId);
      if (!arr || arr.length === 0) return null;
      let ptr = pricePointer.get(stockId) ?? 0;
      while (ptr + 1 < arr.length && arr[ptr + 1].date <= dStr) {
        ptr += 1;
      }
      pricePointer.set(stockId, ptr);
      return arr[ptr].date <= dStr ? arr[ptr].close : null;
    };

    const points: PerformanceTimelinePoint[] = [];

    for (const dStr of sampleDates) {
      let totalInvested = 0;
      let pricedInvested = 0;
      let marketValue = 0;
      let realizedPnL = 0;
      let dividendsEarned = 0;

      for (const stockId of stockIds) {
        const stockPurchases = purchasesByStock.get(stockId) ?? [];
        const hasAnyByDate = stockPurchases.some((p) => formatDateStr(p.purchaseDate) <= dStr);
        if (!hasAnyByDate) continue;

        const ledger = computeLotLedger({
          purchases: stockPurchases.map((p) => ({
            id: p.id,
            purchaseDate: formatDateStr(p.purchaseDate),
            quantity: Number(p.quantity),
            pricePerShare: Number(p.pricePerShare),
            charges: Number(p.charges),
          })),
          sales: (salesByStock.get(stockId) ?? []).map((s) => ({
            id: s.id,
            saleDate: formatDateStr(s.saleDate),
            quantity: Number(s.quantity),
            pricePerShare: Number(s.pricePerShare),
            charges: Number(s.charges),
          })),
          actions: (actionsByStock.get(stockId) ?? []).map((a) => ({
            id: a.id,
            actionType: a.actionType,
            exDate: formatDateStr(a.exDate),
            ratio: a.ratio,
            ratioNum: a.ratioNum !== null ? Number(a.ratioNum) : null,
            ratioDen: a.ratioDen !== null ? Number(a.ratioDen) : null,
            dividendPerShare: a.dividendPerShare !== null ? Number(a.dividendPerShare) : null,
            description: a.description,
          })),
          asOfDate: dStr,
          costBasisMethod,
        });

        totalInvested += ledger.totalRemainingCost;
        realizedPnL += ledger.totalRealizedPnL;
        dividendsEarned += ledger.totalDividendsEarned;

        if (ledger.totalAdjustedRemainingQty > 1e-8) {
          const close = lookupCloseOnOrBefore(stockId, dStr);
          if (close !== null) {
            pricedInvested += ledger.totalRemainingCost;
            marketValue += ledger.totalAdjustedRemainingQty * close;
          }
        }
      }

      const unrealizedPnL = marketValue - pricedInvested;
      const returnPct = pricedInvested > 0 ? (unrealizedPnL / pricedInvested) * 100 : 0;

      points.push({
        date: dStr,
        investedCapital: Number(totalInvested.toFixed(2)),
        marketValue: Number(marketValue.toFixed(2)),
        unrealizedPnL: Number(unrealizedPnL.toFixed(2)),
        realizedPnL: Number(realizedPnL.toFixed(2)),
        dividendsEarned: Number(dividendsEarned.toFixed(2)),
        returnPct: Number(returnPct.toFixed(2)),
      });
    }

    return {
      portfolioId,
      range,
      from,
      to,
      points,
    };
  },

  async getPerformanceOverview(userId: string, portfolioId: string) {
    const [summary, timeline] = await Promise.all([
      portfolioService.getPortfolioSummary(portfolioId, userId),
      this.getPerformanceTimeline(userId, portfolioId, { range: '1Y' }),
    ]);

    return {
      summary,
      timeline,
      generatedAt: dayjs().toISOString(),
    };
  },
};
