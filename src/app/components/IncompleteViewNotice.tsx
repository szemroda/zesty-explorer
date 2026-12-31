import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { CollectionNode, ContentScope, ModelZuid } from '../../domain';
import { flattenCollectionNodes, nodesByLoadState, type LoadedView } from '../load-view';
import { listNames } from '../lib/utils';
import { Button } from './ui/button';

interface IncompleteViewNoticeProps {
  readonly root: CollectionNode;
  readonly loadedView: LoadedView;
  readonly contentScope: ContentScope;
  readonly failedPublications: ReadonlySet<ModelZuid>;
  readonly onRetry: () => Promise<void>;
  /** Takes the focus Retry held once everything has loaded and the notice goes. */
  readonly finalFocus: RefObject<HTMLElement | null>;
}

/** A line under a table's toolbar about data it is missing. */
export function MissingDataNotice({ children }: { readonly children: ReactNode }) {
  return (
    <div
      className="flex items-center justify-between gap-4 border-b border-warning-border bg-warning px-3.5 py-2 text-xs text-warning-foreground"
      role="status"
    >
      {children}
    </div>
  );
}

/** Names the view's collections that failed to load or loaded only in part; nothing while all is well. */
export function IncompleteViewNotice({
  root,
  loadedView,
  contentScope,
  failedPublications,
  onRetry,
  finalFocus,
}: IncompleteViewNoticeProps) {
  // They don't count as failed while they load again, but the notice and its button stay.
  const [retrying, setRetrying] = useState<ReadonlySet<ModelZuid>>(new Set());
  const nodes = flattenCollectionNodes(root);
  const { failed, partial } = nodesByLoadState(nodes, loadedView, contentScope);
  const unknown = nodes.filter(
    ({ reference: { modelZuid } }) => failedPublications.has(modelZuid) || retrying.has(modelZuid),
  );
  if (failed.length + partial.length + unknown.length === 0) return null;
  return (
    <MissingDataNotice>
      <div className="grid gap-1">
        {failed.length > 0 ? (
          <p className="m-0">
            <strong>{listNames(failed)} couldn’t load.</strong> Filters, search, and names that need{' '}
            {failed.length === 1 ? 'it' : 'them'} are incomplete.
          </p>
        ) : null}
        {unknown.length > 0 ? (
          <p className="m-0">
            <strong>The publication status of {listNames(unknown)} couldn’t load.</strong> Filters
            on it can’t tell which items match.
          </p>
        ) : null}
        {partial.length > 0 ? (
          <p className="m-0">
            <strong>{listNames(partial)} loaded only in part</strong> because of the item limit.
            Results may be incomplete.
          </p>
        ) : null}
      </div>
      {failed.length + unknown.length > 0 ? (
        <RetryButton
          finalFocus={finalFocus}
          onRetry={async () => {
            setRetrying(failedPublications);
            await onRetry();
            setRetrying(new Set());
          }}
        />
      ) : null}
    </MissingDataNotice>
  );
}

/** Retries a load, then hands focus on if the button leaves with it. */
export function RetryButton({
  onRetry,
  finalFocus,
}: Pick<IncompleteViewNoticeProps, 'onRetry' | 'finalFocus'>) {
  const button = useRef<HTMLButtonElement>(null);
  const [retrying, setRetrying] = useState(false);

  // Runs while the leaving button still has focus.
  useLayoutEffect(() => {
    const element = button.current;
    const next = finalFocus.current;
    return () => {
      if (element && document.activeElement === element) next?.focus();
    };
  }, [finalFocus]);

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    await onRetry();
    setRetrying(false);
  }

  return (
    <Button
      ref={button}
      variant="outline"
      size="sm"
      className="h-7 shrink-0"
      aria-disabled={retrying}
      onClick={() => void retry()}
    >
      {retrying ? 'Retrying…' : 'Retry'}
    </Button>
  );
}
