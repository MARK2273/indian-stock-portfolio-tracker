import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import dayjs from 'dayjs';
import { AlertTriangle, Calculator, RefreshCw } from 'lucide-react';
import { api, extractApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import {
  formatDataSourceLabel,
  formatDisplayDate,
  formatInr,
  formatPercent,
  formatQuantity,
} from '@/lib/format';
import type {
  HistoricalBar,
  PortfolioSummary,
  PurchaseTransactionItem,
  StockDetailResponse,
  StockSimulationResult,
} from '@/types/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ProvenanceBadge, sourceToProvenance } from '@/components/ProvenanceBadge';

type ChartGranularity = 'DAILY' | 'WEEKLY' | 'MONTHLY';

function aggregateBars(bars: HistoricalBar[], granularity: ChartGranularity): HistoricalBar[] {
  if (granularity === 'DAILY' || bars.length === 0) return bars;
  const buckets = new Map<string, HistoricalBar[]>();
  for (const bar of bars) {
    const key =
      granularity === 'WEEKLY'
        ? `${dayjs(bar.tradingDate).year()}-W${String(Math.ceil(dayjs(bar.tradingDate).date() / 7)).padStart(2, '0')}-${dayjs(bar.tradingDate).month()}`
        : bar.tradingDate.slice(0, 7);
    const list = buckets.get(key) ?? [];
    list.push(bar);
    buckets.set(key, list);
  }
  const grouped: HistoricalBar[] = [];
  for (const group of buckets.values()) {
    const first = group[0];
    const last = group[group.length - 1];
    grouped.push({
      ...last,
      open: first.open,
      high: Math.max(...group.map((g) => g.high)),
      low: Math.min(...group.map((g) => g.low)),
      volume: group.reduce((s, g) => s + g.volume, 0),
    });
  }
  return grouped;
}

export function StockDetailPage() {
  const { id: stockId } = useParams<{ id: string }>();
  const { activePortfolioId } = useAuth();
  const queryClient = useQueryClient();

  const [granularity, setGranularity] = useState<ChartGranularity>('DAILY');
  const [fromDate, setFromDate] = useState<string>('2022-01-01');
  const [toDate, setToDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [simDate, setSimDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [simQty, setSimQty] = useState<string>('');
  const [simResult, setSimResult] = useState<StockSimulationResult | null>(null);
  const [simError, setSimError] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ['stock-detail', stockId],
    queryFn: async () => {
      const res = await api.get<StockDetailResponse>(`/stocks/${stockId}`);
      return res.data;
    },
    enabled: Boolean(stockId),
  });

  const historyQuery = useQuery({
    queryKey: ['stock-history', stockId, fromDate, toDate],
    queryFn: async () => {
      const res = await api.get<{
        bars: HistoricalBar[];
        dataSource: string;
        lastSyncedAt: string | null;
      }>(`/market-data/${stockId}/history`, {
        params: { from: fromDate, to: toDate },
      });
      return res.data;
    },
    enabled: Boolean(stockId),
  });

  const summaryQuery = useQuery({
    queryKey: ['portfolio-summary', activePortfolioId],
    queryFn: async () => {
      const res = await api.get<PortfolioSummary>(`/portfolios/${activePortfolioId}/summary`);
      return res.data;
    },
    enabled: Boolean(activePortfolioId),
  });

  const txQuery = useQuery({
    queryKey: ['transactions', activePortfolioId, stockId],
    queryFn: async () => {
      const res = await api.get<{ purchases: PurchaseTransactionItem[] }>('/transactions', {
        params: { portfolioId: activePortfolioId ?? undefined, stockId },
      });
      return res.data.purchases;
    },
    enabled: Boolean(activePortfolioId && stockId),
  });

  const syncMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post('/market-data/sync', { stockId, forceRefresh: true });
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock-detail', stockId] });
      void queryClient.invalidateQueries({ queryKey: ['stock-history', stockId] });
      void queryClient.invalidateQueries({ queryKey: ['portfolio-summary'] });
    },
  });

  const simMutation = useMutation({
    mutationFn: async () => {
      if (!activePortfolioId || !stockId) throw new Error('Portfolio or stock missing.');
      setSimError(null);
      const res = await api.post<StockSimulationResult>('/simulator/sell', {
        portfolioId: activePortfolioId,
        stockId,
        saleDate: simDate,
        quantity: simQty.trim() ? Number(simQty) : undefined,
        costBasisMethod: 'FIFO',
        saveRun: true,
      });
      return res.data;
    },
    onSuccess: (data) => setSimResult(data),
    onError: (err) => setSimError(extractApiErrorMessage(err, 'Simulation failed.')),
  });

  const chartBars = useMemo(
    () => aggregateBars(historyQuery.data?.bars ?? [], granularity),
    [historyQuery.data?.bars, granularity],
  );

  const stock = detailQuery.data?.stock;
  const latestPrice = detailQuery.data?.latestPrice;
  const corporateActions = detailQuery.data?.corporateActions;
  const symbolHistory = detailQuery.data?.symbolHistory ?? [];
  const holding = summaryQuery.data?.holdings.find((h) => h.stockId === stockId);
  const dividends = corporateActions?.actions.filter((a) => a.actionType === 'DIVIDEND') ?? [];
  const otherActions = corporateActions?.actions.filter((a) => a.actionType !== 'DIVIDEND') ?? [];

  if (detailQuery.isLoading) {
    return <div className="p-8 text-sm text-muted">Loading stock detail &amp; historical data...</div>;
  }

  if (!stock) {
    return <div className="p-8 text-sm text-loss">Stock not found.</div>;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
              <span className="inline-block -rotate-1 rounded-xl border border-[#e39f14] bg-accent px-3 py-0.5 font-mono text-accent-ink">
                {stock.symbol}
              </span>
            </h1>
            <Badge variant="neutral">{stock.exchange}</Badge>
            <Badge variant="neutral">{stock.instrumentType}</Badge>
            {stock.isin && (
              <span className="font-mono text-xs text-muted">ISIN: {stock.isin}</span>
            )}
          </div>
          <p className="mt-1 text-base font-medium text-ink">{stock.companyName}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
            <ProvenanceBadge kind={sourceToProvenance(stock.dataSource)} />
            <span>
              Latest Trading Date: {formatDisplayDate(stock.latestTradingDate)}
            </span>
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => syncMutation.mutate()}
          disabled={syncMutation.isPending}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
          {syncMutation.isPending ? 'Refreshing...' : 'Refresh EOD & Actions'}
        </Button>
      </div>

      {/* Corporate Action Coverage Warnings */}
      {corporateActions && corporateActions.warnings.length > 0 && (
        <div className="space-y-1.5 rounded-md border border-warning/30 bg-warning-bg px-4 py-3 text-xs text-warning">
          {corporateActions.warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Position Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Latest EOD Close</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tabular-nums text-ink">
              {formatInr(latestPrice?.close)}
            </div>
            <p className="mt-1 text-xs text-muted">
              {formatDisplayDate(latestPrice?.tradingDate)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Held Quantity &amp; Avg Cost</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tabular-nums text-ink">
              {holding ? formatQuantity(holding.currentQuantity) : '0'} sh
            </div>
            <p className="mt-1 text-xs text-muted">
              Avg Buy: <span className="font-mono">{formatInr(holding?.weightedAveragePrice)}</span>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Total Invested / Market Value</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tabular-nums text-ink">
              {formatInr(holding?.currentMarketValue)}
            </div>
            <p className="mt-1 text-xs text-muted">
              Invested: <span className="font-mono">{formatInr(holding?.totalInvestedAmount)}</span>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Unrealized P&amp;L</CardDescription>
          </CardHeader>
          <CardContent>
            <div
              className={`font-mono text-2xl font-bold tabular-nums ${
                (holding?.unrealizedPnL ?? 0) >= 0 ? 'text-profit' : 'text-loss'
              }`}
            >
              {formatInr(holding?.unrealizedPnL)}
            </div>
            <p
              className={`mt-1 font-mono text-xs font-medium tabular-nums ${
                (holding?.unrealizedReturnPct ?? 0) >= 0 ? 'text-profit' : 'text-loss'
              }`}
            >
              {formatPercent(holding?.unrealizedReturnPct)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Historical OHLC Chart */}
      <Card>
        <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle>Historical Price Chart (OHLC EOD)</CardTitle>
            <CardDescription>
              Hover any point to inspect actual exchange Open, High, Low, Close, and Volume
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-border bg-surface-2 p-0.5 text-xs">
              {(['DAILY', 'WEEKLY', 'MONTHLY'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGranularity(g)}
                  className={`rounded-sm px-2.5 py-1 font-medium ${
                    granularity === g ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
                  }`}
                >
                  {g.charAt(0) + g.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-8 w-36 text-xs"
            />
            <span className="text-xs text-muted">to</span>
            <Input
              type="date"
              value={toDate}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setToDate(e.target.value)}
              className="h-8 w-36 text-xs"
            />
          </div>
        </CardHeader>
        <CardContent>
          {historyQuery.isLoading ? (
            <div className="h-80 animate-pulse rounded-md bg-surface-2" />
          ) : chartBars.length > 0 ? (
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartBars}>
                  <defs>
                    <linearGradient id="stockPriceFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--color-accent)" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="var(--color-accent)" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                  <XAxis
                    dataKey="tradingDate"
                    tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
                    minTickGap={30}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
                    tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
                    tickFormatter={(v: number) => `₹${v.toLocaleString('en-IN')}`}
                    width={72}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const bar = payload[0].payload as HistoricalBar;
                      return (
                        <div className="rounded-md border border-border bg-surface p-3 text-xs shadow-lg">
                          <div className="mb-1.5 font-semibold text-ink">
                            {formatDisplayDate(bar.tradingDate)}
                          </div>
                          <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono tabular-nums">
                            <span className="text-muted">Open:</span>
                            <span className="text-right">{formatInr(bar.open)}</span>
                            <span className="text-muted">High:</span>
                            <span className="text-right">{formatInr(bar.high)}</span>
                            <span className="text-muted">Low:</span>
                            <span className="text-right">{formatInr(bar.low)}</span>
                            <span className="text-muted">Close:</span>
                            <span className="text-right font-semibold">{formatInr(bar.close)}</span>
                            <span className="text-muted">Volume:</span>
                            <span className="text-right">{bar.volume.toLocaleString('en-IN')}</span>
                          </div>
                          <div className="mt-1.5 text-[11px] text-muted">
                            Source: {formatDataSourceLabel(bar.dataSource)}
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="close"
                    stroke="var(--color-accent)"
                    strokeWidth={2}
                    fill="url(#stockPriceFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-72 items-center justify-center text-sm text-muted">
              No OHLC bars found for this date window.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Embedded Hypothetical Sell Simulator for this Stock */}
      {holding && holding.currentQuantity > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calculator className="h-4 w-4 text-accent" />
              Hypothetical Sell Simulator — {stock.symbol}
            </CardTitle>
            <CardDescription>
              Simulate selling part or all of your {formatQuantity(holding.currentQuantity)} shares on
              any historical date
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-ink">Sale Date</label>
                <Input
                  type="date"
                  max={new Date().toISOString().slice(0, 10)}
                  value={simDate}
                  onChange={(e) => setSimDate(e.target.value)}
                  className="w-40"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-ink">Quantity (blank = all)</label>
                <Input
                  type="number"
                  step="any"
                  placeholder={String(holding.currentQuantity)}
                  value={simQty}
                  onChange={(e) => setSimQty(e.target.value)}
                  className="w-40"
                />
              </div>
              <Button onClick={() => simMutation.mutate()} disabled={simMutation.isPending}>
                {simMutation.isPending ? 'Calculating...' : 'Simulate Sale'}
              </Button>
            </div>

            {simError && <p className="text-xs text-loss">{simError}</p>}

            {simResult && (
              <div className="grid grid-cols-1 gap-3 rounded-md border border-border bg-surface-2 p-4 sm:grid-cols-4">
                <div>
                  <div className="text-xs text-muted">
                    Sale Price ({formatDisplayDate(simResult.actualPriceDate)})
                  </div>
                  <div className="font-mono text-lg font-semibold tabular-nums">
                    {formatInr(simResult.historicalSalePrice)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted">Sale Value</div>
                  <div className="font-mono text-lg font-semibold tabular-nums">
                    {formatInr(simResult.hypotheticalSaleValue)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted">Gross P&amp;L</div>
                  <div
                    className={`font-mono text-lg font-semibold tabular-nums ${
                      simResult.grossProfitLoss >= 0 ? 'text-profit' : 'text-loss'
                    }`}
                  >
                    {formatInr(simResult.grossProfitLoss)} ({formatPercent(simResult.returnPercentage)})
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted">Est. Net P&amp;L</div>
                  <div
                    className={`font-mono text-lg font-semibold tabular-nums ${
                      simResult.estimatedNetProfitLoss >= 0 ? 'text-profit' : 'text-loss'
                    }`}
                  >
                    {formatInr(simResult.estimatedNetProfitLoss)}
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Purchase History + Corporate Actions + Dividends */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Purchase History ({txQuery.data?.length ?? 0})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {!txQuery.data || txQuery.data.length === 0 ? (
              <div className="p-6 text-sm text-muted">
                No purchase lots recorded for this stock in the active portfolio.
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                    <TableHead className="text-right">Total Cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {txQuery.data.map((tx) => (
                    <TableRow key={tx.id}>
                      <TableCell className="font-mono text-xs">
                        {formatDisplayDate(tx.purchaseDate)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatQuantity(tx.quantity)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatInr(tx.pricePerShare)}
                      </TableCell>
                      <TableCell className="text-right font-mono font-medium tabular-nums">
                        {formatInr(tx.totalAmount)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Dividends &amp; Corporate Actions</CardTitle>
            <CardDescription>
              Sourced from TejHQ exchange corporate action disclosures
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {otherActions.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-semibold text-ink">
                  Splits, Bonuses &amp; Restructuring ({otherActions.length})
                </h4>
                <div className="divide-y divide-border rounded-md border border-border">
                  {otherActions.map((a) => (
                    <div key={a.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <div>
                        <Badge variant="accent">{a.actionType}</Badge>{' '}
                        <span className="ml-1 text-ink">{a.description}</span>
                      </div>
                      <span className="shrink-0 font-mono text-muted">
                        {formatDisplayDate(a.exDate)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {symbolHistory.length > 1 && (
              <div>
                <h4 className="mb-2 text-xs font-semibold text-ink">
                  Ticker / Symbol History ({symbolHistory.length})
                </h4>
                <div className="divide-y divide-border rounded-md border border-border">
                  {symbolHistory.map((sp, idx) => (
                    <div
                      key={`${sp.symbol}-${sp.validFrom}-${idx}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <span className="font-mono font-semibold text-ink">{sp.symbol}</span>
                      <span className="font-mono text-muted">
                        {formatDisplayDate(sp.validFrom)} → {formatDisplayDate(sp.validTo)} (
                        {sp.tradingDays} days)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h4 className="mb-2 text-xs font-semibold text-ink">
                Dividend History ({dividends.length})
              </h4>
              {dividends.length === 0 ? (
                <p className="text-xs text-muted">No cash dividends recorded.</p>
              ) : (
                <div className="max-h-60 overflow-y-auto divide-y divide-border rounded-md border border-border">
                  {dividends.slice(0, 20).map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <span className="font-mono text-muted">{formatDisplayDate(d.exDate)}</span>
                      <span className="truncate text-ink">{d.description}</span>
                      <span className="shrink-0 font-mono font-semibold text-profit">
                        {d.dividendPerShare !== null ? formatInr(d.dividendPerShare) : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
