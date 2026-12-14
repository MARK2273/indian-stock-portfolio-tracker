import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { formatDateStr, isAfterIstToday, toUtcDate } from '../lib/dates.js';
import {
  allocateSaleFromOpenLots,
  computeLotLedger,
  estimateIndianDeliverySellCharges,
  type CostBasisMethod,
  type EstimatedChargesBreakdown,
} from '../lib/lotEngine.js';
import { portfolioService } from './portfolio.service.js';
import { historicalPriceService } from './historicalPrice.service.js';
import { corporateActionService } from './corporateAction.service.js';

export interface StockSimulationResult {
  dataClassification: 'ESTIMATED_HYPOTHETICAL_RESULT';
  portfolioId: string;
  stock: {
    id: string;
    companyName: string;
    symbol: string;
    exchange: 'NSE' | 'BSE';
    isin: string | null;
  };
  requestedSaleDate: string;
  actualPriceDate: string;
  isExactTradingDay: boolean;
  isFallbackPreviousClose: boolean;
  priceDataSource: string;
  priceFetchedAt: string;
  historicalSalePrice: number;
  costBasisMethod: CostBasisMethod;
  availableQuantityOnDate: number;
  quantitySold: number;
  remainingQuantityAfterSale: number;
  totalInvestmentCost: number;
  hypotheticalSaleValue: number;
  grossProfitLoss: number;
  returnPercentage: number;
  estimatedChargesBreakdown: EstimatedChargesBreakdown;
  estimatedTransactionCharges: number;
  estimatedNetProfitLoss: number;
  netReturnPercentage: number;
  dividendsEarnedUpToDate: number;
  totalReturnIncludingDividends: number;
  originalPurchases: Array<{
    purchaseId: string;
    purchaseDate: string;
    originalQuantity: number;
    originalPricePerShare: number;
    originalCharges: number;
    adjustedQuantityOnSaleDate: number;
    splitBonusMultiplier: number;
    allocatedQuantitySold: number;
    allocatedCost: number;
    notes: string | null;
  }>;
  warnings: string[];
}

export interface PortfolioSimulationResult {
  dataClassification: 'ESTIMATED_HYPOTHETICAL_RESULT';
  portfolioId: string;
  requestedSaleDate: string;
  costBasisMethod: CostBasisMethod;
  totals: {
    totalInvestmentCost: number;
    hypotheticalSaleValue: number;
    grossProfitLoss: number;
    returnPercentage: number;
    estimatedTransactionCharges: number;
    estimatedNetProfitLoss: number;
    netReturnPercentage: number;
    totalDividendsEarned: number;
    totalReturnIncludingDividends: number;
    stocksSimulatedCount: number;
    stocksSkippedCount: number;
  };
  stockSimulations: StockSimulationResult[];
  skippedHoldings: Array<{
    stockId: string;
    symbol: string;
    exchange: string;
    reason: string;
  }>;
  warnings: string[];
}

