import { describe, expect, it } from 'vitest';
import { CorporateActionType, Exchange } from '@prisma/client';
import {
  allocateSaleFromOpenLots,
  computeLotLedger,
  estimateIndianDeliverySellCharges,
} from './lotEngine.js';

describe('lotEngine financial calculations', () => {
  it('computes FIFO and Weighted Average cost basis accurately across multiple lots', () => {
    const ledger = computeLotLedger({
      purchases: [
        { id: 'p1', purchaseDate: '2022-12-12', quantity: 10, pricePerShare: 420, charges: 20 },
        { id: 'p2', purchaseDate: '2023-03-15', quantity: 5, pricePerShare: 390, charges: 10 },
        { id: 'p3', purchaseDate: '2024-01-10', quantity: 5, pricePerShare: 450, charges: 15 },
      ],
      sales: [],
      actions: [],
      asOfDate: '2025-07-15',
    });

    expect(ledger.totalAdjustedRemainingQty).toBe(20);
    expect(ledger.totalRemainingCost).toBeCloseTo(4220 + 1960 + 2265, 4); // 8445
    expect(ledger.weightedAvgCostPerShare).toBeCloseTo(8445 / 20, 4); // 422.25

    // FIFO partial sale of 12 shares: consumes all 10 from p1 (4220) + 2 from p2 (2/5 * 1960 = 784)
    const fifo = allocateSaleFromOpenLots(ledger.openLots, 12, 'FIFO');
    expect(fifo.allocatedCost).toBeCloseTo(5004, 4);
    expect(fifo.remainingOpenQtyAfterSale).toBeCloseTo(8, 4);

    // Weighted Average partial sale of 12 shares: 12/20 * 8445 = 5067
    const wavg = allocateSaleFromOpenLots(ledger.openLots, 12, 'WEIGHTED_AVERAGE');
    expect(wavg.allocatedCost).toBeCloseTo(5067, 4);
    expect(wavg.remainingOpenQtyAfterSale).toBeCloseTo(8, 4);
  });

  it('adjusts share quantity and per-share cost for stock splits and 1:1 bonuses', () => {
    const ledger = computeLotLedger({
      purchases: [
        { id: 'p1', purchaseDate: '2022-01-05', quantity: 10, pricePerShare: 1000, charges: 0 },
      ],
      sales: [],
      actions: [
        {
          id: 'a1',
          actionType: CorporateActionType.SPLIT,
          exDate: '2022-07-28',
          ratio: '10:1',
          ratioNum: 10,
          ratioDen: 1,
          dividendPerShare: null,
          description: 'Face Value Split from Rs 10 to Re 1',
        },
        {
          id: 'a2',
          actionType: CorporateActionType.BONUS,
          exDate: '2023-09-01',
          ratio: '1:1',
          ratioNum: 1,
          ratioDen: 1,
          dividendPerShare: null,
          description: 'Bonus 1:1',
        },
        {
          id: 'a3',
          actionType: CorporateActionType.DIVIDEND,
          exDate: '2024-06-10',
          ratio: null,
          ratioNum: null,
          ratioDen: null,
          dividendPerShare: 4,
          description: 'Final Dividend Rs 4',
        },
      ],
      asOfDate: '2025-01-01',
    });

    // 10 shares -> 10x split (100 shares) -> 1:1 bonus (200 shares), cost remains 10,000
    expect(ledger.totalAdjustedRemainingQty).toBe(200);
    expect(ledger.totalRemainingCost).toBe(10000);
    expect(ledger.weightedAvgCostPerShare).toBe(50);
    // Dividend Rs 4 on 200 shares = Rs 800
    expect(ledger.totalDividendsEarned).toBe(800);
  });

  it('estimates Indian equity delivery sell charges transparently', () => {
    const charges = estimateIndianDeliverySellCharges(100000, Exchange.NSE, true);
    expect(charges.stt).toBe(100); // 0.1%
    expect(charges.dpCharge).toBe(15.34);
    expect(charges.totalEstimatedCharges).toBeGreaterThan(118);
  });
});
