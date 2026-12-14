import { useState } from 'react';
import { Link } from 'react-router-dom';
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
import { CalendarClock } from 'lucide-react';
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
  HistoricalValuationSnapshot,
  PerformanceRange,
  PerformanceTimelineResponse,
} from '@/types/api';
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

export function ValuationPage() {
  const { activePortfolioId } = useAuth();
  const [valuationDate, setValuationDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [range, setRange] = useState<PerformanceRange>('1Y');
  const [customFrom, setCustomFrom] = useState<string>('2023-01-01');
  const [customTo, setCustomTo] = useState<string>(new Date().toISOString().slice(0, 10));

  const snapshotQuery = useQuery({
    queryKey: ['historical-valuation', activePortfolioId, valuationDate],
    queryFn: async () => {
      const res = await api.get<HistoricalValuationSnapshot>('/performance/valuation', {
        params: { portfolioId: activePortfolioId, date: valuationDate, method: 'FIFO' },
      });
      return res.data;
    },
    enabled: Boolean(activePortfolioId && valuationDate),
  });

  const timelineQuery = useQuery({
    queryKey: ['performance-timeline', activePortfolioId, range, customFrom, customTo],
    queryFn: async () => {
      const res = await api.get<PerformanceTimelineResponse>('/performance/timeline', {
        params: {
          portfolioId: activePortfolioId,
          range,
          ...(range === 'CUSTOM' ? { from: customFrom, to: customTo } : {}),
          method: 'FIFO',
        },
      });
      return res.data;
    },
    enabled: Boolean(activePortfolioId),
  });

  const snap = snapshotQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
            Historical{' '}
            <span className="inline-block -rotate-1 rounded-xl border border-[#e39f14] bg-accent px-2.5 py-0.5 text-accent-ink">
              valuation
            </span>
          </h1>
          <p className="mt-1 text-sm font-medium text-muted">
            Portfolio value on any past date using historical EOD closes.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-accent" />
          <Input
            type="date"
            aria-label="Valuation Date"
            max={new Date().toISOString().slice(0, 10)}
            value={valuationDate}
            onChange={(e) => setValuationDate(e.target.value)}
            className="w-40"
          />
        </div>
      </div>

      {snap && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>
                Invested Capital ({formatDisplayDate(snap.requestedDate)})
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="font-mono text-2xl font-bold tabular-nums text-ink">
                {formatInr(snap.totalInvestedCapital)}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Market Value on Date</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="font-mono text-2xl font-bold tabular-nums text-ink">
                {formatInr(snap.historicalMarketValue)}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Unrealized P&amp;L</CardDescription>
            </CardHeader>
            <CardContent>
              <div
                className={`font-mono text-2xl font-bold tabular-nums ${
                  snap.unrealizedPnL >= 0 ? 'text-profit' : 'text-loss'
                }`}
              >
                {formatInr(snap.unrealizedPnL)}
              </div>
              <p
                className={`mt-1 font-mono text-xs tabular-nums ${
                  snap.returnPct >= 0 ? 'text-profit' : 'text-loss'
                }`}
              >
                {formatPercent(snap.returnPct)}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle>Historical Performance</CardTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1 rounded-full border-[1.5px] border-border bg-bg p-1">
              {(['1M', '3M', '6M', '1Y', '3Y', '5Y', 'ALL', 'CUSTOM'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    range === r
                      ? 'bg-accent text-accent-ink'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            {range === 'CUSTOM' && (
              <div className="flex items-center gap-1.5">
                <Input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="h-8 w-36 text-xs"
                />
                <span className="text-xs text-muted">to</span>
                <Input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="h-8 w-36 text-xs"
                />
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {timelineQuery.isLoading ? (
            <div className="h-72 animate-pulse rounded-md bg-surface-2" />
          ) : timelineQuery.data && timelineQuery.data.points.length > 0 ? (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={timelineQuery.data.points}>
                  <defs>
                    <linearGradient id="valChartFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--color-accent)" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="var(--color-accent)" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
                    minTickGap={30}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
                    tickFormatter={(v: number) => formatInrCompact(v)}
                    width={72}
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
                      name === 'marketValue' ? 'Historical Value' : 'Invested',
                    ]}
                    labelFormatter={(label: string) => formatDisplayDate(label)}
                  />
                  <Area
                    type="monotone"
                    dataKey="marketValue"
                    stroke="var(--color-accent)"
                    strokeWidth={2}
                    fill="url(#valChartFill)"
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
            <div className="flex h-72 items-center justify-center text-sm text-muted">
              No valuation series available for this range.
            </div>
          )}
        </CardContent>
      </Card>

      {snap && (
        <Card>
          <CardHeader>
            <CardTitle>
              Holdings on {formatDisplayDate(snap.requestedDate)}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {snap.contributions.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted">
                No active holdings on or before {formatDisplayDate(snap.requestedDate)}.
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Stock</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Close Price</TableHead>
                    <TableHead>Price Date</TableHead>
                    <TableHead className="text-right">Market Value</TableHead>
                    <TableHead className="text-right">P&amp;L</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snap.contributions.map((c) => (
                    <TableRow key={c.stockId}>
                      <TableCell>
                        <Link
                          to={`/stocks/${c.stockId}`}
                          className="font-mono font-semibold text-ink hover:text-accent"
                        >
                          {c.symbol}
                        </Link>{' '}
                        <Badge variant="neutral">{c.exchange}</Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatQuantity(c.quantityHeld)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatInr(c.historicalClosePrice)}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted">
                        {formatDisplayDate(c.actualPriceDate)}
                      </TableCell>
                      <TableCell className="text-right font-mono font-medium tabular-nums">
                        {formatInr(c.marketValue)}
                      </TableCell>
                      <TableCell
                        className={`text-right font-mono font-semibold tabular-nums ${
                          (c.unrealizedPnL ?? 0) >= 0 ? 'text-profit' : 'text-loss'
                        }`}
                      >
                        {formatInr(c.unrealizedPnL)} ({formatPercent(c.returnPct)})
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
