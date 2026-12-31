// The saved versions list and version pickers shared by item history and code history.
import { Check, Clock3, History, LoaderCircle, Search } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { ExplorerError } from '../../domain';
import { describeExplorerError } from '../error-message';
import type { VersionPreviewResource } from '../hooks/useItemVersionPreview';
import type { VersionNumberPair, VersionPair } from '../item-version-comparison';
import { authorLabel, formattedDate, type SavedVersionOption } from '../item-version-preview';
import { cn } from '../lib/utils';
import { ErrorTechnicalDetails } from './ErrorTechnicalDetails';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Field, FieldDescription, FieldLabel } from './ui/field';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';
import { TooltipTrigger } from './ui/tooltip';

export type HistoryMode = 'view' | 'compare';

export function VersionBadges({ option }: { readonly option: SavedVersionOption }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {option.latestSaved ? (
        <Badge className="border-sky-500/40 bg-sky-500/10 text-sky-300">Latest saved</Badge>
      ) : null}
      {option.currentlyPublished ? (
        <Badge className="border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
          Currently published
        </Badge>
      ) : null}
      {option.scheduledAt ? (
        <Badge className="border-amber-500/40 bg-amber-500/10 text-amber-300">Scheduled</Badge>
      ) : null}
      {option.currentInView ? <Badge variant="outline">Shown in tables</Badge> : null}
    </div>
  );
}

const versionKeys: Readonly<Record<string, (index: number, count: number) => number>> = {
  ArrowDown: (index, count) => Math.min(index + 1, count - 1),
  ArrowRight: (index, count) => Math.min(index + 1, count - 1),
  ArrowUp: (index) => Math.max(index - 1, 0),
  ArrowLeft: (index) => Math.max(index - 1, 0),
  Home: () => 0,
  End: (_, count) => count - 1,
};

/**
 * Saved versions as one radio group: a single Tab stop, and arrow keys, Home and End move the
 * selection, so a long history does not cost a Tab per version.
 */
