import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { formatDateStr, todayIstDateStr } from '../lib/dates.js';
import { computeLotLedger, type CostBasisMethod } from '../lib/lotEngine.js';
import { historicalPriceService } from './historicalPrice.service.js';

export interface HoldingSummaryDto {
  stockId: string;
  companyName: string;
  symbol: string;
  exchange: 'NSE' | 'BSE';
  isin: string | null;
  isDelisted: boolean;
  successorSymbol: string | null;
  totalPurchasedSharesOriginal: number;
  currentQuantity: number;
  totalInvestedAmount: number;
  weightedAveragePrice: number;
  currentMarketPrice: number | null;
  currentPriceDate: string | null;
  priceDataSource: string | null;
  currentMarketValue: number | null;
  unrealizedPnL: number | null;
  unrealizedReturnPct: number | null;
  realizedPnL: number;
  dividendsEarned: number;
  totalReturnWithDividends: number | null;
  transactionCount: number;
  lastSyncedAt: string | null;
  syncStatus: string;
  corporateActionWarnings: string[];
}

export interface PortfolioSummaryDto {
  portfolio: {
    id: string;
    name: string;
    description: string | null;
    createdAt: string;
  };
  asOfDate: string;
  costBasisMethod: CostBasisMethod;
  totals: {
    totalInvestedAmount: number;
    currentMarketValue: number;
    unrealizedPnL: number;
    unrealizedReturnPct: number;
    realizedPnL: number;
    totalDividendsEarned: number;
    netTotalReturn: number;
    holdingsCount: number;
    missingPriceHoldingsCount: number;
  };
  holdings: HoldingSummaryDto[];
  bestPerformers: HoldingSummaryDto[];
  worstPerformers: HoldingSummaryDto[];
  recentTransactions: Array<{
    id: string;
    stockId: string;
    symbol: string;
    exchange: 'NSE' | 'BSE';
    companyName: string;
    purchaseDate: string;
    quantity: number;
    pricePerShare: number;
    charges: number;
    totalAmount: number;
    notes: string | null;
  }>;
}

