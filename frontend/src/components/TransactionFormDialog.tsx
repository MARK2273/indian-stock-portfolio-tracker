import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import { api, extractApiErrorMessage } from '@/lib/api';
import { formatInr } from '@/lib/format';
import type { PurchaseTransactionItem, StockSearchResult } from '@/types/api';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StockSearchSelect } from '@/components/StockSearchSelect';

const purchaseFormSchema = z.object({
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date (YYYY-MM-DD)'),
  quantity: z.coerce.number().positive('Quantity must be greater than 0'),
  pricePerShare: z.coerce.number().positive('Purchase price must be greater than 0'),
  charges: z.coerce.number().min(0, 'Charges cannot be negative').default(0),
  notes: z.string().max(500).optional(),
});

type PurchaseFormValues = z.infer<typeof purchaseFormSchema>;

interface TransactionFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  portfolioId: string;
  editTransaction?: PurchaseTransactionItem | null;
  preselectedStock?: StockSearchResult | null;
}

export function TransactionFormDialog({
  open,
  onOpenChange,
  portfolioId,
  editTransaction,
  preselectedStock,
}: TransactionFormDialogProps) {
  const queryClient = useQueryClient();
  const [selectedStock, setSelectedStock] = useState<StockSearchResult | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<PurchaseFormValues>({
    resolver: zodResolver(purchaseFormSchema),
    defaultValues: {
      purchaseDate: new Date().toISOString().slice(0, 10),
      quantity: 10,
      pricePerShare: 0,
      charges: 0,
      notes: '',
    },
  });

  useEffect(() => {
    setSubmitError(null);
    if (editTransaction) {
      setSelectedStock({
        id: editTransaction.stock.id,
        companyName: editTransaction.stock.companyName,
        symbol: editTransaction.stock.symbol,
        exchange: editTransaction.stock.exchange,
        series: null,
        instrumentType: 'EQUITY',
        isin: editTransaction.stock.isin,
        isDelisted: false,
        previousSymbol: null,
        successorSymbol: null,
        latestTradingDate: null,
        dataSource: null,
      });
      reset({
        purchaseDate: editTransaction.purchaseDate,
        quantity: editTransaction.quantity,
        pricePerShare: editTransaction.pricePerShare,
        charges: editTransaction.charges,
        notes: editTransaction.notes ?? '',
      });
    } else {
      setSelectedStock(preselectedStock ?? null);
      reset({
        purchaseDate: new Date().toISOString().slice(0, 10),
        quantity: 1,
        pricePerShare: 0,
        charges: 0,
        notes: '',
      });
    }
  }, [editTransaction, preselectedStock, open, reset]);

  const qty = Number(watch('quantity')) || 0;
  const price = Number(watch('pricePerShare')) || 0;
  const charges = Number(watch('charges')) || 0;
  const totalOutlay = qty * price + charges;

  const mutation = useMutation({
    mutationFn: async (values: PurchaseFormValues) => {
      if (editTransaction) {
        const res = await api.put(`/transactions/${editTransaction.id}`, values);
        return res.data;
      }
      if (!selectedStock) {
        throw new Error('Please search and select an NSE or BSE stock first.');
      }
      const res = await api.post('/transactions', {
        portfolioId,
        stockId: selectedStock.id,
        ...values,
      });
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['portfolio-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['transactions'] });
      void queryClient.invalidateQueries({ queryKey: ['performance-timeline'] });
      void queryClient.invalidateQueries({ queryKey: ['sync-status'] });
      onOpenChange(false);
    },
    onError: (err) => {
      setSubmitError(extractApiErrorMessage(err, 'Failed to save purchase transaction.'));
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {editTransaction ? 'Edit Purchase Transaction' : 'Record Stock Purchase'}
          </DialogTitle>
          <DialogDescription>
            Each purchase lot is stored separately with its exact execution date, cost basis, and
            brokerage charges. Historical EOD prices are synced automatically.
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-ink">
              Stock &amp; Exchange (NSE / BSE)
            </label>
            <StockSearchSelect
              selectedStock={selectedStock}
              onSelect={setSelectedStock}
              disabled={Boolean(editTransaction)}
            />
            {selectedStock && (
              <p className="text-xs text-muted">
                Selected:{' '}
                <span className="font-mono font-medium text-ink">
                  {selectedStock.symbol} ({selectedStock.exchange})
                </span>{' '}
                — {selectedStock.companyName}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="purchaseDate" className="text-xs font-medium text-ink">
                Purchase Date
              </label>
              <Input
                id="purchaseDate"
                type="date"
                max={new Date().toISOString().slice(0, 10)}
                {...register('purchaseDate')}
              />
              {errors.purchaseDate && (
                <p className="text-xs text-loss">{errors.purchaseDate.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="quantity" className="text-xs font-medium text-ink">
                Quantity (Shares)
              </label>
              <Input
                id="quantity"
                type="number"
                step="any"
                min="0.0001"
                {...register('quantity')}
              />
              {errors.quantity && (
                <p className="text-xs text-loss">{errors.quantity.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="pricePerShare" className="text-xs font-medium text-ink">
                Purchase Price / Share (₹)
              </label>
              <Input
                id="pricePerShare"
                type="number"
                step="0.01"
                min="0.01"
                {...register('pricePerShare')}
              />
              {errors.pricePerShare && (
                <p className="text-xs text-loss">{errors.pricePerShare.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="charges" className="text-xs font-medium text-ink">
                Brokerage &amp; Purchase Charges (₹)
              </label>
              <Input
                id="charges"
                type="number"
                step="0.01"
                min="0"
                {...register('charges')}
              />
              {errors.charges && (
                <p className="text-xs text-loss">{errors.charges.message}</p>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="notes" className="text-xs font-medium text-ink">
              Notes (Optional)
            </label>
            <Input
              id="notes"
              type="text"
              placeholder="e.g. Long-term core holding, SIP tranche"
              {...register('notes')}
            />
          </div>

          <div className="flex items-center justify-between rounded-md border border-border bg-surface-2 px-3.5 py-2.5 text-sm">
            <span className="text-muted">Total Invested Cost</span>
            <span className="font-mono font-semibold tabular-nums text-ink">
              {formatInr(totalOutlay)}
            </span>
          </div>

          {submitError && (
            <div className="flex items-start gap-2 rounded-md border border-loss/30 bg-loss-bg px-3 py-2 text-xs text-loss">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending
                ? 'Saving & Syncing EOD...'
                : editTransaction
                  ? 'Save Changes'
                  : 'Add Purchase'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
