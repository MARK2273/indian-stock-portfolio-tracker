import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Calculator } from 'lucide-react';
import { api, extractApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { formatDisplayDate, formatInr, formatPercent, formatQuantity } from '@/lib/format';
import type {
  PortfolioSimulationResult,
  PortfolioSummary,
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

export function SimulatorPage() {
  const { activePortfolioId } = useAuth();

  const [scope, setScope] = useState<'STOCK' | 'PORTFOLIO'>('STOCK');
  const [selectedStockId, setSelectedStockId] = useState<string>('');
  const [saleDate, setSaleDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [quantityInput, setQuantityInput] = useState<string>('');
  const [simError, setSimError] = useState<string | null>(null);
  const [stockResult, setStockResult] = useState<StockSimulationResult | null>(null);
  const [portfolioResult, setPortfolioResult] = useState<PortfolioSimulationResult | null>(null);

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

  const holdings = summaryQuery.data?.holdings ?? [];

  useEffect(() => {
    if (!selectedStockId && holdings.length > 0) {
      setSelectedStockId(holdings[0].stockId);
      setQuantityInput(String(holdings[0].currentQuantity));
    }
  }, [holdings, selectedStockId]);

  const selectedHolding = holdings.find((h) => h.stockId === selectedStockId);

  const simulateMutation = useMutation({
    mutationFn: async () => {
      if (!activePortfolioId) throw new Error('No active portfolio selected.');
      setSimError(null);
      if (scope === 'STOCK') {
        if (!selectedStockId) throw new Error('Select a stock holding to simulate.');
        const qty = quantityInput.trim() ? Number(quantityInput) : undefined;
        const res = await api.post<StockSimulationResult>('/simulator/sell', {
          portfolioId: activePortfolioId,
          stockId: selectedStockId,
          saleDate,
          quantity: qty,
          costBasisMethod: 'FIFO',
          saveRun: false,
        });
        return { kind: 'STOCK' as const, data: res.data };
      } else {
        const res = await api.post<PortfolioSimulationResult>('/simulator/portfolio', {
          portfolioId: activePortfolioId,
          saleDate,
          costBasisMethod: 'FIFO',
          saveRun: false,
        });
        return { kind: 'PORTFOLIO' as const, data: res.data };
      }
    },
    onSuccess: (res) => {
      if (res.kind === 'STOCK') {
        setStockResult(res.data);
        setPortfolioResult(null);
      } else {
        setPortfolioResult(res.data);
        setStockResult(null);
      }
    },
    onError: (err) => {
      setSimError(extractApiErrorMessage(err, 'Failed to run historical sell simulation.'));
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
          Historical{' '}
          <span className="inline-block -rotate-1 rounded-xl border border-[#e39f14] bg-accent px-2.5 py-0.5 text-accent-ink">
            sell simulator
          </span>
        </h1>
        <p className="mt-1 text-sm font-medium text-muted">
          See what your stock or full portfolio would have earned if sold on any historical date.
        </p>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-ink">Target</label>
              <div className="grid grid-cols-2 gap-1 rounded-full border-[1.5px] border-border bg-bg p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setScope('STOCK')}
                  className={`rounded-full py-1.5 font-semibold ${
                    scope === 'STOCK' ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'
                  }`}
                >
                  Single Stock
                </button>
                <button
                  type="button"
                  onClick={() => setScope('PORTFOLIO')}
                  className={`rounded-full py-1.5 font-semibold ${
                    scope === 'PORTFOLIO'
                      ? 'bg-accent text-accent-ink'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  Full Portfolio
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="simStock" className="text-xs font-semibold text-ink">
                Stock
              </label>
              <select
                id="simStock"
                disabled={scope === 'PORTFOLIO' || holdings.length === 0}
                value={selectedStockId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedStockId(id);
                  const found = holdings.find((h) => h.stockId === id);
                  if (found) setQuantityInput(String(found.currentQuantity));
                }}
                className="flex h-10 w-full rounded-xl border-[1.5px] border-border bg-surface px-3.5 text-sm text-ink disabled:opacity-50"
              >
                {holdings.length === 0 ? (
                  <option value="">No holdings recorded</option>
                ) : (
                  holdings.map((h) => (
                    <option key={h.stockId} value={h.stockId}>
                      {h.symbol} ({formatQuantity(h.currentQuantity)} sh)
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="simDate" className="text-xs font-medium text-ink">
                Sale Date
              </label>
              <Input
                id="simDate"
                type="date"
                max={new Date().toISOString().slice(0, 10)}
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
              />
              <div className="flex flex-wrap gap-1.5 pt-0.5 text-[11px]">
                {[
                  { label: 'Today', daysAgo: 0 },
                  { label: '1M Ago', daysAgo: 30 },
                  { label: '6M Ago', daysAgo: 182 },
                  { label: '1Y Ago', daysAgo: 365 },
                ].map((preset) => {
                  const d = new Date(Date.now() - preset.daysAgo * 86400_000).toISOString().slice(0, 10);
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setSaleDate(d)}
                      className="rounded border border-border bg-surface-2 px-1.5 py-0.5 text-muted hover:text-ink"
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="simQty" className="text-xs font-medium text-ink">
                Quantity
              </label>
              <div className="flex gap-1.5">
                <Input
                  id="simQty"
                  type="number"
                  step="any"
                  min="0.0001"
                  disabled={scope === 'PORTFOLIO'}
                  value={scope === 'PORTFOLIO' ? '' : quantityInput}
                  placeholder={scope === 'PORTFOLIO' ? 'All holdings' : 'Qty'}
                  onChange={(e) => setQuantityInput(e.target.value)}
                />
                {scope === 'STOCK' && selectedHolding && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setQuantityInput(String(selectedHolding.currentQuantity))}
                  >
                    Max
                  </Button>
                )}
              </div>
            </div>
          </div>

          <div className="flex justify-end border-t border-border pt-4">
            <Button
              type="button"
              onClick={() => simulateMutation.mutate()}
              disabled={simulateMutation.isPending || holdings.length === 0}
            >
              <Calculator className="h-4 w-4" />
              {simulateMutation.isPending ? 'Simulating...' : 'Simulate Sale'}
            </Button>
          </div>

          {simError && (
            <div className="flex items-start gap-2 rounded-md border border-loss/30 bg-loss-bg px-3.5 py-2.5 text-sm text-loss">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{simError}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {stockResult && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-1">
                <CardDescription>
                  Sale Price ({formatDisplayDate(stockResult.actualPriceDate)})
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="font-mono text-2xl font-bold tabular-nums text-ink">
                  {formatInr(stockResult.historicalSalePrice)}
                </div>
                {stockResult.isFallbackPreviousClose && (
                  <p className="mt-1 text-xs text-warning">Prior trading day close</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Sale Value</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="font-mono text-2xl font-bold tabular-nums text-ink">
                  {formatInr(stockResult.hypotheticalSaleValue)}
                </div>
                <p className="mt-1 text-xs text-muted">
                  Selling {formatQuantity(stockResult.quantitySold)} shares
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Gross Profit / Loss</CardDescription>
              </CardHeader>
              <CardContent>
                <div
                  className={`flex items-center gap-1 font-mono text-2xl font-bold tabular-nums ${
                    stockResult.grossProfitLoss >= 0 ? 'text-profit' : 'text-loss'
                  }`}
                >
                  {stockResult.grossProfitLoss >= 0 ? (
                    <ArrowUpRight className="h-5 w-5" />
                  ) : (
                    <ArrowDownRight className="h-5 w-5" />
                  )}
                  {formatInr(stockResult.grossProfitLoss)}
                </div>
                <p
                  className={`mt-1 font-mono text-xs tabular-nums ${
                    stockResult.returnPercentage >= 0 ? 'text-profit' : 'text-loss'
                  }`}
                >
                  {formatPercent(stockResult.returnPercentage)} vs cost{' '}
                  {formatInr(stockResult.totalInvestmentCost)}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Est. Net P&amp;L</CardDescription>
              </CardHeader>
              <CardContent>
                <div
                  className={`font-mono text-2xl font-bold tabular-nums ${
                    stockResult.estimatedNetProfitLoss >= 0 ? 'text-profit' : 'text-loss'
                  }`}
                >
                  {formatInr(stockResult.estimatedNetProfitLoss)}
                </div>
                <p className="mt-1 text-xs text-muted">
                  Est. Charges: {formatInr(stockResult.estimatedTransactionCharges)}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>
                Purchase Lots — {stockResult.stock.symbol}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Buy Date</TableHead>
                    <TableHead className="text-right">Orig. Qty</TableHead>
                    <TableHead className="text-right">Buy Price</TableHead>
                    <TableHead className="text-right">Sold Qty</TableHead>
                    <TableHead className="text-right">Allocated Cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {stockResult.originalPurchases.map((lot) => (
                    <TableRow key={lot.purchaseId}>
                      <TableCell className="font-mono text-xs">
                        {formatDisplayDate(lot.purchaseDate)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatQuantity(lot.originalQuantity)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatInr(lot.originalPricePerShare)}
                      </TableCell>
                      <TableCell className="text-right font-mono font-medium tabular-nums">
                        {formatQuantity(lot.allocatedQuantitySold)}
                      </TableCell>
                      <TableCell className="text-right font-mono font-medium tabular-nums">
                        {formatInr(lot.allocatedCost)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}

      {portfolioResult && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Invested Cost</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="font-mono text-2xl font-bold tabular-nums text-ink">
                  {formatInr(portfolioResult.totals.totalInvestmentCost)}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Sale Value</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="font-mono text-2xl font-bold tabular-nums text-ink">
                  {formatInr(portfolioResult.totals.hypotheticalSaleValue)}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Gross P&amp;L</CardDescription>
              </CardHeader>
              <CardContent>
                <div
                  className={`font-mono text-2xl font-bold tabular-nums ${
                    portfolioResult.totals.grossProfitLoss >= 0 ? 'text-profit' : 'text-loss'
                  }`}
                >
                  {formatInr(portfolioResult.totals.grossProfitLoss)}
                </div>
                <p
                  className={`mt-1 font-mono text-xs tabular-nums ${
                    portfolioResult.totals.returnPercentage >= 0 ? 'text-profit' : 'text-loss'
                  }`}
                >
                  {formatPercent(portfolioResult.totals.returnPercentage)}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Est. Net P&amp;L</CardDescription>
              </CardHeader>
              <CardContent>
                <div
                  className={`font-mono text-2xl font-bold tabular-nums ${
                    portfolioResult.totals.estimatedNetProfitLoss >= 0 ? 'text-profit' : 'text-loss'
                  }`}
                >
                  {formatInr(portfolioResult.totals.estimatedNetProfitLoss)}
                </div>
                <p className="mt-1 text-xs text-muted">
                  Charges: {formatInr(portfolioResult.totals.estimatedTransactionCharges)}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>
                Stock Breakdown ({formatDisplayDate(portfolioResult.requestedSaleDate)})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Stock</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Sale Price</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                    <TableHead className="text-right">Sale Value</TableHead>
                    <TableHead className="text-right">P&amp;L</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {portfolioResult.stockSimulations.map((s) => (
                    <TableRow key={s.stock.id}>
                      <TableCell>
                        <Link
                          to={`/stocks/${s.stock.id}`}
                          className="font-mono font-semibold text-ink hover:text-accent"
                        >
                          {s.stock.symbol}
                        </Link>{' '}
                        <Badge variant="neutral">{s.stock.exchange}</Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatQuantity(s.quantitySold)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatInr(s.historicalSalePrice)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatInr(s.totalInvestmentCost)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatInr(s.hypotheticalSaleValue)}
                      </TableCell>
                      <TableCell
                        className={`text-right font-mono font-semibold tabular-nums ${
                          s.grossProfitLoss >= 0 ? 'text-profit' : 'text-loss'
                        }`}
                      >
                        {formatInr(s.grossProfitLoss)} ({formatPercent(s.returnPercentage)})
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
