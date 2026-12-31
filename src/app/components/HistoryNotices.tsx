// What item history and code history say about data that is missing.
import { useRef, useState } from 'react';
import type { ExplorerError } from '../../domain';
import { describeExplorerError } from '../error-message';
import type { VersionPreviewResource } from '../hooks/useItemVersionPreview';
import { cn } from '../lib/utils';
import { ErrorTechnicalDetails } from './ErrorTechnicalDetails';
import { Button } from './ui/button';

/** Something a history dialog loads, and how its failure reads. */
export interface HistorySource {
  /** Starts a sentence, e.g. "Publication status". */
  readonly name: string;
  readonly resource: VersionPreviewResource;
  /** The dialog has little to show without it, so its failure is an error, not a warning. */
  readonly essential?: boolean;
  /** Replaces "… couldn’t load." */
  readonly failure?: string | undefined;
  /** Replaces the advice for the kind of failure. */
  readonly recovery?: string | undefined;
}

interface FailedSource extends HistorySource {
  readonly error: ExplorerError;
  readonly recovery: string;
}

/**
 * What of a history could not load. Sources that failed for the same reason share one notice, with
 * the advice said once and one Retry, so several failures leave room for the versions.
 */
export function HistoryNotices({ sources }: { readonly sources: readonly HistorySource[] }) {
  // A retried query forgets its failure, so its notice holds it until the retry settles.
  const [retried, setRetried] = useState<ReadonlyMap<string, ExplorerError>>(new Map());
  const failed = sources.flatMap((source): readonly FailedSource[] => {
    const error = source.resource.error ?? retried.get(source.name);
    if (!error) return [];
    const recovery =
      source.recovery ?? describeExplorerError(error, window.location.origin).recovery;
    return [{ ...source, error, recovery }];
  });
  const causes = [...new Set(failed.map(({ recovery }) => recovery))];
  // By position, so a retry that fails for another reason keeps the button and its focus.
  return causes.map((recovery, index) => {
    const group = failed.filter((source) => source.recovery === recovery);
    const names = new Set(group.map(({ name }) => name));
    return (
      <HistoryNotice
        key={index}
        recovery={recovery}
        sources={group}
        retrying={group.some(({ name }) => retried.has(name))}
        onRetry={async () => {
          setRetried((held) => new Map([...held, ...group.map((s) => [s.name, s.error] as const)]));
          const recovered = await Promise.all(group.map(({ resource }) => resource.retry()));
          setRetried((held) => new Map([...held].filter(([name]) => !names.has(name))));
          return recovered.every(Boolean);
        }}
      />
    );
  });
}

function listed(names: readonly string[]): string {
  const [first = '', ...rest] = names.map((name, index) => (index ? name.toLowerCase() : name));
  const last = rest.pop();
  return last ? `${[first, ...rest].join(', ')} and ${last}` : first;
}

function HistoryNotice({
  recovery,
  sources,
  retrying,
  onRetry,
}: {
  readonly recovery: string;
  readonly sources: readonly FailedSource[];
  readonly retrying: boolean;
  /** Loads the sources again and returns whether all of them did. */
  readonly onRetry: () => Promise<boolean>;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const stale = sources.filter(({ resource }) => resource.isLoaded).map(({ name }) => name);
  const missing = sources.filter(({ resource }) => !resource.isLoaded);
  const [onlyMissing] = missing;
  const retry = async () => {
    const pressed = button.current;
    const aside = pressed?.closest('aside');
    const focused = document.activeElement === pressed;
    const recovered = await onRetry();
    // The button leaves with its notice. Someone who moved on meanwhile keeps their place.
    const { activeElement } = document;
    if (!recovered || !focused) return;
    if (activeElement !== pressed && activeElement !== document.body) return;
    aside?.querySelector<HTMLElement>('input, [role="combobox"]')?.focus();
  };
  return (
    <div
      className={cn(
        'rounded-md border px-2.5 py-2 text-xs',
        missing.some(({ essential }) => essential)
          ? 'border-destructive/35 bg-destructive/10'
          : 'border-warning-border bg-warning',
      )}
      role="alert"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1">
          {onlyMissing ? (
            <p className="m-0">
              {(missing.length === 1 ? onlyMissing.failure : undefined) ??
                `${listed(missing.map(({ name }) => name))} couldn’t load.`}
            </p>
          ) : null}
          {stale.length > 0 ? (
            <p className="m-0">
              Couldn’t refresh {listed(stale).toLowerCase()}. Showing what loaded before.
            </p>
          ) : null}
        </div>
        <Button
          ref={button}
          className="-my-0.5 -mr-1 h-6 shrink-0 px-2 text-xs"
          size="sm"
          variant="outline"
          disabled={retrying}
          focusableWhenDisabled
          onClick={() => void retry()}
        >
          {retrying ? 'Retrying…' : 'Retry'}
        </Button>
      </div>
      <p className="m-0 mt-1 text-[11px] leading-4 text-muted-foreground">{recovery}</p>
      <ErrorTechnicalDetails className="mt-2" error={sources.map(({ error }) => error)} />
    </div>
  );
}

/** Says that a search found no version, or that it cannot tell while something is missing. */
export function NoVersionsFound({
  historyLoaded,
  sources,
}: {
  /** Without the history, a search sees only the version the table shows. */
  readonly historyLoaded: boolean;
  /** What else the search reads besides version numbers, by name. */
  readonly sources: readonly (readonly [name: string, resource: VersionPreviewResource])[];
}) {
  const names = (matches: (resource: VersionPreviewResource) => boolean) =>
    sources.filter(([, resource]) => matches(resource)).map(([name]) => name);
  const pending = names((resource) => resource.isLoading);
  const unavailable = names((resource) => !resource.isLoading && !resource.isLoaded);
  return (
    <p className="px-2 py-6 text-center text-xs text-muted-foreground" role="status">
      {!historyLoaded
        ? 'Search is limited to the version shown in the table.'
        : pending.length > 0
          ? `No match yet. Still checking ${pending.join(' and ')}…`
          : unavailable.length > 0
            ? `No version number matches. Search cannot check ${unavailable.join(' and ')}, which couldn’t load.`
            : 'No saved versions match this search.'}
    </p>
  );
}
