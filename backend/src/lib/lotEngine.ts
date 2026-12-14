import { CorporateActionType, Exchange } from '@prisma/client';

export type CostBasisMethod = 'FIFO' | 'WEIGHTED_AVERAGE';

export interface LotPurchaseInput {
  id: string;
  purchaseDate: string; // YYYY-MM-DD
  quantity: number;
  pricePerShare: number;
  charges: number;
  notes?: string | null;
}

export interface LotSaleInput {
  id: string;
  saleDate: string; // YYYY-MM-DD
  quantity: number;
  pricePerShare: number;
  charges: number;
}

export interface LotActionInput {
  id: string;
  actionType: CorporateActionType;
  exDate: string; // YYYY-MM-DD
  ratio: string | null;
  ratioNum: number | null;
  ratioDen: number | null;
  dividendPerShare: number | null;
  description: string;
}

export interface OpenLotState {
  purchaseId: string;
  purchaseDate: string;
  originalQuantity: number;
  originalPricePerShare: number;
  originalCharges: number;
  adjustedQuantity: number;
  remainingCost: number;
  splitBonusMultiplier: number;
  appliedActions: Array<{
    actionType: CorporateActionType;
    exDate: string;
    ratio: string | null;
    multiplier: number;
  }>;
  notes?: string | null;
}

export interface RealizedSaleRecord {
  saleId: string;
  saleDate: string;
  quantity: number;
  pricePerShare: number;
  grossProceeds: number;
  allocatedCost: number;
  charges: number;
  realizedPnL: number;
}

export interface DividendPayoutRecord {
  actionId: string;
  exDate: string;
  dividendPerShare: number;
  eligibleShares: number;
  totalCashDividend: number;
  description: string;
}

export interface LotLedgerResult {
  asOfDate: string;
  openLots: OpenLotState[];
  totalOriginalPurchasedQty: number;
  totalAdjustedRemainingQty: number;
  totalRemainingCost: number;
  weightedAvgCostPerShare: number;
  realizedSales: RealizedSaleRecord[];
  totalRealizedPnL: number;
  totalRealizedProceeds: number;
  totalRealizedCost: number;
  dividends: DividendPayoutRecord[];
  totalDividendsEarned: number;
  complexEventWarnings: string[];
}

export interface EstimatedChargesBreakdown {
  stt: number;
  exchangeTxnCharge: number;
  sebiFee: number;
  gst: number;
  dpCharge: number;
  totalEstimatedCharges: number;
}