export function VersionCardList({
  options,
  selectedNumber,
  onSelect,
}: {
  readonly options: readonly SavedVersionOption[];
  readonly selectedNumber: number | undefined;
  readonly onSelect: (number: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // The selected card takes Tab, or the first one while a search hides the selection.
  const tabStop = options.some((option) => option.number === selectedNumber)
    ? selectedNumber
    : options[0]?.number;
  return (
    <div
      ref={list}
      role="radiogroup"
      aria-label="Saved versions"
      className="space-y-2"
      onKeyDown={(event) => {
        const move = versionKeys[event.key];
        const index = options.findIndex(
          (option) => String(option.number) === (event.target as HTMLElement).dataset.version,
        );
        if (!move || index < 0) return;
        event.preventDefault();
        const next = options[move(index, options.length)];
        if (!next) return;
        onSelect(next.number);
        list.current?.querySelector<HTMLElement>(`[data-version="${next.number}"]`)?.focus();
      }}
    >
      {options.map((option) => (
        <VersionCard
          key={option.number}
          option={option}
          selected={option.number === selectedNumber}
          tabbable={option.number === tabStop}
          onSelect={() => onSelect(option.number)}
        />
      ))}
    </div>
  );
}

function VersionCard({
  option,
  selected,
  tabbable,
  onSelect,
}: {
  readonly option: SavedVersionOption;
  readonly selected: boolean;
  readonly tabbable: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      tabIndex={tabbable ? 0 : -1}
      data-version={option.number}
      className={`relative w-full rounded-lg border px-3 py-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-foreground/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
        selected
          ? 'border-primary/70 bg-primary/10'
          : 'border-transparent hover:border-border hover:bg-accent/40'
      }`}
      onClick={onSelect}
    >
      <span className="flex items-center justify-between gap-3">
        <strong className="text-sm">Version {option.number}</strong>
        {selected ? <Check className="text-primary" size={16} aria-hidden="true" /> : null}
      </span>
      <span className="mt-1 block text-[11px] leading-4 text-muted-foreground [overflow-wrap:anywhere]">
        {formattedDate(option.savedAt)} · {authorLabel(option)}
      </span>
      <span className="mt-2 block">
        <VersionBadges option={option} />
      </span>
      <span className="mt-2 block empty:hidden">
        <PublishSchedule option={option} />
      </span>
    </button>
  );
}

function PublishSchedule({ option }: { readonly option: SavedVersionOption }) {
  if (!option.scheduledAt) return null;
  return (
    <span className="flex items-start gap-1.5 text-[11px] leading-4 text-amber-300">
      <Clock3 className="mt-0.5 shrink-0" size={12} aria-hidden="true" />
      Publishes {formattedDate(option.scheduledAt)}
      {option.additionalSchedules ? ` · +${option.additionalSchedules} more` : ''}
    </span>
  );
}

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
    const aside = button.current?.closest('aside');
    const focused = document.activeElement === button.current;
    if ((await onRetry()) && focused) {
      aside?.querySelector<HTMLElement>('input, [role="combobox"]')?.focus();
    }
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

function VersionSelect({
  label,
  options,
  selected,
  onChange,
  triggerRef,
}: {
  readonly label: string;
  readonly options: readonly SavedVersionOption[];
  readonly selected: SavedVersionOption;
  readonly onChange: (number: number) => void;
  readonly triggerRef?: Ref<HTMLButtonElement> | undefined;
}) {
  return (
    <Field className="gap-1.5">
      <FieldLabel className="text-muted-foreground">{label}</FieldLabel>
      <Select
        items={options.map(({ number }) => ({ label: `Version ${number}`, value: number }))}
        value={selected.number}
        disabled={options.length < 2}
        onValueChange={(number) => {
          if (number !== null) onChange(number);
        }}
      >
        <SelectTrigger ref={triggerRef} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false}>
          {options.map((option) => (
            <SelectItem
              key={option.number}
              value={option.number}
              // Matched while typing, so digits alone jump to a version.
              label={String(option.number)}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium">Version {option.number}</span>
                <VersionBadges option={option} />
              </div>
              <div className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                {formattedDate(option.savedAt)} · {authorLabel(option)}
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldDescription className="px-1 text-[11px] leading-4 [overflow-wrap:anywhere]">
        {formattedDate(selected.savedAt)} · {authorLabel(selected)}
      </FieldDescription>
      <div className="grid gap-1.5 px-1 empty:hidden">
        <VersionBadges option={selected} />
        <PublishSchedule option={selected} />
      </div>
    </Field>
  );
}

/**
 * Picks the versions to compare. Each select offers every version that can take its side; one that
 * would not keep Before older than After moves the other side to the version next to it.
 */
export function VersionPairSelect<Option extends SavedVersionOption>({
  options,
  pair,
  onChange,
  beforeRef,
}: {
  readonly options: readonly Option[];
  readonly pair: VersionPair<Option>;
  readonly onChange: (pair: VersionNumberPair) => void;
  readonly beforeRef?: Ref<HTMLButtonElement>;
}) {
  const published = options.find((option) => option.currentlyPublished);
  const latest = options.find((option) => option.latestSaved);
  // Options are newest first, so the newer neighbour is the one before.
  const neighbour = (number: number, step: 1 | -1) =>
    options[options.findIndex((option) => option.number === number) + step]?.number ?? number;
  return (
    <div className="space-y-4">
      <VersionSelect
        label="Before"
        triggerRef={beforeRef}
        options={options.slice(1)}
        selected={pair.before}
        onChange={(before) =>
          onChange({
            before,
            after: before < pair.after.number ? pair.after.number : neighbour(before, -1),
          })
        }
      />
      <VersionSelect
        label="After"
        options={options.slice(0, -1)}
        selected={pair.after}
        onChange={(after) =>
          onChange({
            before: after > pair.before.number ? pair.before.number : neighbour(after, 1),
            after,
          })
        }
      />
      {published && latest && published.number < latest.number ? (
        <Button
          variant="outline"
          size="sm"
          className="w-full"
          disabled={pair.before === published && pair.after === latest}
          focusableWhenDisabled
          onClick={() => onChange({ before: published.number, after: latest.number })}
        >
          Compare published with latest
        </Button>
      ) : null}
    </div>
  );
}

/**
 * What a history pane shows and how, above its scrolling body, so it stays in reach: the version
 * with its badges, `description`, and the pane's `tabs` with an `action` on what they show.
 */
export function HistoryPaneHeader({
  title,
  badges,
  description,
  toggle,
  tabs,
  action,
}: {
  readonly title: string;
  readonly badges?: ReactNode;
  readonly description: ReactNode;
  readonly toggle: ReactNode;
  readonly tabs: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="border-b border-border px-5 pt-3.5 pb-3 md:px-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="text-lg leading-7 font-bold">{title}</h2>
            {badges}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {description}
          </p>
        </div>
        <div className="shrink-0">{toggle}</div>
      </div>
      <div className="mt-3 flex min-h-9 items-center justify-between gap-3">
        {tabs}
        {action}
      </div>
    </div>
  );
}

/**
 * The scrolling body of a history pane. It keeps its place between versions, to follow one field,
 * and on return from comparing; another presentation or pair starts at the top.
 */
export function HistoryPaneBody({
  mode,
  presentation,
  pair,
  children,
}: {
  readonly mode: HistoryMode;
  readonly presentation: string;
  readonly pair: VersionPair<SavedVersionOption> | undefined;
  readonly children: ReactNode;
}) {
  const body = useRef<HTMLDivElement>(null);
  const read = useRef({ presentation, top: 0 });
  useLayoutEffect(() => {
    if (!body.current) return;
    const returning = mode === 'view' && read.current.presentation === presentation;
    body.current.scrollTop = returning ? read.current.top : 0;
  }, [mode, presentation, pair?.before.number, pair?.after.number]);
  return (
    <div
      ref={body}
      className="min-h-0 overflow-y-auto px-5 pt-2 pb-5 md:px-6 md:pb-6"
      onScroll={(event) => {
        if (mode === 'view') read.current = { presentation, top: event.currentTarget.scrollTop };
      }}
    >
      {children}
    </div>
  );
}

const HISTORY_MODES: readonly { readonly value: HistoryMode; readonly label: string }[] = [
  { value: 'view', label: 'View' },
  { value: 'compare', label: 'Compare' },
];

export function ModeToggle({
  label,
  mode,
  onChange,
  compareUnavailable,
}: {
  readonly label: string;
  readonly mode: HistoryMode;
  readonly onChange: (mode: HistoryMode) => void;
  /** Why there is nothing to compare; the toggle then only explains it. */
  readonly compareUnavailable: string | undefined;
}) {
  const reasonId = useId();
  return (
    <>
      <ToggleGroup
        className="h-9 rounded-lg p-1"
        aria-label={label}
        value={[mode]}
        onValueChange={([next]) => {
          if (next && !(next === 'compare' && compareUnavailable)) onChange(next);
        }}
      >
        {HISTORY_MODES.map(({ value, label }) =>
          value === 'compare' && compareUnavailable ? (
            <TooltipTrigger
              key={value}
              text={compareUnavailable}
              render={
                <ToggleGroupItem
                  value={value}
                  className="cursor-default px-3 opacity-40 hover:bg-transparent hover:text-muted-foreground"
                  aria-disabled
                  aria-describedby={reasonId}
                />
              }
            >
              {label}
            </TooltipTrigger>
          ) : (
            <ToggleGroupItem key={value} value={value} className="px-3">
              {label}
            </ToggleGroupItem>
          ),
        )}
      </ToggleGroup>
      <span id={reasonId} hidden>
        {compareUnavailable}
      </span>
    </>
  );
}

/** The saved versions column of a history dialog: its count, search, and list. */
export function SavedVersionsSidebar({
  isLoading,
  total,
  found,
  search,
  onSearchChange,
  searchRef,
  checking,
  children,
}: {
  readonly isLoading: boolean;
  /** Undefined when the versions could not load, so no count is claimed. */
  readonly total: number | undefined;
  /** How many versions the search finds. */
  readonly found: number;
  /** Undefined hides the search, e.g. while the column holds the compared versions. */
  readonly search: string | undefined;
  readonly onSearchChange: (search: string) => void;
  /** The search field, which the dialog focuses when it opens. */
  readonly searchRef?: Ref<HTMLInputElement>;
  /** What still loads about the listed versions, e.g. "Checking publication status…". */
  readonly checking?: string | undefined;
  readonly children: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const firstVersion = () => list.current?.querySelector<HTMLElement>('[data-version]');
  // The one version Tab reaches: the selected one, unless the search hides it.
  const tabbableVersion = () =>
    list.current?.querySelector<HTMLElement>('[data-version][tabindex="0"]');
  // A search shows its first results; otherwise the version on the right is in sight.
  useLayoutEffect(() => {
    if (isLoading || !list.current) return;
    if (search) list.current.scrollTop = 0;
    else list.current.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [isLoading, search]);
  return (
    <aside
      className="flex min-h-0 flex-col border-r border-border bg-background/70"
      aria-label="Saved versions"
      role="region"
    >
      <div className="border-b border-border p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-xs font-bold tracking-wide uppercase">
            <History className="text-primary" size={14} aria-hidden="true" /> Saved versions
          </span>
          <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
            {isLoading || total === undefined
              ? ''
              : search
                ? `${found} of ${total}`
                : `${total} total`}
          </span>
        </div>
        {search === undefined ? null : (
          <label className="relative mt-3 block">
            <Search
              className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
              size={14}
              aria-hidden="true"
            />
            <Input
              ref={searchRef}
              className="pl-9 text-xs"
              type="search"
              aria-label="Search saved versions"
              placeholder="Search version, author, or status"
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  tabbableVersion()?.focus();
                }
                if (event.key === 'Enter') firstVersion()?.click();
                // Escape clears a search first; only an empty search lets it close the dialog.
                if (event.key !== 'Escape' || search === '') return;
                event.preventDefault();
                event.stopPropagation();
                onSearchChange('');
              }}
            />
          </label>
        )}
      </div>
      <div ref={list} className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {isLoading ? (
          <p
            className="flex items-center gap-2 px-2 py-1 text-xs text-muted-foreground"
            role="status"
          >
            <LoaderCircle className="animate-spin" size={14} aria-hidden="true" /> Loading saved
            versions…
          </p>
        ) : null}
        {children}
      </div>
      {/* Below the list, so it never moves the versions when it goes. */}
      {checking ? (
        <p
          className="m-0 flex items-center gap-2 border-t border-border px-5 py-2 text-[11px] text-muted-foreground"
          role="status"
        >
          <LoaderCircle className="motion-safe:animate-spin" size={12} aria-hidden="true" />
          {checking}
        </p>
      ) : null}
    </aside>
  );
}
