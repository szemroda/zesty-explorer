import { Building2, Check } from 'lucide-react';
import { useId, useMemo, useRef, useState, type RefObject } from 'react';
import {
  deploymentLabels,
  type Deployment,
  type InstanceListEntry,
  type InstanceReference,
} from '../../domain';
import { describeExplorerError } from '../error-message';
import type { InstanceListQueryResult } from '../hooks/useInstanceList';
import { usePastedUrl } from '../hooks/usePastedUrl';
import { usePickerList } from '../hooks/usePickerList';
import { cn } from '../lib/utils';
import { ErrorTechnicalDetails } from './ErrorTechnicalDetails';
import { looksLikeUrl } from '../pasted-url';
import { bestMatch, keepSearchFocused, matchesTerms, searchTerms } from '../picker-list';
import {
  MatchedText,
  PastedUrlHelp,
  PastedUrlOption,
  PickerSearch,
  PickerSkeleton,
} from './PickerSearch';
import { Button } from './ui/button';

interface InstancePickerProps {
  readonly query: InstanceListQueryResult;
  readonly deployment: Deployment;
  /** The instance open now, shown first when the instance list does not include it. */
  readonly current: InstanceReference | undefined;
  readonly onChoose: (instance: InstanceReference) => void;
  /** Opens a pasted Zesty URL and returns what is wrong with it, if anything. */
  readonly onPasteUrl: (url: string) => string | undefined;
  /** Receives the search field, so a dialog around the picker can focus it. */
  readonly searchInput: RefObject<HTMLInputElement | null>;
  readonly autoFocus?: boolean;
  readonly className?: string;
}

interface InstanceChoice extends InstanceListEntry {
  readonly unlisted?: true;
}

const deployments = Object.keys(deploymentLabels) as Deployment[];

function sameInstance(left: InstanceReference, right: InstanceReference): boolean {
  return left.instanceZuid === right.instanceZuid && left.deployment === right.deployment;
}

/**
 * The instances one session token can read in one deployment, searchable by name or ZUID. The
 * search also takes a pasted Zesty URL, which opens an instance the list does not show.
 */
