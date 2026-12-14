import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Building2, Check, Search } from 'lucide-react';
import { api } from '@/lib/api';
import type { Exchange, StockSearchResult } from '@/types/api';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

interface StockSearchSelectProps {
  selectedStock: StockSearchResult | null;
  onSelect: (stock: StockSearchResult) => void;
  disabled?: boolean;
}

export function StockSearchSelect({
  selectedStock,
  onSelect,
  disabled = false,
}: StockSearchSelectProps) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [exchangeFilter, setExchangeFilter] = useState<Exchange | 'ALL'>('ALL');
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const { data, isFetching } = useQuery({
    queryKey: ['stock-search', debouncedQuery, exchangeFilter],
    queryFn: async () => {
      const res = await api.get<{
        results: StockSearchResult[];
        totalMatches: number;
        transitionHints: string[];
      }>('/stocks/search', {
        params: {
          q: debouncedQuery,
          ...(exchangeFilter !== 'ALL' ? { exchange: exchangeFilter } : {}),
          limit: 50,
        },
      });
      return res.data;
    },
    enabled: open && !disabled,
    staleTime: 60_000,
  });

  return (
    <div ref={containerRef} className="relative space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <Input
            type="text"
            disabled={disabled}
            value={open ? query : selectedStock ? `${selectedStock.symbol} (${selectedStock.exchange}) — ${selectedStock.companyName}` : query}
            onFocus={() => {
              if (!disabled) {
                setOpen(true);
                if (selectedStock && !query) {
                  setQuery('');
                }
              }
            }}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            placeholder="Search by company, NSE/BSE symbol, or ISIN (e.g. Tata Motors, TCS, RELIANCE)"
            className="pl-9"
          />
        </div>

        <div className="inline-flex rounded-md border border-border bg-surface-2 p-0.5 text-xs">
          {(['ALL', 'NSE', 'BSE'] as const).map((ex) => (
            <button
              key={ex}
              type="button"
              disabled={disabled}
              onClick={() => setExchangeFilter(ex)}
              className={cn(
                'rounded-sm px-2.5 py-1 font-medium transition-[background-color,color] duration-100',
                exchangeFilter === ex
                  ? 'bg-surface text-ink shadow-sm'
                  : 'text-muted hover:text-ink',
              )}
            >
              {ex}
            </button>
          ))}
        </div>
      </div>

      {open && !disabled && (
        <div className="absolute left-0 right-0 z-40 mt-1 max-h-72 overflow-y-auto rounded-md border border-border bg-surface shadow-lg">
          {isFetching && (
            <div className="px-3 py-2.5 text-xs text-muted">Searching NSE &amp; BSE listings...</div>
          )}

          {data?.transitionHints && data.transitionHints.length > 0 && (
            <div className="border-b border-border bg-warning-bg px-3 py-2 text-xs text-warning">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div className="space-y-1">
                  {data.transitionHints.map((hint, idx) => (
                    <p key={idx}>{hint}</p>
                  ))}
                </div>
              </div>
            </div>
          )}

          {!isFetching && (!data?.results || data.results.length === 0) ? (
            <div className="px-3 py-4 text-center text-xs text-muted">
              No matching NSE/BSE securities found for &ldquo;{debouncedQuery}&rdquo;.
            </div>
          ) : (
            <>
              <ul className="divide-y divide-border">
                {data?.results.map((item) => {
                  const isSelected = selectedStock?.id === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelect(item);
                          setQuery('');
                          setOpen(false);
                        }}
                        className={cn(
                          'flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-[background-color] duration-100 hover:bg-surface-2',
                          isSelected && 'bg-accent/5',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-semibold text-ink">
                              {item.symbol}
                            </span>
                            <Badge variant={item.exchange === 'NSE' ? 'accent' : 'neutral'}>
                              {item.exchange}
                            </Badge>
                            <span className="text-xs text-muted">{item.instrumentType}</span>
                            {item.successorSymbol && (
                              <Badge variant="warning">
                                Succeeded by {item.successorSymbol}
                              </Badge>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 truncate text-xs text-muted">
                            <Building2 className="h-3 w-3 shrink-0" />
                            <span className="truncate">{item.companyName}</span>
                            {item.isin && (
                              <span className="font-mono text-[11px] opacity-80">
                                {item.isin}
                              </span>
                            )}
                          </div>
                        </div>
                        {isSelected && <Check className="h-4 w-4 shrink-0 text-accent" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {data && data.totalMatches > data.results.length && (
                <div className="border-t border-border bg-surface-2 px-3 py-1.5 text-[11px] text-muted">
                  Showing {data.results.length} of {data.totalMatches.toLocaleString('en-IN')}{' '}
                  matching shares. Type more characters to narrow down.
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
