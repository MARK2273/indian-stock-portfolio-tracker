import { Badge } from '@/components/ui/badge';

export type ProvenanceKind =
  | 'ACTUAL_RECORDED'
  | 'TEJHQ_EOD'
  | 'YAHOO_FALLBACK'
  | 'ADJUSTED_HISTORICAL'
  | 'ESTIMATED_HYPOTHETICAL';

const PROVENANCE_CONFIG: Record<
  ProvenanceKind,
  { label: string; variant: 'neutral' | 'accent' | 'profit' | 'loss' | 'warning' }
> = {
  ACTUAL_RECORDED: { label: 'Recorded Transaction', variant: 'neutral' },
  TEJHQ_EOD: { label: 'Exchange EOD (TejHQ)', variant: 'accent' },
  YAHOO_FALLBACK: { label: 'Yahoo Finance Fallback', variant: 'warning' },
  ADJUSTED_HISTORICAL: { label: 'Split/Bonus Adjusted', variant: 'accent' },
  ESTIMATED_HYPOTHETICAL: { label: 'Estimated Hypothetical', variant: 'warning' },
};

export function ProvenanceBadge({ kind }: { kind: ProvenanceKind }) {
  const cfg = PROVENANCE_CONFIG[kind];
  return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
}

export function sourceToProvenance(source: string | null | undefined): ProvenanceKind {
  if (!source) return 'TEJHQ_EOD';
  if (source.includes('YAHOO')) return 'YAHOO_FALLBACK';
  if (source.includes('ADJUSTED')) return 'ADJUSTED_HISTORICAL';
  return 'TEJHQ_EOD';
}
