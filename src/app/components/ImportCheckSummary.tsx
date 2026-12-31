import { Columns3, Info } from 'lucide-react';
import type { Ref } from 'react';
import type { FindingGroup, ImportCheck as Check } from '../../import-check';
import { toneDot } from '../import-check-tones';
import { cn, plural } from '../lib/utils';

/** How many items to expect, and what the prediction leaves out. */
export function Headline({
  check,
  titleRef,
}: {
  readonly check: Check;
  readonly titleRef: Ref<HTMLHeadingElement>;
}) {
  const { funnel } = check;
  return (
    <div className="border-border border-b px-4 py-4">
      <h2
        ref={titleRef}
        tabIndex={-1}
        aria-describedby="import-check-subtraction"
        className="flex items-baseline gap-2 outline-none"
      >
        <span
          className={cn(
            'text-4xl font-semibold tabular-nums',
            // A file without rows has nothing to lose.
            (check.fileRejected || (funnel.created === 0 && check.rows.length > 0)) &&
              'text-destructive',
          )}
        >
          {funnel.created}
        </span>{' '}
        <span className="text-muted-foreground text-sm">
          {funnel.created === 1 ? 'item' : 'items'} expected
        </span>
      </h2>
      <p id="import-check-subtraction" className="text-muted-foreground mt-1 text-xs">
        from {plural(funnel.dataLines, 'line', 'lines')} after the header
      </p>
      <PredictionNote className="mt-3" />
      {/* The check suggests column mappings, while Zesty's Import CSV starts every column at None. */}
      <p className="text-muted-foreground mt-2 flex items-start gap-2 text-xs">
        <Columns3 size={14} className="mt-px shrink-0" aria-hidden="true" />
        Mappings are suggested. Zesty’s Import CSV starts every column at None, so choose the same
        there.
      </p>
    </div>
  );
}

/** The check re-implements only the Zesty rules it knows, so it can miss problems. */
export function PredictionNote({ className }: { readonly className?: string }) {
  return (
    <p className={cn('text-muted-foreground flex items-start gap-2 text-xs', className)}>
      <Info size={14} className="mt-px shrink-0" aria-hidden="true" />A prediction, not a guarantee.
      Zesty may apply rules this check doesn’t know, so some problems can go unnoticed.
    </p>
  );
}

/** One reason lines are lost or at risk, with its findings; picking one shows its lines. */
export function GroupList({
  group,
  selectedId,
  onPick,
}: {
  readonly group: FindingGroup;
  readonly selectedId: string | undefined;
  readonly onPick: (id: string) => void;
}) {
  const titleId = `import-check-group-${group.id}`;
  return (
    <section className="px-2 pt-4" aria-labelledby={titleId}>
      <h3
        id={titleId}
        className="text-muted-foreground flex justify-between px-2 pb-1 text-xs font-medium"
      >
        {group.title}
        {group.deducted ? <span className="tabular-nums">−{group.deducted}</span> : null}
      </h3>
      <ul>
        {group.findings.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-pressed={item.id === selectedId}
              data-finding={item.id}
              onClick={() => onPick(item.id)}
              className={cn(
                'focus-visible:ring-ring/45 flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2',
                item.id === selectedId ? 'bg-primary/15' : 'hover:bg-surface-menu-hover',
              )}
            >
              <span
                className={cn('size-2 shrink-0 rounded-full', toneDot[item.tone])}
                aria-hidden="true"
              />
              <span
                className={cn(
                  'line-clamp-2 min-w-0 flex-1 break-words',
                  item.column !== undefined && 'font-mono text-xs',
                )}
              >
                {item.label}
              </span>
              {item.count !== undefined ? (
                <span className="text-muted-foreground tabular-nums">{item.count}</span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