export const historicalSimulatorService = {
  async simulateStockSale(
    userId: string,
    params: {
      portfolioId: string;
      stockId: string;
      saleDate: string;
      quantity?: number;
      costBasisMethod?: CostBasisMethod;
      saveRun?: boolean;
    },
  ): Promise<StockSimulationResult> {
    await portfolioService.getPortfolioOwnedByUser(params.portfolioId, userId);

    if (isAfterIstToday(params.saleDate)) {
      throw new AppError(400, 'INVALID_SIMULATION_DATE', 'Historical simulation date cannot be in the future.');
    }

    const stock = await prisma.stock.findUnique({ where: { id: params.stockId } });
    if (!stock) {
      throw new AppError(404, 'STOCK_NOT_FOUND', 'Stock not found.');
    }

    const [purchases, sales, actions] = await Promise.all([
      prisma.purchaseTransaction.findMany({
        where: { portfolioId: params.portfolioId, stockId: params.stockId },
        orderBy: [{ purchaseDate: 'asc' }, { createdAt: 'asc' }],
      }),
      prisma.saleTransaction.findMany({
        where: { portfolioId: params.portfolioId, stockId: params.stockId },
        orderBy: [{ saleDate: 'asc' }, { createdAt: 'asc' }],
      }),
      prisma.corporateAction.findMany({
        where: { stockId: params.stockId },
        orderBy: { exDate: 'asc' },
      }),
    ]);

    const purchasesBeforeOrOnDate = purchases.filter(
      (p) => formatDateStr(p.purchaseDate) <= params.saleDate,
    );
    if (purchasesBeforeOrOnDate.length === 0) {
      throw new AppError(
        400,
        'NO_HOLDINGS_ON_DATE',
        `You had no purchases of ${stock.symbol} on or before ${params.saleDate}.`,
      );
    }

    const costBasisMethod: CostBasisMethod = params.costBasisMethod ?? 'FIFO';
    const ledger = computeLotLedger({
      purchases: purchases.map((p) => ({
        id: p.id,
        purchaseDate: formatDateStr(p.purchaseDate),
        quantity: Number(p.quantity),
        pricePerShare: Number(p.pricePerShare),
        charges: Number(p.charges),
        notes: p.notes,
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
      asOfDate: params.saleDate,
      costBasisMethod,
    });

    if (ledger.totalAdjustedRemainingQty <= 1e-8) {
      throw new AppError(
        400,
        'NO_AVAILABLE_QUANTITY',
        `No open shares of ${stock.symbol} remain as of ${params.saleDate}.`,
      );
    }

    const qtyToSell = params.quantity ?? ledger.totalAdjustedRemainingQty;
    if (qtyToSell <= 0) {
      throw new AppError(400, 'INVALID_QUANTITY', 'Quantity to sell must be greater than zero.');
    }
    if (qtyToSell > ledger.totalAdjustedRemainingQty + 1e-6) {
      throw new AppError(
        400,
        'INSUFFICIENT_QUANTITY',
        `Requested quantity (${qtyToSell}) exceeds available holdings (${ledger.totalAdjustedRemainingQty.toFixed(4)}) as of ${params.saleDate}.`,
      );
    }

    const resolvedPrice = await historicalPriceService.resolveClosingPriceOnOrBefore(
      stock.id,
      stock.exchange,
      params.saleDate,
    );

    if (!resolvedPrice) {
      throw new AppError(
        404,
        'HISTORICAL_PRICE_UNAVAILABLE',
        `No historical closing price found for ${stock.symbol} (${stock.exchange}) on or before ${params.saleDate}. Check if the stock was listed after this date.`,
      );
    }

    const allocation = allocateSaleFromOpenLots(ledger.openLots, qtyToSell, costBasisMethod, false);
    const hypotheticalSaleValue = qtyToSell * resolvedPrice.close;
    const grossProfitLoss = hypotheticalSaleValue - allocation.allocatedCost;
    const returnPercentage =
      allocation.allocatedCost > 0 ? (grossProfitLoss / allocation.allocatedCost) * 100 : 0;

    const estimatedChargesBreakdown = estimateIndianDeliverySellCharges(
      hypotheticalSaleValue,
      stock.exchange,
      qtyToSell > 0,
    );
    const estimatedNetProfitLoss = grossProfitLoss - estimatedChargesBreakdown.totalEstimatedCharges;
    const netReturnPercentage =
      allocation.allocatedCost > 0
        ? (estimatedNetProfitLoss / allocation.allocatedCost) * 100
        : 0;

    const sliceByPurchaseId = new Map(allocation.slices.map((s) => [s.purchaseId, s]));
    const caSummary = await corporateActionService.getCorporateActionsSummary(stock.id);
    const warnings = Array.from(new Set([...caSummary.warnings, ...ledger.complexEventWarnings]));

    if (resolvedPrice.isFallbackPreviousClose) {
      warnings.push(
        `${params.saleDate} was not an exchange trading day (weekend/market holiday). Used previous available closing price from ${resolvedPrice.actualPriceDate}.`,
      );
    }
    // Check if resolved price is > 10 days older than requested date (e.g. delisted or symbol renamed)
    const diffDays = Math.round(
      (toUtcDate(params.saleDate).getTime() - toUtcDate(resolvedPrice.actualPriceDate).getTime()) /
        (1000 * 60 * 60 * 24),
    );
    if (diffDays > 10) {
      warnings.push(
        `Warning: Latest available price before ${params.saleDate} is ${diffDays} days earlier (${resolvedPrice.actualPriceDate}). ${stock.symbol} may have been delisted, suspended, or transitioned to a successor symbol.`,
      );
    }

    const result: StockSimulationResult = {
      dataClassification: 'ESTIMATED_HYPOTHETICAL_RESULT',
      portfolioId: params.portfolioId,
      stock: {
        id: stock.id,
        companyName: stock.companyName,
        symbol: stock.symbol,
        exchange: stock.exchange,
        isin: stock.isin,
      },
      requestedSaleDate: params.saleDate,
      actualPriceDate: resolvedPrice.actualPriceDate,
      isExactTradingDay: resolvedPrice.isExactTradingDay,
      isFallbackPreviousClose: resolvedPrice.isFallbackPreviousClose,
      priceDataSource: resolvedPrice.dataSource,
      priceFetchedAt: resolvedPrice.fetchedAt,
      historicalSalePrice: resolvedPrice.close,
      costBasisMethod,
      availableQuantityOnDate: ledger.totalAdjustedRemainingQty,
      quantitySold: qtyToSell,
      remainingQuantityAfterSale: allocation.remainingOpenQtyAfterSale,
      totalInvestmentCost: allocation.allocatedCost,
      hypotheticalSaleValue,
      grossProfitLoss,
      returnPercentage,
      estimatedChargesBreakdown,
      estimatedTransactionCharges: estimatedChargesBreakdown.totalEstimatedCharges,
      estimatedNetProfitLoss,
      netReturnPercentage,
      dividendsEarnedUpToDate: ledger.totalDividendsEarned,
      totalReturnIncludingDividends: estimatedNetProfitLoss + ledger.totalDividendsEarned,
      originalPurchases: ledger.openLots.map((lot) => {
        const slice = sliceByPurchaseId.get(lot.purchaseId);
        return {
          purchaseId: lot.purchaseId,
          purchaseDate: lot.purchaseDate,
          originalQuantity: lot.originalQuantity,
          originalPricePerShare: lot.originalPricePerShare,
          originalCharges: lot.originalCharges,
          adjustedQuantityOnSaleDate: lot.adjustedQuantity,
          splitBonusMultiplier: lot.splitBonusMultiplier,
          allocatedQuantitySold: slice?.quantityAllocated ?? 0,
          allocatedCost: slice?.allocatedCost ?? 0,
          notes: lot.notes ?? null,
        };
      }),
      warnings,
    };

    if (params.saveRun !== false) {
      await prisma.simulationRun.create({
        data: {
          portfolioId: params.portfolioId,
          stockId: stock.id,
          saleDate: toUtcDate(params.saleDate),
          actualPriceDate: toUtcDate(resolvedPrice.actualPriceDate),
          quantity: qtyToSell,
          costBasisMethod,
          totalInvestmentCost: allocation.allocatedCost,
          grossSaleValue: hypotheticalSaleValue,
          grossProfitLoss,
          estimatedCharges: estimatedChargesBreakdown.totalEstimatedCharges,
          netProfitLoss: estimatedNetProfitLoss,
          returnPct: returnPercentage,
          resultSnapshot: JSON.parse(JSON.stringify(result)),
        },
      });
    }

    return result;
  },

  async simulatePortfolioSale(
    userId: string,
    params: {
      portfolioId: string;
      saleDate: string;
      costBasisMethod?: CostBasisMethod;
      saveRun?: boolean;
    },
  ): Promise<PortfolioSimulationResult> {
    await portfolioService.getPortfolioOwnedByUser(params.portfolioId, userId);

    if (isAfterIstToday(params.saleDate)) {
      throw new AppError(400, 'INVALID_SIMULATION_DATE', 'Historical simulation date cannot be in the future.');
    }

    const purchases = await prisma.purchaseTransaction.findMany({
      where: {
        portfolioId: params.portfolioId,
        purchaseDate: { lte: toUtcDate(params.saleDate) },
      },
      include: { stock: true },
    });

    if (purchases.length === 0) {
      throw new AppError(
        400,
        'NO_HOLDINGS_ON_DATE',
        `Your portfolio had no stock purchases on or before ${params.saleDate}.`,
      );
    }

    const uniqueStockMap = new Map<string, typeof purchases[number]['stock']>();
    for (const p of purchases) {
      uniqueStockMap.set(p.stockId, p.stock);
    }

    const costBasisMethod: CostBasisMethod = params.costBasisMethod ?? 'FIFO';
    const stockSimulations: StockSimulationResult[] = [];
    const skippedHoldings: PortfolioSimulationResult['skippedHoldings'] = [];

    for (const [stockId, stock] of uniqueStockMap.entries()) {
      try {
        const sim = await this.simulateStockSale(userId, {
          portfolioId: params.portfolioId,
          stockId,
          saleDate: params.saleDate,
          costBasisMethod,
          saveRun: false,
        });
        stockSimulations.push(sim);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to simulate stock';
        skippedHoldings.push({
          stockId,
          symbol: stock.symbol,
          exchange: stock.exchange,
          reason: msg,
        });
      }
    }

    if (stockSimulations.length === 0) {
      throw new AppError(
        400,
        'PORTFOLIO_SIMULATION_EMPTY',
        `No holdings in this portfolio could be simulated on ${params.saleDate}.`,
        { skippedHoldings },
      );
    }

    const totalInvestmentCost = stockSimulations.reduce((s, r) => s + r.totalInvestmentCost, 0);
    const hypotheticalSaleValue = stockSimulations.reduce((s, r) => s + r.hypotheticalSaleValue, 0);
    const grossProfitLoss = hypotheticalSaleValue - totalInvestmentCost;
    const returnPercentage =
      totalInvestmentCost > 0 ? (grossProfitLoss / totalInvestmentCost) * 100 : 0;
    const estimatedTransactionCharges = stockSimulations.reduce(
      (s, r) => s + r.estimatedTransactionCharges,
      0,
    );
    const estimatedNetProfitLoss = grossProfitLoss - estimatedTransactionCharges;
    const netReturnPercentage =
      totalInvestmentCost > 0 ? (estimatedNetProfitLoss / totalInvestmentCost) * 100 : 0;
    const totalDividendsEarned = stockSimulations.reduce(
      (s, r) => s + r.dividendsEarnedUpToDate,
      0,
    );

    const warnings = Array.from(
      new Set(stockSimulations.flatMap((s) => s.warnings)),
    );

    const result: PortfolioSimulationResult = {
      dataClassification: 'ESTIMATED_HYPOTHETICAL_RESULT',
      portfolioId: params.portfolioId,
      requestedSaleDate: params.saleDate,
      costBasisMethod,
      totals: {
        totalInvestmentCost,
        hypotheticalSaleValue,
        grossProfitLoss,
        returnPercentage,
        estimatedTransactionCharges,
        estimatedNetProfitLoss,
        netReturnPercentage,
        totalDividendsEarned,
        totalReturnIncludingDividends: estimatedNetProfitLoss + totalDividendsEarned,
        stocksSimulatedCount: stockSimulations.length,
        stocksSkippedCount: skippedHoldings.length,
      },
      stockSimulations,
      skippedHoldings,
      warnings,
    };

    if (params.saveRun !== false) {
      await prisma.simulationRun.create({
        data: {
          portfolioId: params.portfolioId,
          stockId: null,
          saleDate: toUtcDate(params.saleDate),
          actualPriceDate: null,
          quantity: null,
          costBasisMethod,
          totalInvestmentCost,
          grossSaleValue: hypotheticalSaleValue,
          grossProfitLoss,
          estimatedCharges: estimatedTransactionCharges,
          netProfitLoss: estimatedNetProfitLoss,
          returnPct: returnPercentage,
          resultSnapshot: JSON.parse(JSON.stringify(result)),
        },
      });
    }

    return result;
  },

  async getSimulationHistory(userId: string, portfolioId?: string, limit = 20) {
    const portfolios = await prisma.portfolio.findMany({
      where: { userId, ...(portfolioId ? { id: portfolioId } : {}) },
      select: { id: true },
    });
    const portfolioIds = portfolios.map((p) => p.id);
    if (portfolioIds.length === 0) return [];

    const runs = await prisma.simulationRun.findMany({
      where: { portfolioId: { in: portfolioIds } },
      include: {
        stock: { select: { id: true, symbol: true, exchange: true, companyName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    return runs.map((r) => ({
      id: r.id,
      portfolioId: r.portfolioId,
      stock: r.stock,
      saleDate: formatDateStr(r.saleDate),
      actualPriceDate: r.actualPriceDate ? formatDateStr(r.actualPriceDate) : null,
      quantity: r.quantity !== null ? Number(r.quantity) : null,
      costBasisMethod: r.costBasisMethod,
      totalInvestmentCost: Number(r.totalInvestmentCost),
      grossSaleValue: Number(r.grossSaleValue),
      grossProfitLoss: Number(r.grossProfitLoss),
      estimatedCharges: Number(r.estimatedCharges),
      netProfitLoss: Number(r.netProfitLoss),
      returnPct: Number(r.returnPct),
      createdAt: r.createdAt.toISOString(),
    }));
  },
};
