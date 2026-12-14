import axios, { AxiosError, type AxiosInstance } from 'axios';
import { Exchange } from '@prisma/client';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { addDaysStr, formatDateStr, todayIstDateStr } from '../lib/dates.js';

export interface TejHqOhlcvRow {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  last: number;
  prev_close: number;
  volume: number;
  turnover: number;
  trades: number;
}

export interface TejHqAdjustedRow {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  last?: number;
  prev_close?: number;
  volume: number;
  turnover?: number;
  trades?: number;
  adj_factor_cumulative?: number;
  adj_close?: number;
}

export interface TejHqSymbolSpan {
  isin: string;
  symbol: string;
  valid_from: string;
  valid_to: string;
  trading_days: number;
}

export interface TejHqSnapshotRow {
  symbol: string;
  series: string;
  isin: string;
  name: string;
  open: number;
  high: number;
  low: number;
  close: number;
  last: number;
  prev_close: number;
  volume: number;
  turnover: number;
  trades: number;
}

export interface TejHqActionRow {
  exchange: 'NSE' | 'BSE';
  symbol: string;
  isin: string;
  company: string;
  ex_date: string;
  record_date?: string | null;
  type: string;
  ratio_num?: number | null;
  ratio_den?: number | null;
  cash_amount?: number | null;
  face_value_from?: number | null;
  face_value_to?: number | null;
  raw_subject: string;
}

export interface NormalizedOhlcvBar {
  tradingDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  previousClose: number | null;
  volume: number;
  adjustedClose: number | null;
  adjFactorCumulative: number | null;
  dataSource: 'TEJHQ' | 'TEJHQ_ADJUSTED' | 'YAHOO_FINANCE';
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        longName?: string;
        shortName?: string;
        exchangeName?: string;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
        adjclose?: Array<{
          adjclose?: Array<number | null>;
        }>;
      };
    }>;
    error?: { code?: string; description?: string } | null;
  };
}

class RequestThrottler {
  private lastRequestMs = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly minIntervalMs: number) {}

  schedule<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      const now = Date.now();
      const waitMs = Math.max(0, this.lastRequestMs + this.minIntervalMs - now);
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
      this.lastRequestMs = Date.now();
      return fn();
    });
    this.queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }
}

const tejThrottler = new RequestThrottler(env.TEJHQ_API_KEY.trim() ? 220 : 650);
const yahooThrottler = new RequestThrottler(350);

const tejClient: AxiosInstance = axios.create({
  baseURL: env.TEJHQ_BASE_URL,
  timeout: 15000,
  headers: {
    'User-Agent': 'IndianPortfolioTracker/1.0 (+https://tejhq.dev)',
    Accept: 'application/json',
  },
});

const yahooClient: AxiosInstance = axios.create({
  baseURL: 'https://query1.finance.yahoo.com',
  timeout: 15000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    Accept: 'application/json',
  },
});

async function withRetry<T>(
  operationName: string,
  fn: () => Promise<T>,
  maxRetries = 3,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt += 1;
      const axiosErr = err as AxiosError;
      const status = axiosErr.response?.status;
      const retryable =
        status === 429 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        axiosErr.code === 'ECONNRESET' ||
        axiosErr.code === 'ETIMEDOUT';

      if (!retryable || attempt > maxRetries) {
        throw err;
      }

      const retryAfterHeader = axiosErr.response?.headers?.['retry-after'];
      const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const backoffMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(15000, retryAfterSec * 1000)
        : Math.min(10000, (status === 429 ? 1500 : 500) * 2 ** (attempt - 1));
      logger.warn(`Retrying ${operationName} after transient error`, {
        attempt,
        status,
        backoffMs,
      });
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
}

