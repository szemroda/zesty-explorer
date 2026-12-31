import { LoaderCircle } from 'lucide-react';
import type { RefObject } from 'react';
import type { MissingData } from '../collections-read';
import { cn, listNames } from '../lib/utils';
import { RetryButton } from './IncompleteViewNotice';
import { Button } from './ui/button';

function explain({ finding, loading, failed, partial, publications }: MissingData) {
  if (finding) {
    return {
      title: 'Still finding related collections',
      detail: 'Your search or filters may match names they hold.',
    };
  }
  if (loading.length > 0) {
    return {
      title: `Still loading ${listNames(loading)}`,
      detail: 'Your search or filters need this data.',
    };
  }
  return {
    title: 'Can’t tell which items match',
    detail:
      publications.length > 0
        ? `Your filters need the publication status of ${listNames(publications)}, which couldn’t load.`
        : failed.length > 0
          ? `Your search or filters need data from ${listNames(failed)}, which couldn’t load.`
          : `Your search or filters need data from ${listNames(partial)}, which loaded only in part because of the item limit.`,
  };
}

interface UncertainResultsProps {
  readonly missing: MissingData;
  readonly clearLabel: string;
  readonly onClear: () => void;
  readonly onRetry: () => Promise<void>;
  /** Takes the focus Retry held once the table shows its results. */
  readonly finalFocus: RefObject<HTMLElement | null>;
  readonly className?: string;
}

/** Stands in for "no items match" while the table can't know whether any do. */
export function UncertainResults({
  missing,
  clearLabel,
  onClear,
  onRetry,
  finalFocus,
  className,
}: UncertainResultsProps) {
  const { title, detail } = explain(missing);
  const waiting = missing.finding || missing.loading.length > 0;
  return (
    <div className={cn('flex flex-col gap-2 text-muted-foreground', className)}>
      <p className="m-0 flex items-center gap-2 font-medium text-foreground">
        {waiting ? (
          <LoaderCircle
            size={14}
            className="text-primary motion-safe:animate-spin"
            aria-hidden="true"
          />
        ) : null}
        {title}
      </p>
      <p className="m-0">{detail}</p>
      <div className="mt-1 flex gap-2">
        {!waiting && missing.failed.length + missing.publications.length > 0 ? (
          <RetryButton onRetry={onRetry} finalFocus={finalFocus} />
        ) : null}
        <Button variant="ghost" size="sm" onClick={onClear}>
          {clearLabel}
        </Button>
      </div>
    </div>
  );
}
