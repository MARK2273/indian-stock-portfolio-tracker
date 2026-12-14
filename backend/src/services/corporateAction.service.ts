import { CorporateActionType, type CorporateAction, type Exchange } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { formatDateStr, toUtcDate } from '../lib/dates.js';
import { logger } from '../lib/logger.js';
import { marketDataService, type TejHqActionRow } from './marketData.service.js';

export interface CorporateActionSummary {
  actions: Array<{
    id: string;
    actionType: CorporateActionType;
    exDate: string;
    recordDate: string | null;
    ratio: string | null;
    ratioNum: number | null;
    ratioDen: number | null;
    dividendPerShare: number | null;
    description: string;
    dataSource: string;
  }>;
  coverageStatus: 'AVAILABLE' | 'UNAVAILABLE' | 'HAS_COMPLEX_EVENTS';
  warnings: string[];
}

function mapActionType(rawType: string): CorporateActionType {
  const normalized = rawType.trim().toLowerCase();
  if (normalized === 'split') return CorporateActionType.SPLIT;
  if (normalized === 'bonus') return CorporateActionType.BONUS;
  if (normalized === 'dividend') return CorporateActionType.DIVIDEND;
  if (normalized === 'rights') return CorporateActionType.RIGHTS;
  if (normalized === 'merger' || normalized === 'demerger') return CorporateActionType.MERGER;
  if (normalized === 'symbol_change') return CorporateActionType.SYMBOL_CHANGE;
  return CorporateActionType.OTHER;
}

