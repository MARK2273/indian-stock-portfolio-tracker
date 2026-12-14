import dayjs from 'dayjs';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const inrCompactFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  notation: 'compact',
  maximumFractionDigits: 2,
});

const numFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 4,
});

export function formatInr(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return inrFormatter.format(value);
}

export function formatInrCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return inrCompactFormatter.format(value);
}

export function formatQuantity(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return numFormatter.format(value);
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function formatDisplayDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const parsed = dayjs(dateStr);
  return parsed.isValid() ? parsed.format('DD MMM YYYY') : dateStr;
}

export function formatDataSourceLabel(source: string | null | undefined): string {
  if (!source) return 'Unknown Source';
  if (source === 'TEJHQ') return 'TejHQ Exchange EOD';
  if (source === 'TEJHQ_ADJUSTED') return 'TejHQ Adjusted EOD';
  if (source === 'YAHOO_FINANCE') return 'Yahoo Finance Fallback';
  if (source === 'TEJHQ+YAHOO_FINANCE') return 'TejHQ + Yahoo Fallback';
  return source;
}
