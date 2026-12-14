import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { formatInr, formatPercent } from '@/lib/format';
import type { Exchange, StockCatalogResponse, StockSearchResult } from '@/types/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { TransactionFormDialog } from '@/components/TransactionFormDialog';

export function StocksPage() {
  const { activePortfolioId } = useAuth();

  const [searchInput, setSearchInput] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [exchange, setExchange] = useState<Exchange | 'ALL'>('ALL');
  const [page, setPage] = useState(1);

  const [addOpen, setAddOpen] = useState(false);
  const [preselectedStock, setPreselectedStock] = useState<StockSearchResult | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQ(searchInput.trim());
      setPage(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const catalogQuery = useQuery({
    queryKey: ['stocks-catalog', debouncedQ, exchange, page],
    queryFn: async () => {
      const res = await api.get<StockCatalogResponse>('/stocks', {
        params: {
          q: debouncedQ,
          ...(exchange !== 'ALL' ? { exchange } : {}),
          page,
          pageSize: 50,
        },
      });
      return res.data;
    },
    placeholderData: (prev) => prev,
  });

  const data = catalogQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
            All{' '}
            <span className="inline-block -rotate-1 rounded-xl border border-[#e39f14] bg-accent px-2.5 py-0.5 text-accent-ink">
              shares
            </span>
          </h1>
          <p className="mt-1 text-sm font-medium text-muted">
            {data
              ? `${data.exchangeCounts.total.toLocaleString('en-IN')} shares (${data.exchangeCounts.NSE.toLocaleString('en-IN')} NSE, ${data.exchangeCounts.BSE.toLocaleString('en-IN')} BSE)`
              : 'Browse NSE & BSE listed shares'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64 sm:w-72">
            <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-muted" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search symbol or company..."
              className="pl-10"
            />
          </div>

          <div className="inline-flex rounded-full border-[1.5px] border-border bg-surface p-1 text-xs">
            {(['ALL', 'NSE', 'BSE'] as const).map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => {
                  setExchange(ex);
                  setPage(1);
                }}
                className={`rounded-full px-3 py-1 font-semibold ${
                  exchange === ex ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'
                }`}
              >
                {ex}
              </button>
            ))}
          </div>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted">
            {data
              ? `${data.totalCount.toLocaleString('en-IN')} matching shares`
              : 'Loading...'}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {catalogQuery.isLoading ? (
            <div className="p-8 text-sm text-muted">Loading shares...</div>
          ) : !data || data.items.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted">No shares found.</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Symbol</TableHead>
                  <TableHead>Company</TableHead>
                  <TableHead className="text-right">Close</TableHead>
                  <TableHead className="text-right">1D %</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <Link
                        to={`/stocks/${item.id}`}
                        className="font-mono font-semibold text-ink hover:text-accent"
                      >
                        {item.symbol}
                      </Link>{' '}
                      <Badge variant="neutral">{item.exchange}</Badge>
                    </TableCell>
                    <TableCell className="max-w-[300px] truncate text-sm text-ink">
                      {item.companyName}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {item.latestClose !== null ? formatInr(item.latestClose) : '—'}
                    </TableCell>
                    <TableCell
                      className={`text-right font-mono tabular-nums ${
                        item.changePct === null
                          ? 'text-muted'
                          : item.changePct >= 0
                            ? 'text-profit'
                            : 'text-loss'
                      }`}
                    >
                      {item.changePct !== null ? formatPercent(item.changePct) : '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      {activePortfolioId && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setPreselectedStock({
                              id: item.id,
                              companyName: item.companyName,
                              symbol: item.symbol,
                              exchange: item.exchange,
                              series: item.series,
                              instrumentType: item.instrumentType,
                              isin: item.isin,
                              isDelisted: item.isDelisted,
                              previousSymbol: null,
                              successorSymbol: item.successorSymbol,
                              latestTradingDate: item.latestTradingDate,
                              dataSource: item.dataSource,
                            });
                            setAddOpen(true);
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>

        {data && data.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted">
            <span>
              Page {data.page} of {data.totalPages}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                disabled={data.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={data.page >= data.totalPages}
                onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      {activePortfolioId && (
        <TransactionFormDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          portfolioId={activePortfolioId}
          preselectedStock={preselectedStock}
        />
      )}
    </div>
  );
}
