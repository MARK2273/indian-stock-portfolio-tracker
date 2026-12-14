import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Calculator,
  Plus,
  TrendingUp,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import {
  formatDisplayDate,
  formatInr,
  formatInrCompact,
  formatPercent,
  formatQuantity,
} from '@/lib/format';
import type {
  PerformanceRange,
  PerformanceTimelineResponse,
  PortfolioSummary,
} from '@/types/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { TransactionFormDialog } from '@/components/TransactionFormDialog';

export function DashboardPage() {
  const { activePortfolioId } = useAuth();
  const navigate = useNavigate();
  const [addOpen, setAddOpen] = useState(false);
  const [chartRange, setChartRange] = useState<PerformanceRange>('1Y');

  const summaryQuery = useQuery({
    queryKey: ['portfolio-summary', activePortfolioId, 'FIFO'],
    queryFn: async () => {
      const res = await api.get<PortfolioSummary>(`/portfolios/${activePortfolioId}/summary`, {
        params: { method: 'FIFO' },
      });
      return res.data;
    },
    enabled: Boolean(activePortfolioId),
  });

  const timelineQuery = useQuery({
    queryKey: ['performance-timeline', activePortfolioId, chartRange, 'FIFO'],
    queryFn: async () => {
      const res = await api.get<PerformanceTimelineResponse>('/performance/timeline', {
        params: { portfolioId: activePortfolioId, range: chartRange, method: 'FIFO' },
      });
      return res.data;
    },
    enabled: Boolean(activePortfolioId),
  });

  const summary = summaryQuery.data;
  const totals = summary?.totals;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
            Your{' '}
            <span className="inline-block -rotate-1 rounded-xl border border-[#e39f14] bg-accent px-2.5 py-0.5 text-accent-ink">
              portfolio
            </span>
          </h1>
          <p className="mt-1 text-sm font-medium text-muted">
            {summary?.holdings.length
              ? `${summary.holdings.length} holdings valued at latest EOD close`
              : 'Your NSE & BSE equity holdings'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => navigate('/simulator')}>
            <Calculator className="h-4 w-4" />
            Sell Simulator
          </Button>
          {activePortfolioId && (
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" />
              Add Purchase
            </Button>
          )}
        </div>
      </div>

      {summaryQuery.isLoading && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-lg border border-border bg-surface" />
          ))}
        </div>
      )}

      {summaryQuery.isError && (
        <Card className="border-loss/30 bg-loss-bg">
          <CardContent className="flex items-center gap-3 py-5 text-sm text-loss">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span>Failed to load portfolio summary.</span>
          </CardContent>
        </Card>
      )}

      {summary && summary.holdings.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-14 text-center">
            <div className="mb-3 rounded-full bg-surface-2 p-3 text-accent">
              <TrendingUp className="h-6 w-6" />
            </div>
            <h2 className="text-lg font-semibold text-ink">No Stock Purchases Yet</h2>
            <p className="mt-1 max-w-md text-sm text-muted">
              Add your first NSE or BSE purchase transaction to track valuations and run historical
              sell simulations.
            </p>
            <Button className="mt-5" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" />
              Add Purchase
            </Button>
          </CardContent>
        </Card>
      )}

      {summary && summary.holdings.length > 0 && totals && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Invested</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="font-mono text-2xl font-bold tabular-nums text-ink">
                  {formatInr(totals.totalInvestedAmount)}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Current Value</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="font-mono text-2xl font-bold tabular-nums text-ink">
                  {formatInr(totals.currentMarketValue)}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Unrealized P&amp;L</CardDescription>
              </CardHeader>
              <CardContent>
                <div
                  className={`flex items-center gap-1 font-mono text-2xl font-bold tabular-nums ${
                    totals.unrealizedPnL >= 0 ? 'text-profit' : 'text-loss'
                  }`}
                >
                  {totals.unrealizedPnL >= 0 ? (
                    <ArrowUpRight className="h-5 w-5" />
                  ) : (
                    <ArrowDownRight className="h-5 w-5" />
                  )}
                  {formatInr(totals.unrealizedPnL)}
                </div>
                <p
                  className={`mt-0.5 font-mono text-xs tabular-nums ${
                    totals.unrealizedReturnPct >= 0 ? 'text-profit' : 'text-loss'
                  }`}
                >
                  {formatPercent(totals.unrealizedReturnPct)}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Net Return (incl. Dividends)</CardDescription>
              </CardHeader>
              <CardContent>
                <div
                  className={`font-mono text-2xl font-bold tabular-nums ${
                    totals.netTotalReturn >= 0 ? 'text-profit' : 'text-loss'
                  }`}
                >
                  {formatInr(totals.netTotalReturn)}
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  Dividends: <span className="font-mono">{formatInr(totals.totalDividendsEarned)}</span>
                </p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Portfolio Value</CardTitle>
                <CardDescription>Market value vs invested capital</CardDescription>
              </div>
              <div className="flex flex-wrap gap-1 rounded-full border-[1.5px] border-border bg-bg p-1">
                {(['1M', '3M', '6M', '1Y', '3Y', 'ALL'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setChartRange(r)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      chartRange === r
                        ? 'bg-accent text-accent-ink'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </CardHeader>
            <CardContent>
              {timelineQuery.isLoading ? (
                <div className="h-64 animate-pulse rounded-md bg-surface-2" />
              ) : timelineQuery.data && timelineQuery.data.points.length > 0 ? (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={timelineQuery.data.points}>
                      <defs>
                        <linearGradient id="mvFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="var(--color-accent)" stopOpacity={0.2} />
                          <stop offset="95%" stopColor="var(--color-accent)" stopOpacity={0.01} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
                        tickFormatter={(v: string) => v.slice(2, 7)}
                        minTickGap={28}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
                        tickFormatter={(v: number) => formatInrCompact(v)}
                        width={70}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--color-surface)',
                          borderColor: 'var(--color-border)',
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                        formatter={(value: number, name: string) => [
                          formatInr(value),
                          name === 'marketValue' ? 'Market Value' : 'Invested',
                        ]}
                        labelFormatter={(label: string) => formatDisplayDate(label)}
                      />
                      <Area
                        type="monotone"
                        dataKey="marketValue"
                        stroke="var(--color-accent)"
                        strokeWidth={2}
                        fill="url(#mvFill)"
                      />
                      <Area
                        type="monotone"
                        dataKey="investedCapital"
                        stroke="var(--color-muted)"
                        strokeWidth={1.5}
                        strokeDasharray="4 4"
                        fill="transparent"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="flex h-64 items-center justify-center text-sm text-muted">
                  No chart data available for this range.
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Holdings ({summary.holdings.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Stock</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Avg Buy</TableHead>
                    <TableHead className="text-right">Current Price</TableHead>
                    <TableHead className="text-right">Market Value</TableHead>
                    <TableHead className="text-right">P&amp;L</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summary.holdings.map((h) => {
                    const isProfit = (h.unrealizedPnL ?? 0) >= 0;
                    return (
                      <TableRow key={h.stockId}>
                        <TableCell>
                          <Link
                            to={`/stocks/${h.stockId}`}
                            className="group block focus-visible:underline"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-semibold text-ink group-hover:text-accent">
                                {h.symbol}
                              </span>
                              <Badge variant="neutral">{h.exchange}</Badge>
                            </div>
                            <div className="max-w-[220px] truncate text-xs text-muted">
                              {h.companyName}
                            </div>
                          </Link>
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {formatQuantity(h.currentQuantity)}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {formatInr(h.weightedAveragePrice)}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {formatInr(h.currentMarketPrice)}
                        </TableCell>
                        <TableCell className="text-right font-mono font-medium tabular-nums">
                          {formatInr(h.currentMarketValue)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div
                            className={`font-mono font-semibold tabular-nums ${
                              h.unrealizedPnL === null
                                ? 'text-muted'
                                : isProfit
                                  ? 'text-profit'
                                  : 'text-loss'
                            }`}
                          >
                            {formatInr(h.unrealizedPnL)}
                          </div>
                          <div
                            className={`font-mono text-xs tabular-nums ${
                              h.unrealizedReturnPct === null
                                ? 'text-muted'
                                : isProfit
                                  ? 'text-profit'
                                  : 'text-loss'
                            }`}
                          >
                            {formatPercent(h.unrealizedReturnPct)}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}

      {activePortfolioId && (
        <TransactionFormDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          portfolioId={activePortfolioId}
        />
      )}
    </div>
  );
}