function computeActionMultiplier(action: {
  actionType: CorporateActionType;
  ratioNum: unknown;
  ratioDen: unknown;
  description: string;
}): number {
  if (action.actionType === CorporateActionType.SPLIT) {
    const fromVal = action.ratioNum !== null && action.ratioNum !== undefined ? Number(action.ratioNum) : null;
    const toVal = action.ratioDen !== null && action.ratioDen !== undefined ? Number(action.ratioDen) : null;
    if (fromVal && toVal && toVal > 0 && fromVal > 0) {
      return fromVal / toVal;
    }
    const match = action.description.match(/from\s+rs\.?\s*(\d+(?:\.\d+)?).*?to\s+re?s?\.?\s*(\d+(?:\.\d+)?)/i);
    if (match) {
      const f = Number(match[1]);
      const t = Number(match[2]);
      if (f > 0 && t > 0) return f / t;
    }
  }

  if (action.actionType === CorporateActionType.BONUS) {
    const num = action.ratioNum !== null && action.ratioNum !== undefined ? Number(action.ratioNum) : null;
    const den = action.ratioDen !== null && action.ratioDen !== undefined ? Number(action.ratioDen) : null;
    if (num !== null && den !== null && den > 0 && num > 0) {
      return (num + den) / den;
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

export const corporateActionService = {
  async syncCorporateActionsForStock(stockId: string): Promise<{ count: number; unavailable: boolean }> {
    const stock = await prisma.stock.findUnique({ where: { id: stockId } });
    if (!stock) {
      return { count: 0, unavailable: true };
    }

    try {
      const rawRows: TejHqActionRow[] = await marketDataService.fetchTejActions(stock.symbol);
      // Match exchange rows; for BSE also include NSE split/bonus if same ISIN to avoid missing pre-2024 BSE splits
      const exchangeRows = rawRows.filter((row) => row.exchange === stock.exchange);
      const isinRows =
        stock.exchange === 'BSE' && stock.isin
          ? rawRows.filter(
              (row) =>
                row.isin === stock.isin &&
                (row.type === 'split' || row.type === 'bonus' || row.type === 'merger'),
            )
          : [];

      const combined = [...exchangeRows];
      const seenKeys = new Set(
        combined.map((r) => `${r.ex_date}:${r.type}:${r.raw_subject}`),
      );
      for (const extra of isinRows) {
        const key = `${extra.ex_date}:${extra.type}:${extra.raw_subject}`;
        if (!seenKeys.has(key)) {
          combined.push(extra);
          seenKeys.add(key);
        }
      }

      if (combined.length === 0) {
        return { count: 0, unavailable: false };
      }

      const records = combined.map((row) => {
        const actionType = mapActionType(row.type);
        let ratioNum: number | null = row.ratio_num ?? null;
        let ratioDen: number | null = row.ratio_den ?? null;
        let ratioStr: string | null = null;

        if (actionType === CorporateActionType.SPLIT && row.face_value_from && row.face_value_to) {
          ratioNum = row.face_value_from;
          ratioDen = row.face_value_to;
          ratioStr = `${row.face_value_from}:${row.face_value_to}`;
        } else if (row.ratio_num && row.ratio_den) {
          ratioStr = `${row.ratio_num}:${row.ratio_den}`;
        }

        return {
          stockId: stock.id,
          actionType,
          exDate: toUtcDate(row.ex_date),
          recordDate: row.record_date ? toUtcDate(row.record_date) : null,
          ratio: ratioStr,
          ratioNum,
          ratioDen,
          dividendPerShare: typeof row.cash_amount === 'number' ? row.cash_amount : null,
          description: row.raw_subject || `${row.type} on ${row.ex_date}`,
          dataSource: 'TEJHQ',
          fetchedAt: new Date(),
        };
      });

      await prisma.corporateAction.createMany({
        data: records,
        skipDuplicates: true,
      });

      return { count: records.length, unavailable: false };
    } catch (err) {
      logger.warn('Failed to fetch corporate actions from TejHQ', {
        stockId,
        symbol: stock.symbol,
        exchange: stock.exchange,
        error: err instanceof Error ? err.message : String(err),
      });
      return { count: 0, unavailable: true };
    }
  },

  async getCorporateActionsSummary(stockId: string): Promise<CorporateActionSummary> {
    const stock = await prisma.stock.findUnique({ where: { id: stockId } });
    const actions = await prisma.corporateAction.findMany({
      where: { stockId },
      orderBy: { exDate: 'desc' },
    });

    const warnings: string[] = [];
    let coverageStatus: CorporateActionSummary['coverageStatus'] = 'AVAILABLE';

    if (!stock?.lastSyncedAt) {
      coverageStatus = 'UNAVAILABLE';
      warnings.push('Corporate actions have not been synchronized yet for this security.');
    }

    const complexEvents = actions.filter(
      (a) =>
        a.actionType === CorporateActionType.RIGHTS ||
        a.actionType === CorporateActionType.MERGER ||
        a.actionType === CorporateActionType.SYMBOL_CHANGE,
    );
    if (complexEvents.length > 0) {
      coverageStatus = 'HAS_COMPLEX_EVENTS';
      warnings.push(
        `Contains ${complexEvents.length} complex corporate event(s) (rights/merger/demerger). Quantity and cost adjustments only reflect standard splits and bonuses.`,
      );
    }

    if (stock?.isDelisted || stock?.successorSymbol) {
      warnings.push(
        stock.successorSymbol
          ? `Symbol restructured or succeeded by ${stock.successorSymbol}. Historical prices stop at the last trading date of ${stock.symbol}.`
          : `This security may be delisted or suspended; historical prices end at the last exchange trading day.`,
      );
    }

    return {
      actions: actions.map((a) => ({
        id: a.id,
        actionType: a.actionType,
        exDate: formatDateStr(a.exDate),
        recordDate: a.recordDate ? formatDateStr(a.recordDate) : null,
        ratio: a.ratio,
        ratioNum: a.ratioNum !== null ? Number(a.ratioNum) : null,
        ratioDen: a.ratioDen !== null ? Number(a.ratioDen) : null,
        dividendPerShare: a.dividendPerShare !== null ? Number(a.dividendPerShare) : null,
        description: a.description,
        dataSource: a.dataSource,
      })),
      coverageStatus,
      warnings,
    };
  },

  /**
   * Given a lot bought on `purchaseDate` and evaluated on `targetDate` (raw exchange close),
   * computes the split/bonus quantity multiplier and cash dividends earned on that lot.
   */
  evaluateLotCorporateActions(
    actions: CorporateAction[],
    purchaseDateStr: string,
    targetDateStr: string,
    originalQty: number,
  ): {
    splitBonusMultiplier: number;
    adjustedQty: number;
    dividendCashEarned: number;
    appliedEvents: Array<{ type: string; exDate: string; ratio: string | null; multiplier: number }>;
    complexEventWarnings: string[];
  } {
    // Chronological order so dividends between purchaseDate and targetDate use the share count held on each exDate
    const relevant = actions
      .filter((a) => {
        const exStr = formatDateStr(a.exDate);
        return exStr > purchaseDateStr && exStr <= targetDateStr;
      })
      .sort((a, b) => formatDateStr(a.exDate).localeCompare(formatDateStr(b.exDate)));

    let multiplier = 1;
    let dividendCashEarned = 0;
    const appliedEvents: Array<{ type: string; exDate: string; ratio: string | null; multiplier: number }> = [];
    const complexEventWarnings: string[] = [];

    for (const action of relevant) {
      const exStr = formatDateStr(action.exDate);
      if (
        action.actionType === CorporateActionType.SPLIT ||
        action.actionType === CorporateActionType.BONUS
      ) {
        const m = computeActionMultiplier(action);
        if (m !== 1) {
          multiplier *= m;
          appliedEvents.push({
            type: action.actionType,
            exDate: exStr,
            ratio: action.ratio,
            multiplier: m,
          });
        }
      } else if (action.actionType === CorporateActionType.DIVIDEND) {
        const dps = action.dividendPerShare !== null ? Number(action.dividendPerShare) : 0;
        if (dps > 0) {
          dividendCashEarned += originalQty * multiplier * dps;
        }
      } else if (
        action.actionType === CorporateActionType.RIGHTS ||
        action.actionType === CorporateActionType.MERGER
      ) {
        complexEventWarnings.push(
          `${action.actionType} on ${exStr} (${action.description}) is not auto-adjusted in cost basis.`,
        );
      }
    }

    return {
      splitBonusMultiplier: multiplier,
      adjustedQty: originalQty * multiplier,
      dividendCashEarned,
      appliedEvents,
      complexEventWarnings,
    };
  },
};
