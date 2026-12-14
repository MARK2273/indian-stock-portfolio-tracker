export type Exchange = 'NSE' | 'BSE';
export type CostBasisMethod = 'FIFO' | 'WEIGHTED_AVERAGE';
export type PerformanceRange = '1M' | '3M' | '6M' | '1Y' | '3Y' | '5Y' | 'ALL' | 'CUSTOM';

export interface UserDto {
  id: string;
  email: string;
  name: string | null;
}

export interface PortfolioListItem {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  purchaseCount: number;
  saleCount: number;
}

export interface StockSearchResult {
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

export interface StockCatalogItem {
  id: string;
  companyName: string;
  symbol: string;
  exchange: Exchange;
  series: string | null;
  instrumentType: string;
  isin: string | null;
  isDelisted: boolean;
  successorSymbol: string | null;
  latestTradingDate: string | null;
  latestClose: number | null;
  previousClose: number | null;
  changePct: number | null;
  latestVolume: number | null;
  dataSource: string | null;
}

export interface StockCatalogResponse {
  items: StockCatalogItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  exchangeCounts: {
    NSE: number;
    BSE: number;
    total: number;
  };
}

export interface HoldingSummary {
  stockId: string;
  companyName: string;
  symbol: string;
  exchange: Exchange;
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

export interface PortfolioSummary {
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
  holdings: HoldingSummary[];
  bestPerformers: HoldingSummary[];
  worstPerformers: HoldingSummary[];
  recentTransactions: Array<{
    id: string;
    stockId: string;
    symbol: string;
    exchange: Exchange;
    companyName: string;
    purchaseDate: string;
    quantity: number;
    pricePerShare: number;
    charges: number;
    totalAmount: number;
    notes: string | null;
  }>;
}

export interface PurchaseTransactionItem {
  id: string;
  portfolioId: string;
  portfolioName: string;
  stockId: string;
  stock: {
    id: string;
    companyName: string;
    symbol: string;
    exchange: Exchange;
    isin: string | null;
  };
  purchaseDate: string;
  quantity: number;
  pricePerShare: number;
  charges: number;
  totalAmount: number;
  notes: string | null;
  dataClassification: 'ACTUAL_RECORDED_TRANSACTION';
  createdAt: string;
  updatedAt: string;
}

export interface SaleTransactionItem {
  id: string;
  portfolioId: string;
  portfolioName: string;
  stockId: string;
  stock: {
    id: string;
    companyName: string;
    symbol: string;
    exchange: Exchange;
    isin: string | null;
  };
  saleDate: string;
  quantity: number;
  pricePerShare: number;
  charges: number;
  totalProceeds: number;
  notes: string | null;
  dataClassification: 'ACTUAL_RECORDED_TRANSACTION';
  createdAt: string;
}

export interface HistoricalBar {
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

export interface CorporateActionItem {
  id: string;
  actionType: 'SPLIT' | 'BONUS' | 'DIVIDEND' | 'RIGHTS' | 'MERGER' | 'SYMBOL_CHANGE' | 'OTHER';
  exDate: string;
  recordDate: string | null;
  ratio: string | null;
  ratioNum: number | null;
  ratioDen: number | null;
  dividendPerShare: number | null;
  description: string;
  dataSource: string;
}

export interface StockDetailResponse {
  stock: {
    id: string;
    companyName: string;
    symbol: string;
    exchange: Exchange;
    series: string | null;
    instrumentType: string;
    isin: string | null;
    sector: string | null;
    isDelisted: boolean;
    previousSymbol: string | null;
    successorSymbol: string | null;
    lastSyncedAt: string | null;
    latestTradingDate: string | null;
    syncStatus: string;
    syncMessage: string | null;
    dataSource: string | null;
  };
  latestPrice: HistoricalBar | null;
  corporateActions: {
    actions: CorporateActionItem[];
    coverageStatus: 'AVAILABLE' | 'UNAVAILABLE' | 'HAS_COMPLEX_EVENTS';
    warnings: string[];
  };
  symbolHistory?: Array<{
    isin: string;
    symbol: string;
    validFrom: string;
    validTo: string;
    tradingDays: number;
  }>;
}

export interface StockSimulationResult {
  dataClassification: 'ESTIMATED_HYPOTHETICAL_RESULT';
  portfolioId: string;
  stock: {
    id: string;
    companyName: string;
    symbol: string;
    exchange: Exchange;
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
  estimatedChargesBreakdown: {
    stt: number;
    exchangeTxnCharge: number;
    sebiFee: number;
    gst: number;
    dpCharge: number;
    totalEstimatedCharges: number;
  };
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

export interface SimulationHistoryItem {
  id: string;
  portfolioId: string;
  stock: {
    id: string;
    symbol: string;
    exchange: Exchange;
    companyName: string;
  } | null;
  saleDate: string;
  actualPriceDate: string | null;
  quantity: number | null;
  costBasisMethod: string;
  totalInvestmentCost: number;
  grossSaleValue: number;
  grossProfitLoss: number;
  estimatedCharges: number;
  netProfitLoss: number;
  returnPct: number;
  createdAt: string;
}

export interface PerformanceTimelineResponse {
  portfolioId: string;
  range: PerformanceRange;
  from: string;
  to: string;
  points: Array<{
    date: string;
    investedCapital: number;
    marketValue: number;
    unrealizedPnL: number;
    realizedPnL: number;
    dividendsEarned: number;
    returnPct: number;
  }>;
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
  contributions: Array<{
    stockId: string;
    symbol: string;
    exchange: Exchange;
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
  }>;
  warnings: string[];
}

export interface SyncStatusResponse {
  isBatchRunning: boolean;
  lastBatchRunAt: string | null;
  lastSyncedAt: string | null;
  latestTradingDate: string | null;
  primaryProvider: string;
  fallbackProvider: string;
  stocks: Array<{
    stockId: string;
    symbol: string;
    exchange: Exchange;
    companyName: string;
    syncStatus: string;
    syncMessage: string | null;
    dataSource: string | null;
    latestTradingDate: string | null;
    lastSyncedAt: string | null;
  }>;
}
