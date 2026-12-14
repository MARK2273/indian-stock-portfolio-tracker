import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api, extractApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { formatDisplayDate, formatInr, formatQuantity } from '@/lib/format';
import type { PurchaseTransactionItem } from '@/types/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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

export function TransactionsPage() {
  const { activePortfolioId } = useAuth();
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<PurchaseTransactionItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const txQuery = useQuery({
    queryKey: ['transactions', activePortfolioId],
    queryFn: async () => {
      const res = await api.get<{
        purchases: PurchaseTransactionItem[];
      }>('/transactions', {
        params: { portfolioId: activePortfolioId ?? undefined },
      });
      return res.data;
    },
    enabled: Boolean(activePortfolioId),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/transactions/${id}`);
    },
    onSuccess: () => {
      setDeleteError(null);
      void queryClient.invalidateQueries({ queryKey: ['transactions'] });
      void queryClient.invalidateQueries({ queryKey: ['portfolio-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['performance-timeline'] });
    },
    onError: (err) => {
      setDeleteError(extractApiErrorMessage(err, 'Unable to delete transaction.'));
    },
  });

  const purchases = txQuery.data?.purchases ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
            Purchase{' '}
            <span className="inline-block -rotate-1 rounded-xl border border-[#e39f14] bg-accent px-2.5 py-0.5 text-accent-ink">
              transactions
            </span>
          </h1>
          <p className="mt-1 text-sm font-medium text-muted">
            Recorded buy lots ({purchases.length})
          </p>
        </div>

        {activePortfolioId && (
          <Button
            onClick={() => {
              setEditingTx(null);
              setDialogOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Add Purchase
          </Button>
        )}
      </div>

      {deleteError && (
        <div className="rounded-md border border-loss/30 bg-loss-bg px-4 py-3 text-sm text-loss">
          {deleteError}
        </div>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Purchase History</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {txQuery.isLoading ? (
            <div className="p-6 text-sm text-muted">Loading transactions...</div>
          ) : purchases.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted">
              No purchases recorded yet.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Stock</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Buy Price</TableHead>
                  <TableHead className="text-right">Total Cost</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {purchases.map((tx) => (
                  <TableRow key={tx.id}>
                    <TableCell className="font-mono text-xs">
                      {formatDisplayDate(tx.purchaseDate)}
                    </TableCell>
                    <TableCell>
                      <Link
                        to={`/stocks/${tx.stockId}`}
                        className="font-mono font-semibold text-ink hover:text-accent"
                      >
                        {tx.stock.symbol}
                      </Link>{' '}
                      <Badge variant="neutral">{tx.stock.exchange}</Badge>
                      <div className="max-w-[220px] truncate text-xs text-muted">
                        {tx.stock.companyName}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatQuantity(tx.quantity)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatInr(tx.pricePerShare)}
                    </TableCell>
                    <TableCell className="text-right font-mono font-semibold tabular-nums">
                      {formatInr(tx.totalAmount)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Edit purchase"
                          onClick={() => {
                            setEditingTx(tx);
                            setDialogOpen(true);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Delete purchase"
                          onClick={() => {
                            if (window.confirm(`Delete purchase of ${tx.stock.symbol} on ${tx.purchaseDate}?`)) {
                              deleteMutation.mutate(tx.id);
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-loss" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {activePortfolioId && (
        <TransactionFormDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          portfolioId={activePortfolioId}
          editTransaction={editingTx}
        />
      )}
    </div>
  );
}