export function InstancePicker({
  query,
  deployment,
  current,
  onChoose,
  onPasteUrl,
  searchInput,
  autoFocus = false,
  className,
}: InstancePickerProps) {
  const listId = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  // The option the keyboard reached. Until it moves, the open instance or first match is active.
  const [reached, setReached] = useState<InstanceReference>();
  const { refusal, clearRefusal, openUrl } = usePastedUrl(onPasteUrl);
  const listed = useMemo(
    () =>
      (query.list?.instances ?? []).toSorted((left, right) => {
        const unnamed = Number(!left.name) - Number(!right.name);
        return (
          unnamed ||
          (left.name ?? '').localeCompare(right.name ?? '', undefined, { sensitivity: 'base' }) ||
          left.reference.instanceZuid.localeCompare(right.reference.instanceZuid)
        );
      }),
    [query.list],
  );
  const unlisted =
    current && !listed.some((entry) => sameInstance(entry.reference, current))
      ? { reference: current, unlisted: true as const }
      : undefined;
  const choices: readonly InstanceChoice[] = unlisted ? [unlisted, ...listed] : listed;
  const pastingUrl = looksLikeUrl(search);
  const terms = pastingUrl ? [] : searchTerms(search);
  const visible = pastingUrl
    ? []
    : choices.filter((choice) =>
        matchesTerms(terms, [choice.name ?? '', choice.reference.instanceZuid]),
      );
  const initial =
    reached ??
    (terms.length === 0
      ? current
      : bestMatch(visible, search, (choice) => choice.name ?? choice.reference.instanceZuid)
          ?.reference);
  const initialIndex = initial
    ? visible.findIndex((choice) => sameInstance(choice.reference, initial))
    : -1;
  const active = Math.max(initialIndex, 0);
  const optionId = (index: number) => `${listId}-option-${index}`;
  const failure = query.error
    ? { ...describeExplorerError(query.error, window.location.origin), error: query.error }
    : undefined;
  const otherDeployments = deployments
    .filter((candidate) => candidate !== deployment)
    .map((candidate) => deploymentLabels[candidate])
    .join(' or ');

  const list = usePickerList(scroller, optionId(active), `${search}:${listed.length}`);

  const submitUrl = (url: string) => {
    if (openUrl(url)) setSearch('');
  };
  const choose = (choice: InstanceChoice | undefined) => {
    if (choice) onChoose(choice.reference);
  };

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div className="grid gap-3 px-4 pb-3">
        <PickerSearch
          label="Search instances by name or ZUID, or paste a Zesty URL"
          value={search}
          onChange={(next) => {
            setSearch(next);
            setReached(undefined);
            clearRefusal();
          }}
          listId={listId}
          activeOptionId={
            (pastingUrl ? !refusal : visible.length > 0) ? optionId(active) : undefined
          }
          list={list}
          onMove={(offset) =>
            setReached(
              visible[Math.min(Math.max(active + offset, 0), visible.length - 1)]?.reference,
            )
          }
          onEnter={() => (pastingUrl ? submitUrl(search) : choose(visible[active]))}
          onPasteUrl={submitUrl}
          problemId={pastingUrl && refusal ? `${listId}-problem` : undefined}
          inputRef={searchInput}
          autoFocus={autoFocus}
        />
      </div>
      {/* Browsers make a scroller a tab stop; the search field already scrolls this one. */}
      <div
        ref={scroller}
        tabIndex={-1}
        className="border-border min-h-0 flex-1 overflow-y-auto border-t p-2 outline-none"
      >
        <div
          id={listId}
          role="listbox"
          aria-label="Instances"
          onMouseDown={keepSearchFocused(searchInput)}
        >
          {pastingUrl ? (
            refusal ? null : (
              <PastedUrlOption id={optionId(0)} url={search} onChoose={() => submitUrl(search)} />
            )
          ) : (
            visible.map((choice, index) => {
              const isCurrent = Boolean(current && sameInstance(choice.reference, current));
              return (
                <div
                  key={`${choice.reference.instanceZuid}:${choice.reference.deployment}`}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === active}
                  tabIndex={-1}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm',
                    index === active ? 'bg-accent' : 'hover:bg-surface-menu-hover',
                  )}
                  onClick={() => choose(choice)}
                >
                  <Building2
                    size={15}
                    className="text-muted-foreground shrink-0"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      <MatchedText
                        text={choice.name ?? choice.reference.instanceZuid}
                        terms={terms}
                      />
                    </span>
                    <span className="text-muted-foreground block truncate text-xs">
                      {choice.unlisted && query.list ? (
                        'Not in your instance list'
                      ) : (
                        <MatchedText text={choice.reference.instanceZuid} terms={terms} />
                      )}
                    </span>
                  </span>
                  {isCurrent ? (
                    <span className="text-primary flex items-center gap-1 text-xs font-medium">
                      <Check size={13} aria-hidden="true" /> Open
                    </span>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
        {pastingUrl ? (
          <PastedUrlHelp
            problemId={`${listId}-problem`}
            refusal={refusal}
            description="A Zesty Manager or Instances API URL of an instance, collection, or item. Use it for an instance the list does not show."
          />
        ) : null}
        {!pastingUrl && query.isLoading ? (
          <PickerSkeleton label="Loading instance list" rowClassName="h-[52px]" />
        ) : null}
        {!pastingUrl && query.list && choices.length > 0 && visible.length === 0 ? (
          <p className="text-muted-foreground px-3 py-4 text-sm">
            No instance matches. Paste its Zesty URL to open it.
          </p>
        ) : null}
        {!pastingUrl && query.list && choices.length === 0 ? (
          <p className="text-muted-foreground px-3 py-4 text-sm" role="status">
            Zesty lists no {deploymentLabels[deployment]} instances for this session token. If you
            work in {otherDeployments}, use another session token or deployment. Or paste a Zesty
            URL.
          </p>
        ) : null}
      </div>
      {failure ? (
        <div
          className="border-destructive/40 bg-destructive/10 text-destructive m-2 grid gap-1 rounded-md border p-3 text-sm"
          role="alert"
        >
          <p>{failure.message}</p>
          <p>{failure.recovery}</p>
          <p>Paste a Zesty URL above to open an instance directly.</p>
          <ErrorTechnicalDetails error={failure.error} />
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void query.refresh();
                // This button is gone while the list loads.
                searchInput.current?.focus();
              }}
            >
              Retry instance list
            </Button>
          </div>
        </div>
      ) : query.list?.warning || query.list?.truncated ? (
        <div
          className="m-2 grid gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
          role="status"
        >
          {query.list.warning ? <p>{query.list.warning.message}</p> : null}
          {query.list.truncated ? (
            <p>
              Zesty returned {query.list.truncated.returned} of {query.list.truncated.total}{' '}
              instances.
            </p>
          ) : null}
          <p>Paste a Zesty URL above to open one that is missing.</p>
          {query.list.warning ? <ErrorTechnicalDetails error={query.list.warning} /> : null}
        </div>
      ) : null}
    </div>
  );
}