export function getSplitBonusMultiplier(action: LotActionInput): number {
  if (action.actionType === CorporateActionType.SPLIT) {
    if (action.ratioNum && action.ratioDen && action.ratioNum > 0 && action.ratioDen > 0) {
      return action.ratioNum / action.ratioDen;
    }
    const match = action.description.match(/from\s+rs\.?\s*(\d+(?:\.\d+)?).*?to\s+re?s?\.?\s*(\d+(?:\.\d+)?)/i);
    if (match) {
      const f = Number(match[1]);
      const t = Number(match[2]);
      if (f > 0 && t > 0) return f / t;
    }
  }

  if (action.actionType === CorporateActionType.BONUS) {
    if (action.ratioNum && action.ratioDen && action.ratioNum > 0 && action.ratioDen > 0) {
      return (action.ratioNum + action.ratioDen) / action.ratioDen;
    }
    const match = action.description.match(/bonus\s+(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/i);
    if (match) {
      const n = Number(match[1]);
      const d = Number(match[2]);
      if (n > 0 && d > 0) return (n + d) / d;
    }
  }

  return 1;
}

interface TimelineEvent {
  date: string;
  order: number; // 0 = corporate action, 1 = purchase, 2 = sale
  kind: 'ACTION' | 'PURCHASE' | 'SALE';
  action?: LotActionInput;
  purchase?: LotPurchaseInput;
  sale?: LotSaleInput;
}

/**
 * Computes exact open lots, split/bonus adjustments, realized sales, and dividend cashflows
 * up to `asOfDate` (inclusive).
 */
export function computeLotLedger(params: {
  purchases: LotPurchaseInput[];
  sales: LotSaleInput[];
  actions: LotActionInput[];
  asOfDate: string;
  costBasisMethod?: CostBasisMethod;
}): LotLedgerResult {
  const { purchases, sales, actions, asOfDate, costBasisMethod = 'FIFO' } = params;

  const events: TimelineEvent[] = [];

  for (const a of actions) {
    if (a.exDate <= asOfDate) {
      events.push({ date: a.exDate, order: 0, kind: 'ACTION', action: a });
    }
  }
  for (const p of purchases) {
    if (p.purchaseDate <= asOfDate) {
      events.push({ date: p.purchaseDate, order: 1, kind: 'PURCHASE', purchase: p });
    }
  }
  for (const s of sales) {
    if (s.saleDate <= asOfDate) {
      events.push({ date: s.saleDate, order: 2, kind: 'SALE', sale: s });
    }
  }

  events.sort((a, b) => {
    const cmp = a.date.localeCompare(b.date);
    return cmp !== 0 ? cmp : a.order - b.order;
  });

  const openLots: OpenLotState[] = [];
  const realizedSales: RealizedSaleRecord[] = [];
  const dividends: DividendPayoutRecord[] = [];
  const complexEventWarnings: string[] = [];
  let totalOriginalPurchasedQty = 0;

  for (const ev of events) {
    if (ev.kind === 'ACTION' && ev.action) {
      const act = ev.action;
      const totalOpenQty = openLots.reduce((sum, l) => sum + l.adjustedQuantity, 0);
      if (totalOpenQty <= 1e-9) {
        continue;
      }

      if (act.actionType === CorporateActionType.SPLIT || act.actionType === CorporateActionType.BONUS) {
        const mult = getSplitBonusMultiplier(act);
        if (mult !== 1) {
          for (const lot of openLots) {
            if (lot.adjustedQuantity > 1e-9) {
              lot.adjustedQuantity *= mult;
              lot.splitBonusMultiplier *= mult;
              lot.appliedActions.push({
                actionType: act.actionType,
                exDate: act.exDate,
                ratio: act.ratio,
                multiplier: mult,
              });
            }
          }
        }
      } else if (act.actionType === CorporateActionType.DIVIDEND) {
        const dps = act.dividendPerShare ?? 0;
        if (dps > 0) {
          dividends.push({
            actionId: act.id,
            exDate: act.exDate,
            dividendPerShare: dps,
            eligibleShares: totalOpenQty,
            totalCashDividend: totalOpenQty * dps,
            description: act.description,
          });
        }
      } else if (
        act.actionType === CorporateActionType.RIGHTS ||
        act.actionType === CorporateActionType.MERGER ||
        act.actionType === CorporateActionType.SYMBOL_CHANGE
      ) {
        complexEventWarnings.push(
          `${act.actionType} on ${act.exDate}: ${act.description} (manual review recommended; cost basis not auto-adjusted).`,
        );
      }
    } else if (ev.kind === 'PURCHASE' && ev.purchase) {
      const p = ev.purchase;
      totalOriginalPurchasedQty += p.quantity;
      const totalCost = p.quantity * p.pricePerShare + p.charges;
      openLots.push({
        purchaseId: p.id,
        purchaseDate: p.purchaseDate,
        originalQuantity: p.quantity,
        originalPricePerShare: p.pricePerShare,
        originalCharges: p.charges,
        adjustedQuantity: p.quantity,
        remainingCost: totalCost,
        splitBonusMultiplier: 1,
        appliedActions: [],
        notes: p.notes ?? null,
      });
    } else if (ev.kind === 'SALE' && ev.sale) {
      const s = ev.sale;
      const allocated = allocateSaleFromOpenLots(openLots, s.quantity, costBasisMethod, true);
      const grossProceeds = s.quantity * s.pricePerShare;
      const realizedPnL = grossProceeds - allocated.allocatedCost - s.charges;
      realizedSales.push({
        saleId: s.id,
        saleDate: s.saleDate,
        quantity: s.quantity,
        pricePerShare: s.pricePerShare,
        grossProceeds,
        allocatedCost: allocated.allocatedCost,
        charges: s.charges,
        realizedPnL,
      });
    }
  }

  const activeLots = openLots.filter((l) => l.adjustedQuantity > 1e-8);
  const totalAdjustedRemainingQty = activeLots.reduce((sum, l) => sum + l.adjustedQuantity, 0);
  const totalRemainingCost = activeLots.reduce((sum, l) => sum + l.remainingCost, 0);
  const weightedAvgCostPerShare =
    totalAdjustedRemainingQty > 0 ? totalRemainingCost / totalAdjustedRemainingQty : 0;

  const totalRealizedProceeds = realizedSales.reduce((sum, r) => sum + r.grossProceeds, 0);
  const totalRealizedCost = realizedSales.reduce((sum, r) => sum + r.allocatedCost, 0);
  const totalRealizedPnL = realizedSales.reduce((sum, r) => sum + r.realizedPnL, 0);
  const totalDividendsEarned = dividends.reduce((sum, d) => sum + d.totalCashDividend, 0);

  return {
    asOfDate,
    openLots: activeLots,
    totalOriginalPurchasedQty,
    totalAdjustedRemainingQty,
    totalRemainingCost,
    weightedAvgCostPerShare,
    realizedSales,
    totalRealizedPnL,
    totalRealizedProceeds,
    totalRealizedCost,
    dividends,
    totalDividendsEarned,
    complexEventWarnings,
  };
}

export interface AllocatedLotSlice {
  purchaseId: string;
  purchaseDate: string;
  quantityAllocated: number;
  allocatedCost: number;
  effectiveCostPerShare: number;
  splitBonusMultiplier: number;
}

export function allocateSaleFromOpenLots(
  openLots: OpenLotState[],
  quantityToSell: number,
  method: CostBasisMethod,
  mutateLots = false,
): {
  allocatedCost: number;
  slices: AllocatedLotSlice[];
  remainingOpenQtyAfterSale: number;
} {
  const workingLots = mutateLots
    ? openLots
    : openLots.map((l) => ({
        ...l,
        appliedActions: [...l.appliedActions],
      }));

  const totalAvailable = workingLots.reduce((sum, l) => sum + l.adjustedQuantity, 0);
  if (quantityToSell > totalAvailable + 1e-6) {
    throw new Error(
      `Insufficient available quantity: requested ${quantityToSell.toFixed(4)}, available ${totalAvailable.toFixed(4)}`,
    );
  }

  const slices: AllocatedLotSlice[] = [];
  let allocatedCost = 0;

  if (method === 'FIFO') {
    let remainingToSell = quantityToSell;
    for (const lot of workingLots) {
      if (remainingToSell <= 1e-8) break;
      if (lot.adjustedQuantity <= 1e-8) continue;

      const take = Math.min(lot.adjustedQuantity, remainingToSell);
      const proportion = take / lot.adjustedQuantity;
      const costPart = lot.remainingCost * proportion;

      allocatedCost += costPart;
      slices.push({
        purchaseId: lot.purchaseId,
        purchaseDate: lot.purchaseDate,
        quantityAllocated: take,
        allocatedCost: costPart,
        effectiveCostPerShare: take > 0 ? costPart / take : 0,
        splitBonusMultiplier: lot.splitBonusMultiplier,
      });

      lot.adjustedQuantity -= take;
      lot.remainingCost -= costPart;
      remainingToSell -= take;
    }
  } else {
    // WEIGHTED_AVERAGE: consume proportionally across all open lots
    if (totalAvailable > 0) {
      const fraction = Math.min(1, quantityToSell / totalAvailable);
      for (const lot of workingLots) {
        if (lot.adjustedQuantity <= 1e-8) continue;
        const take = lot.adjustedQuantity * fraction;
        const costPart = lot.remainingCost * fraction;

        allocatedCost += costPart;
        slices.push({
          purchaseId: lot.purchaseId,
          purchaseDate: lot.purchaseDate,
          quantityAllocated: take,
          allocatedCost: costPart,
          effectiveCostPerShare: take > 0 ? costPart / take : 0,
          splitBonusMultiplier: lot.splitBonusMultiplier,
        });

        lot.adjustedQuantity -= take;
        lot.remainingCost -= costPart;
      }
    }
  }

  const remainingOpenQtyAfterSale = workingLots.reduce(
    (sum, l) => sum + (l.adjustedQuantity > 1e-8 ? l.adjustedQuantity : 0),
    0,
  );

  return {
    allocatedCost,
    slices,
    remainingOpenQtyAfterSale,
  };
}

/**
 * Estimates Indian equity delivery sell transaction charges (STT, exchange fee, SEBI fee, GST, DP charge).
 */
export function estimateIndianDeliverySellCharges(
  saleValue: number,
  exchange: Exchange,
  hasNonZeroSale = true,
): EstimatedChargesBreakdown {
  if (!hasNonZeroSale || saleValue <= 0) {
    return {
      stt: 0,
      exchangeTxnCharge: 0,
      sebiFee: 0,
      gst: 0,
      dpCharge: 0,
      totalEstimatedCharges: 0,
    };
  }

  const stt = Math.round(saleValue * 0.001); // 0.1% STT on delivery equity sell (rounded to nearest INR)
  const exchangeRate = exchange === Exchange.NSE ? 0.0000297 : 0.0000375;
  const exchangeTxnCharge = Number((saleValue * exchangeRate).toFixed(2));
  const sebiFee = Number((saleValue * 0.000001).toFixed(2)); // ₹10 per crore
  const gst = Number(((exchangeTxnCharge + sebiFee) * 0.18).toFixed(2));
  const dpCharge = 15.34; // Standard CDSL/NSDL DP sell charge (₹13 + 18% GST)

  const totalEstimatedCharges = Number(
    (stt + exchangeTxnCharge + sebiFee + gst + dpCharge).toFixed(2),
  );

  return {
    stt,
    exchangeTxnCharge,
    sebiFee,
    gst,
    dpCharge,
    totalEstimatedCharges,
  };
}