export const portfolioService = {
  async listPortfolios(userId: string) {
    const portfolios = await prisma.portfolio.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      include: {
        _count: {
          select: { purchases: true, sales: true },
        },
      },
    });
    return portfolios.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      createdAt: p.createdAt.toISOString(),
      purchaseCount: p._count.purchases,
      saleCount: p._count.sales,
    }));
  },

  async createPortfolio(userId: string, name: string, description?: string) {
    const portfolio = await prisma.portfolio.create({
      data: {
        userId,
        name: name.trim(),
        description: description?.trim() || null,
      },
    });
    return {
      id: portfolio.id,
      name: portfolio.name,
      description: portfolio.description,
      createdAt: portfolio.createdAt.toISOString(),
    };
  },

  async getPortfolioOwnedByUser(portfolioId: string, userId: string) {
    const portfolio = await prisma.portfolio.findFirst({
      where: { id: portfolioId, userId },
    });
    if (!portfolio) {
      throw new AppError(404, 'PORTFOLIO_NOT_FOUND', 'Portfolio not found.');
    }
    return portfolio;
  },

  async getPortfolioSummary(
    portfolioId: string,
    userId: string,
    costBasisMethod: CostBasisMethod = 'FIFO',
  ): Promise<PortfolioSummaryDto> {
    const portfolio = await this.getPortfolioOwnedByUser(portfolioId, userId);

    const [purchases, sales] = await Promise.all([
      prisma.purchaseTransaction.findMany({
        where: { portfolioId },
        include: { stock: true },
        orderBy: [{ purchaseDate: 'asc' }, { createdAt: 'asc' }],
      }),
      prisma.saleTransaction.findMany({
        where: { portfolioId },
        include: { stock: true },
        orderBy: [{ saleDate: 'asc' }, { createdAt: 'asc' }],
      }),
    ]);

    const stockMap = new Map<string, typeof purchases[number]['stock']>();
    const purchasesByStock = new Map<string, typeof purchases>();
    const salesByStock = new Map<string, typeof sales>();

    for (const p of purchases) {
      stockMap.set(p.stockId, p.stock);
      const list = purchasesByStock.get(p.stockId) ?? [];
      list.push(p);
      purchasesByStock.set(p.stockId, list);
    }
    for (const s of sales) {
      stockMap.set(s.stockId, s.stock);
      const list = salesByStock.get(s.stockId) ?? [];
      list.push(s);
      salesByStock.set(s.stockId, list);
    }

    const todayStr = todayIstDateStr();
    const stockIds = Array.from(stockMap.keys());

    const [actionsByStock, latestPriceByStock] = await Promise.all([
      (async () => {
        const map = new Map<string, Awaited<ReturnType<typeof prisma.corporateAction.findMany>>>();
        if (stockIds.length === 0) return map;
        const allActions = await prisma.corporateAction.findMany({
          where: { stockId: { in: stockIds } },
          orderBy: { exDate: 'asc' },
        });
        for (const a of allActions) {
          const list = map.get(a.stockId) ?? [];
          list.push(a);
          map.set(a.stockId, list);
        }
        return map;
      })(),
      Promise.all(
        stockIds.map(async (stockId) => {
          const stock = stockMap.get(stockId)!;
          const resolved = await historicalPriceService.getLatestClosingPrice(
            stockId,
            stock.exchange,
          );
          return [stockId, resolved] as const;
        }),
      ),
    ]);

    const priceMap = new Map(latestPriceByStock);
    const holdings: HoldingSummaryDto[] = [];

    for (const stockId of stockIds) {
      const stock = stockMap.get(stockId)!;
      const stockPurchases = purchasesByStock.get(stockId) ?? [];
      const stockSales = salesByStock.get(stockId) ?? [];
      const stockActions = actionsByStock.get(stockId) ?? [];

      const ledger = computeLotLedger({
        purchases: stockPurchases.map((p) => ({
          id: p.id,
          purchaseDate: formatDateStr(p.purchaseDate),
          quantity: Number(p.quantity),
          pricePerShare: Number(p.pricePerShare),
          charges: Number(p.charges),
          notes: p.notes,
        })),
        sales: stockSales.map((s) => ({
          id: s.id,
          saleDate: formatDateStr(s.saleDate),
          quantity: Number(s.quantity),
          pricePerShare: Number(s.pricePerShare),
          charges: Number(s.charges),
        })),
        actions: stockActions.map((a) => ({
          id: a.id,
          actionType: a.actionType,
          exDate: formatDateStr(a.exDate),
          ratio: a.ratio,
          ratioNum: a.ratioNum !== null ? Number(a.ratioNum) : null,
          ratioDen: a.ratioDen !== null ? Number(a.ratioDen) : null,
          dividendPerShare: a.dividendPerShare !== null ? Number(a.dividendPerShare) : null,
          description: a.description,
        })),
        asOfDate: todayStr,
        costBasisMethod,
      });

      const resolvedPrice = priceMap.get(stockId) ?? null;
      const currentMarketPrice = resolvedPrice ? resolvedPrice.close : null;
      const currentMarketValue =
        currentMarketPrice !== null ? ledger.totalAdjustedRemainingQty * currentMarketPrice : null;
      const unrealizedPnL =
        currentMarketValue !== null ? currentMarketValue - ledger.totalRemainingCost : null;
      const unrealizedReturnPct =
        unrealizedPnL !== null && ledger.totalRemainingCost > 0
          ? (unrealizedPnL / ledger.totalRemainingCost) * 100
          : null;
      const totalReturnWithDividends =
        unrealizedPnL !== null
          ? unrealizedPnL + ledger.totalRealizedPnL + ledger.totalDividendsEarned
          : null;

      holdings.push({
        stockId,
        companyName: stock.companyName,
        symbol: stock.symbol,
        exchange: stock.exchange,
        isin: stock.isin,
        isDelisted: stock.isDelisted,
        successorSymbol: stock.successorSymbol,
        totalPurchasedSharesOriginal: ledger.totalOriginalPurchasedQty,
        currentQuantity: ledger.totalAdjustedRemainingQty,
        totalInvestedAmount: ledger.totalRemainingCost,
        weightedAveragePrice: ledger.weightedAvgCostPerShare,
        currentMarketPrice,
        currentPriceDate: resolvedPrice?.actualPriceDate ?? null,
        priceDataSource: resolvedPrice?.dataSource ?? stock.dataSource,
        currentMarketValue,
        unrealizedPnL,
        unrealizedReturnPct,
        realizedPnL: ledger.totalRealizedPnL,
        dividendsEarned: ledger.totalDividendsEarned,
        totalReturnWithDividends,
        transactionCount: stockPurchases.length,
        lastSyncedAt: stock.lastSyncedAt?.toISOString() ?? null,
        syncStatus: stock.syncStatus,
        corporateActionWarnings: ledger.complexEventWarnings,
      });
    }

    const activeHoldings = holdings.filter((h) => h.currentQuantity > 1e-6);
    const totalInvestedAmount = activeHoldings.reduce((s, h) => s + h.totalInvestedAmount, 0);
    const currentMarketValue = activeHoldings.reduce(
      (s, h) => s + (h.currentMarketValue ?? 0),
      0,
    );
    const missingPriceHoldingsCount = activeHoldings.filter(
      (h) => h.currentMarketPrice === null,
    ).length;

    const pricedInvested = activeHoldings
      .filter((h) => h.currentMarketPrice !== null)
      .reduce((s, h) => s + h.totalInvestedAmount, 0);
    const unrealizedPnL = currentMarketValue - pricedInvested;
    const unrealizedReturnPct = pricedInvested > 0 ? (unrealizedPnL / pricedInvested) * 100 : 0;
    const realizedPnL = holdings.reduce((s, h) => s + h.realizedPnL, 0);
    const totalDividendsEarned = holdings.reduce((s, h) => s + h.dividendsEarned, 0);

    const ranked = activeHoldings
      .filter((h) => h.unrealizedReturnPct !== null)
      .sort((a, b) => (b.unrealizedReturnPct ?? 0) - (a.unrealizedReturnPct ?? 0));

    const bestPerformers = ranked.slice(0, 5);
    const worstPerformers = [...ranked].reverse().slice(0, 5);

    const recentTransactions = [...purchases]
      .sort((a, b) => formatDateStr(b.purchaseDate).localeCompare(formatDateStr(a.purchaseDate)))
      .slice(0, 10)
      .map((p) => {
        const qty = Number(p.quantity);
        const price = Number(p.pricePerShare);
        const charges = Number(p.charges);
        return {
          id: p.id,
          stockId: p.stockId,
          symbol: p.stock.symbol,
          exchange: p.stock.exchange,
          companyName: p.stock.companyName,
          purchaseDate: formatDateStr(p.purchaseDate),
          quantity: qty,
          pricePerShare: price,
          charges,
          totalAmount: qty * price + charges,
          notes: p.notes,
        };
      });

    return {
      portfolio: {
        id: portfolio.id,
        name: portfolio.name,
        description: portfolio.description,
        createdAt: portfolio.createdAt.toISOString(),
      },
      asOfDate: todayStr,
      costBasisMethod,
      totals: {
        totalInvestedAmount,
        currentMarketValue,
        unrealizedPnL,
        unrealizedReturnPct,
        realizedPnL,
        totalDividendsEarned,
        netTotalReturn: unrealizedPnL + realizedPnL + totalDividendsEarned,
        holdingsCount: activeHoldings.length,
        missingPriceHoldingsCount,
      },
      holdings,
      bestPerformers,
      worstPerformers,
      recentTransactions,
    };
  },
};