export const marketDataService = {
  hasTejApiKey(): boolean {
    return env.TEJHQ_API_KEY.trim().length > 0;
  },

  async fetchTejOhlcv(
    exchange: Exchange,
    symbol: string,
    from: string,
    to: string,
  ): Promise<NormalizedOhlcvBar[]> {
    const exLower = exchange.toLowerCase();
    const upperSymbol = symbol.toUpperCase().trim();

    // If an optional free API key is present, /v1/adjusted returns raw OHLCV plus adj_close and adj_factor_cumulative
    if (this.hasTejApiKey()) {
      try {
        const rows = await withRetry(`TejHQ adjusted ${exchange}:${upperSymbol}`, () =>
          tejThrottler.schedule(async () => {
            const res = await tejClient.get<{ data: TejHqAdjustedRow[] }>(
              `/v1/adjusted/${exLower}/${encodeURIComponent(upperSymbol)}`,
              {
                params: { from, to },
                headers: { Authorization: `Bearer ${env.TEJHQ_API_KEY.trim()}` },
              },
            );
            return res.data.data ?? [];
          }),
        );

        if (rows.length > 0) {
          return rows.map((row, idx) => {
            const derivedPrevClose =
              typeof row.prev_close === 'number' && Number.isFinite(row.prev_close)
                ? row.prev_close
                : idx > 0
                  ? rows[idx - 1].close
                  : null;
            return {
              tradingDate: row.date,
              open: row.open,
              high: row.high,
              low: row.low,
              close: row.close,
              previousClose: derivedPrevClose,
              volume: Math.max(0, Math.round(row.volume ?? 0)),
              adjustedClose: typeof row.adj_close === 'number' ? row.adj_close : null,
              adjFactorCumulative:
                typeof row.adj_factor_cumulative === 'number' ? row.adj_factor_cumulative : null,
              dataSource: 'TEJHQ_ADJUSTED' as const,
            };
          });
        }
      } catch (err) {
        const status = (err as AxiosError).response?.status;
        logger.warn('TejHQ /v1/adjusted failed, falling back to keyless /v1/ohlcv', {
          exchange,
          symbol: upperSymbol,
          status,
        });
      }
    }

    const rows = await withRetry(`TejHQ ohlcv ${exchange}:${upperSymbol}`, () =>
      tejThrottler.schedule(async () => {
        const res = await tejClient.get<{ data: TejHqOhlcvRow[] }>(
          `/v1/ohlcv/${exLower}/${encodeURIComponent(upperSymbol)}`,
          { params: { from, to } },
        );
        return res.data.data ?? [];
      }),
    );

    return rows.map((row) => ({
      tradingDate: row.date,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
      previousClose: Number.isFinite(row.prev_close) ? row.prev_close : null,
      volume: Math.max(0, Math.round(row.volume ?? 0)),
      adjustedClose: null,
      adjFactorCumulative: null,
      dataSource: 'TEJHQ',
    }));
  },

  async fetchTejSnapshot(exchange: Exchange, date: string): Promise<TejHqSnapshotRow[]> {
    const exLower = exchange.toLowerCase();
    return withRetry(`TejHQ snapshot ${exchange} ${date}`, () =>
      tejThrottler.schedule(async () => {
        const res = await tejClient.get<{ data: TejHqSnapshotRow[] }>(
          `/v1/snapshot/${exLower}`,
          { params: { date } },
        );
        return res.data.data ?? [];
      }),
    );
  },

  async fetchLatestTradingSnapshot(exchange: Exchange): Promise<{
    tradingDate: string;
    rows: TejHqSnapshotRow[];
  }> {
    const today = todayIstDateStr();
    const lookbackFrom = addDaysStr(today, -14);
    const probeSymbol = exchange === Exchange.NSE ? 'RELIANCE' : 'TCS';

    try {
      // One tiny OHLCV request identifies the exact latest published trading date on TejHQ
      const probeBars = await this.fetchTejOhlcv(exchange, probeSymbol, lookbackFrom, today);
      if (probeBars.length > 0) {
        const latestDate = probeBars[probeBars.length - 1].tradingDate;
        const rows = await this.fetchTejSnapshot(exchange, latestDate);
        if (rows.length > 0) {
          return { tradingDate: latestDate, rows };
        }
      }
    } catch (err) {
      logger.warn('Fast latest-date probe failed, falling back to weekday probe', {
        exchange,
        err: err instanceof Error ? err.message : String(err),
      });
    }

    for (let offset = 0; offset < 10; offset += 1) {
      const candidate = addDaysStr(today, -offset);
      const dayOfWeek = new Date(`${candidate}T00:00:00Z`).getUTCDay();
      if (dayOfWeek === 0 || dayOfWeek === 6) continue; // skip weekends
      try {
        const rows = await this.fetchTejSnapshot(exchange, candidate);
        if (rows.length > 0) {
          return { tradingDate: candidate, rows };
        }
      } catch (err) {
        logger.warn('Snapshot probe failed for date', { exchange, candidate, err: String(err) });
      }
    }
    return { tradingDate: today, rows: [] };
  },

  async fetchTejActions(symbol: string): Promise<TejHqActionRow[]> {
    const upperSymbol = symbol.toUpperCase().trim();
    return withRetry(`TejHQ actions ${upperSymbol}`, () =>
      tejThrottler.schedule(async () => {
        const res = await tejClient.get<{ data: TejHqActionRow[] }>(
          `/v1/actions/${encodeURIComponent(upperSymbol)}`,
        );
        return res.data.data ?? [];
      }),
    );
  },

  async fetchTejSymbolHistory(
    exchange: Exchange,
    params: { symbol?: string; isin?: string },
  ): Promise<TejHqSymbolSpan[]> {
    if (!this.hasTejApiKey()) return [];
    const exLower = exchange.toLowerCase();
    return withRetry(`TejHQ symbols ${exchange}:${params.isin ?? params.symbol ?? ''}`, () =>
      tejThrottler.schedule(async () => {
        const res = await tejClient.get<{ data: TejHqSymbolSpan[] }>(`/v1/symbols/${exLower}`, {
          params: {
            ...(params.isin ? { isin: params.isin } : {}),
            ...(params.symbol ? { symbol: params.symbol.toUpperCase().trim() } : {}),
          },
          headers: { Authorization: `Bearer ${env.TEJHQ_API_KEY.trim()}` },
        });
        return res.data.data ?? [];
      }),
    );
  },

  async fetchYahooOhlcv(
    exchange: Exchange,
    symbol: string,
    from: string,
    to: string,
  ): Promise<NormalizedOhlcvBar[]> {
    const suffix = exchange === Exchange.NSE ? '.NS' : '.BO';
    const yahooSymbol = `${symbol.toUpperCase().trim()}${suffix}`;
    const period1 = Math.floor(new Date(`${from}T00:00:00Z`).getTime() / 1000);
    const period2 = Math.floor(new Date(`${addDaysStr(to, 1)}T00:00:00Z`).getTime() / 1000);

    return withRetry(`Yahoo chart ${yahooSymbol}`, () =>
      yahooThrottler.schedule(async () => {
        const res = await yahooClient.get<YahooChartResponse>(
          `/v8/finance/chart/${encodeURIComponent(yahooSymbol)}`,
          {
            params: {
              period1,
              period2,
              interval: '1d',
              includeAdjustedClose: 'true',
            },
          },
        );

        const result = res.data.chart?.result?.[0];
        if (!result?.timestamp || !result.indicators?.quote?.[0]) {
          return [];
        }

        const timestamps = result.timestamp;
        const quote = result.indicators.quote[0];
        const adj = result.indicators.adjclose?.[0]?.adjclose ?? [];
        const bars: NormalizedOhlcvBar[] = [];
        let prevClose: number | null = null;

        for (let i = 0; i < timestamps.length; i += 1) {
          const ts = timestamps[i];
          const close = quote.close?.[i];
          const open = quote.open?.[i];
          const high = quote.high?.[i];
          const low = quote.low?.[i];
          if (
            typeof ts !== 'number' ||
            typeof close !== 'number' ||
            !Number.isFinite(close) ||
            close <= 0
          ) {
            continue;
          }
          // Yahoo timestamps in IST market hours convert cleanly in Asia/Kolkata calendar date
          const istDate = new Date((ts + 19800) * 1000);
          const tradingDate = formatDateStr(istDate);
          if (tradingDate < from || tradingDate > to) {
            continue;
          }
          // Exclude today's unfinished intraday bar before 16:00 IST (we only use confirmed EOD closes)
          const nowIst = new Date(Date.now() + 19800 * 1000);
          const nowIstDate = formatDateStr(nowIst);
          const nowIstHour = nowIst.getUTCHours();
          if (tradingDate === nowIstDate && nowIstHour < 16) {
            continue;
          }

          const volume = Math.max(0, Math.round(quote.volume?.[i] ?? 0));
          const adjVal = adj[i];
          bars.push({
            tradingDate,
            open: typeof open === 'number' && Number.isFinite(open) ? open : close,
            high: typeof high === 'number' && Number.isFinite(high) ? high : close,
            low: typeof low === 'number' && Number.isFinite(low) ? low : close,
            close,
            previousClose: prevClose,
            volume,
            adjustedClose: typeof adjVal === 'number' && Number.isFinite(adjVal) ? adjVal : null,
            adjFactorCumulative: null,
            dataSource: 'YAHOO_FINANCE',
          });
          prevClose = close;
        }
        return bars;
      }),
    );
  },

  async fetchHistoricalOhlcvWithFallback(
    exchange: Exchange,
    symbol: string,
    from: string,
    to: string,
  ): Promise<{ bars: NormalizedOhlcvBar[]; providerUsed: string; fallbackUsed: boolean }> {
    let bars: NormalizedOhlcvBar[] = [];
    let tezhqFailed = false;

    try {
      bars = await this.fetchTejOhlcv(exchange, symbol, from, to);
    } catch (err) {
      tezhqFailed = true;
      logger.warn('TejHQ OHLCV failed, attempting Yahoo Finance fallback', {
        exchange,
        symbol,
        from,
        to,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // Note: TejHQ BSE coverage starts 2024-07-08; if requested range goes earlier or TejHQ returned empty, try Yahoo fallback
    const needsEarlyBseFallback =
      exchange === Exchange.BSE && from < '2024-07-08' && (bars.length === 0 || bars[0]?.tradingDate > '2024-07-10');

    if (tezhqFailed || bars.length === 0 || needsEarlyBseFallback) {
      try {
        const yahooBars = await this.fetchYahooOhlcv(exchange, symbol, from, to);
        if (bars.length === 0) {
          return {
            bars: yahooBars,
            providerUsed: yahooBars.length > 0 ? 'YAHOO_FINANCE' : 'TEJHQ',
            fallbackUsed: yahooBars.length > 0,
          };
        }
        // Merge earlier Yahoo bars before TejHQ's earliest bar without overwriting TejHQ official exchange bhavcopy data
        const tejDates = new Set(bars.map((b) => b.tradingDate));
        const merged = [
          ...yahooBars.filter((yb) => !tejDates.has(yb.tradingDate)),
          ...bars,
        ].sort((a, b) => a.tradingDate.localeCompare(b.tradingDate));
        return {
          bars: merged,
          providerUsed: 'TEJHQ+YAHOO_FINANCE',
          fallbackUsed: merged.length > bars.length,
        };
      } catch (yahooErr) {
        logger.warn('Yahoo Finance fallback also failed', {
          exchange,
          symbol,
          error: yahooErr instanceof Error ? yahooErr.message : String(yahooErr),
        });
      }
    }

    return {
      bars,
      providerUsed: bars[0]?.dataSource ?? 'TEJHQ',
      fallbackUsed: false,
    };
  },
};
