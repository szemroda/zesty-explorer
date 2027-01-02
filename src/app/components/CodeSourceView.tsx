// Annotated source with a "What this code uses" card and a "How it works" card.
// Hovering an entry or step highlights its source lines; clicking pins it and scrolls to it.
import {
  ArrowDown,
  ArrowUp,
  Braces,
  CircleHelp,
  Database,
  ExternalLink,
  Globe,
  Info,
  ListOrdered,
  Puzzle,
  Variable,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { CodeFileZuid, ModelZuid } from '../../domain';
import {
  formattedLines,
  matchingLines,
  refCollection,
  savedLines,
  targetNodeId,
  type CodeAnalysis,
  type CollectionAccess,
  type ParsleyDocument,
  type SourceMode,
  type Step,
} from '../../parsley';
import { neutralTone, type CollectionTone, type ToneLookup } from '../code-presentation';
import { useOffscreenLine, type OffscreenLine, visibleSpan } from '../hooks/useOffscreenLine';
import { useBlocksInSteps } from '../hooks/useBlocksInSteps';
import { useSteps } from '../hooks/useSteps';
import { isReachable } from '../hooks/useSlashKey';
import { listKeys } from '../lib/list-keys';
import { cn } from '../lib/utils';
import { CopyButton } from './CopyButton';
import { RetryButton } from './IncompleteViewNotice';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { buttonVariants } from './ui/button-variants';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';
import { OpenSnippetButton, PlainEntries, StepEntry, UsageEntry, UsageSection } from './CodeUsage';
import { SourceLines } from './SourceLines';

export type SourcePresentation = 'formatted' | 'saved';

/** An include in this file, and where on the page the user opened its snippet from. */
export interface CallSite {
  /** Unset once the file has changed, when the include may be elsewhere. */
  readonly target?: string;
  readonly openedFrom: Card | 'source';
}

interface CodeSourceViewProps {
  readonly analysis: CodeAnalysis;
  /** The source as saved, for Copy. */
  readonly code: string;
  readonly document: ParsleyDocument;
  readonly mode: SourceMode;
  readonly presentation: SourcePresentation;
  readonly onPresentationChange: (presentation: SourcePresentation) => void;
  /** The include a user returns to: pinned and focused when the view opens. */
  readonly returnTo?: CallSite;
  readonly fieldsLoading: boolean;
  /** Set when fields failed to load, so the explanation may lack collections they relate to. */
  readonly onRetryFields?: () => Promise<void>;
  /** Collection colors, shared by every file of the instance. */
  readonly toneFor: ToneLookup;
  readonly onOpenSnippet: (fileId: CodeFileZuid, callSite: CallSite) => void;
  /** Opens the latest version of a file whose published version an include doesn't name. */
  readonly onViewLatest: (fileId: CodeFileZuid) => void;
  readonly onOpenCollection: (modelZuid: ModelZuid) => void;
}

const accessLabels: Readonly<Record<CollectionAccess, string>> = {
  loop: 'loop',
  relationship: 'via relationship',
  bound: 'this item',
  reference: 'referenced',
};

// Of a line that doesn't wrap, in pixels.
const lineHeight = 24;

function toneForTarget(
  target: string | undefined,
  steps: readonly Step[],
  toneFor: ToneLookup,
): CollectionTone {
  const collection =
    refCollection(target) ?? steps.find((step) => step.target === target)?.collection;
  return collection ? toneFor(collection) : neutralTone;
}

/**
 * Scrolls a line into view unless it already is, or returns false while it isn't rendered. A hidden
 * source keeps its place.
 */
function revealLine(container: HTMLElement | null, index: number): boolean {
  if (container?.closest('[hidden]')) return true;
  const line = container?.querySelector<HTMLElement>(`[data-line="${index}"]`);
  if (!container || !line) return false;
  const visible = visibleSpan(container);
  const { top, bottom } = line.getBoundingClientRect();
  if (top >= visible.top && bottom <= visible.bottom) return true;
  const lineTop = container.scrollTop + top - visible.top;
  container.scrollTo?.({ top: Math.max(0, lineTop - container.clientHeight / 4) });
  return true;
}

export function CodeSourceView({
  analysis,
  code,
  document,
  mode,
  presentation,
  onPresentationChange,
  returnTo,
  fieldsLoading,
  onRetryFields,
  toneFor,
  onOpenSnippet,
  onViewLatest,
  onOpenCollection,
}: CodeSourceViewProps) {
  const [hovered, setHovered] = useState<string>();
  const [pinned, setPinned] = useState(returnTo?.target);
  const { annotations } = analysis;
  const formatted = useMemo(
    () => formattedLines(document, annotations, mode),
    [annotations, document, mode],
  );
  const lines = useMemo(
    () => (presentation === 'formatted' ? formatted : savedLines(document, annotations, mode)),
    [annotations, document, formatted, mode, presentation],
  );
  // The line at the top of the view as a presentation opens.
  const [startLine, setStartLine] = useState(() =>
    pinned ? ([...matchingLines(lines, pinned)][0] ?? 0) : 0,
  );
  const shownBlocks = useBlocksInSteps(presentation, {
    lineCount: lines.length,
    startLine,
    wrapped: presentation === 'saved',
  });
  const renderedBlocks = shownBlocks.end - shownBlocks.first;
  const lineCounts = { formatted: formatted.length, saved: code.split('\n').length };
  // A refresh can bring other source, where a tag's id may belong to another tag.
  const [shownCode, setShownCode] = useState(code);
  if (code !== shownCode) {
    setShownCode(code);
    setHovered(undefined);
    if (pinned && (targetNodeId(pinned) || !matchingLines(lines, pinned).size)) {
      setPinned(undefined);
    }
  }
  const active = hovered ?? pinned;
  const matches = useMemo(
    () => (active ? matchingLines(lines, active) : undefined),
    [active, lines],
  );
  const activeTone = toneForTarget(active, analysis.steps, toneFor);
  const codeRef = useRef<HTMLDivElement>(null);
  const offscreen = useOffscreenLine(codeRef, matches, renderedBlocks);
  const usageCard = useRef<HTMLElement>(null);
  const notRecognized = useRef<HTMLElement>(null);
  const { usage, steps } = analysis;
  // As many as the card shows at once, and up to the one the view opens with.
  const [firstSteps] = useState(() =>
    Math.max(40, steps.findIndex((step) => step.target === pinned) + 1),
  );
  const { count: stepCount, complete: completeSteps } = useSteps('steps', {
    total: steps.length,
    first: firstSteps,
    step: 60,
  });
  const shownSteps = steps.slice(0, stepCount);
  const togglePin = (target: string) =>
    setPinned((current) => (current === target ? undefined : target));
  const snippetFiles = useMemo(
    () => new Map(usage.snippets.map(({ target, fileId }) => [target, fileId])),
    [usage.snippets],
  );
  const openInclude = (fileId: CodeFileZuid, include: string) =>
    onOpenSnippet(fileId, { target: include, openedFrom: 'source' });
  // Each card is one Tab stop: the last focused entry, else the pinned one, else the first.
  // Arrow keys move between its entries, and an entry's own action follows it in Tab order.
  const [focusedTarget, setFocusedTarget] = useState<string>();
  const tabStopOf = (targets: readonly string[]) =>
    [focusedTarget, pinned].find((target) => target !== undefined && targets.includes(target)) ??
    targets[0];
  const tabStops: Readonly<Record<Card, string | undefined>> = {
    usage: tabStopOf([
      ...usage.collections.map((entry) => entry.ref),
      ...[
        ...usage.inputs,
        ...usage.variables,
        ...usage.snippets,
        ...usage.remote,
        ...usage.unrecognized,
      ].map((entry) => entry.target),
    ]),
    steps: tabStopOf(shownSteps.map((step) => step.target)),
  };
  const keysHint = useId();
  // Brings a target's first line into view, or returns false while it isn't rendered.
  const reveal = useCallback(
    (target: string) => {
      const [line] = matchingLines(lines, target);
      return line === undefined || revealLine(codeRef.current, line);
    },
    [lines],
  );
  // A target pinned, or focused, before its lines rendered. They come into view once they do.
  const awaitedTarget = useRef<string>(undefined);
  // Focus previews like hover does, and scrolls to the lines, since a keyboard can't look. Every
  // entry gets this function, so a new one would render them all.
  const focusEntry = useCallback(
    (target: string) => {
      setFocusedTarget(target);
      awaitedTarget.current = reveal(target) ? undefined : target;
    },
    [reveal],
  );
  const entryProps = (target: string, card: Card) => ({
    target,
    active: active === target,
    pinned: pinned === target,
    tabbable: tabStops[card] === target,
    keysHint,
    onHover: setHovered,
    onFocus: focusEntry,
    onSelect: togglePin,
  });
  const usageProps = (target: string) => entryProps(target, 'usage');

  // Pinning scrolls the first matching line into view, in either presentation.
  const revealPinned = useEffectEvent((target: string) => {
    awaitedTarget.current = reveal(target) ? undefined : target;
  });
  useEffect(() => {
    if (pinned) revealPinned(pinned);
  }, [pinned, lines]);
  const revealAwaited = useEffectEvent(() => {
    const target = awaitedTarget.current;
    if (!target) return;
    const left = target !== pinned && !window.document.activeElement?.matches('[data-entry]');
    if (left || reveal(target)) awaitedTarget.current = undefined;
  });
  useEffect(() => revealAwaited(), [renderedBlocks]);

  const returnsToSource = useEffectEvent(() => returnTo?.openedFrom === 'source');
  useEffect(() => {
    if (returnsToSource()) codeRef.current?.focus({ preventScroll: true });
  }, []);

  // A click in the source pins without moving focus here, so Escape also clears a pin from
  // anywhere on the page; menus and dialogs handle their own Escape first.
  useEffect(() => {
    if (!pinned) return;
    const clear = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (!isReachable(codeRef.current)) return;
      const target = event.target instanceof Element ? event.target : undefined;
      // Escape in a text field leaves the field; it should not clear a highlight out of view.
      if (target?.closest('[role="dialog"], [role="listbox"], [role="menu"], input, textarea')) {
        return;
      }
      setPinned(undefined);
      setHovered(undefined);
    };
    window.document.addEventListener('keydown', clear);
    return () => window.document.removeEventListener('keydown', clear);
  }, [pinned]);

  const unrecognizedCount = usage.unrecognized.length;
  const nothingUsed =
    usage.collections.length +
      usage.inputs.length +
      usage.variables.length +
      usage.snippets.length +
      usage.remote.length +
      unrecognizedCount ===
    0;

  return (
    // Below xl a 340px side column would leave the source a third of the width, so the
    // explanations move under it, side by side.
    <div
      // Escape clears a pinned highlight, wherever focus is in the source or its explanations.
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !active) return;
        event.stopPropagation();
        setPinned(undefined);
        setHovered(undefined);
      }}
      className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_340px] gap-4 max-xl:grid-cols-1 max-xl:grid-rows-[minmax(0,3fr)_minmax(13rem,2fr)]"
    >
      <section
        className="border-border bg-surface-recessed flex min-h-0 flex-col overflow-hidden rounded-xl border"
        aria-label="Source"
      >
        <div className="border-border bg-surface-header flex items-center justify-between gap-3 border-b px-3 py-2">
          <ToggleGroup
            aria-label="Source presentation"
            value={[presentation]}
            onValueChange={([next]) => {
              if (!next) return;
              setStartLine((codeRef.current?.scrollTop ?? 0) / lineHeight);
              onPresentationChange(next);
            }}
          >
            <ToggleGroupItem value="formatted">Formatted</ToggleGroupItem>
            <ToggleGroupItem value="saved">As saved</ToggleGroupItem>
          </ToggleGroup>
          <span className="text-muted-foreground ml-auto text-xs tabular-nums">
            {lineCounts[presentation]} {lineCounts[presentation] === 1 ? 'line' : 'lines'}
            {lineCounts.saved === lineCounts.formatted
              ? null
              : presentation === 'formatted'
                ? ` · ${lineCounts.saved} as saved`
                : ` · ${lineCounts.formatted} formatted`}
          </span>
          {/* Formatted is what shows, but Copy takes the source as saved, so it says so. */}
          <CopyButton
            variant="ghost"
            size="sm"
            text={code}
            name="Source"
            label={presentation === 'formatted' ? 'Copy as saved' : 'Copy'}
          />
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col">
          {/* A Tab stop of its own, so the keyboard can scroll long source. */}
          <div
            ref={codeRef}
            role="region"
            aria-label="Source lines"
            tabIndex={0}
            className="focus-visible:ring-ring/45 relative min-h-0 flex-1 scroll-pl-12 overflow-auto py-2 font-mono motion-safe:scroll-smooth text-[12.5px] leading-6 outline-none [tab-size:2] focus-visible:ring-2 focus-visible:ring-inset"
            data-testid="code-lines"
          >
            <SourceLines
              // New elements, since changing nearly every line of the old ones takes longer.
              key={presentation}
              lines={lines}
              shownBlocks={shownBlocks}
              saved={presentation === 'saved'}
              matches={matches}
              matchClassName={activeTone.row}
              toneFor={toneFor}
              onSelect={togglePin}
              snippetFiles={snippetFiles}
              onOpenInclude={openInclude}
            />
          </div>
          {offscreen ? (
            <OffscreenLineHint
              {...offscreen}
              // Only a pinned highlight stays while the pointer moves here.
              onGo={
                active === pinned
                  ? () => {
                      codeRef.current?.focus({ preventScroll: true });
                      revealLine(codeRef.current, offscreen.line);
                    }
                  : undefined
              }
            />
          ) : null}
        </div>
      </section>

      <div className="grid min-h-0 grid-rows-[fit-content(45%)_minmax(0,1fr)] gap-4 max-xl:grid-cols-2 max-xl:grid-rows-1">
        <aside
          ref={usageCard}
          tabIndex={-1}
          className="border-border bg-card flex min-h-0 scroll-pt-20 flex-col gap-3 overflow-auto rounded-xl border px-4 pb-4 outline-none"
          aria-label="What this code uses"
          onKeyDown={moveBetweenEntries}
        >
          <div className={cardHeader}>
            <h3 className="text-sm font-semibold">What this code uses</h3>
            <p className="text-muted-foreground mt-1 text-xs">
              Select an entry to find it in the source. Esc clears it.
            </p>
            <span id={keysHint} hidden>
              Arrow keys move between entries.
            </span>
          </div>
          {onRetryFields ? (
            <div
              className="flex items-center justify-between gap-3 rounded-md border border-warning-border bg-warning px-2.5 py-1.5 text-xs text-warning-foreground"
              role="status"
            >
              Some fields couldn’t load, so related collections may be missing.
              <RetryButton onRetry={onRetryFields} finalFocus={usageCard} />
            </div>
          ) : null}
          {nothingUsed ? (
            <p className="text-muted-foreground text-xs">
              Zesty Explorer found no collections, inputs, variables, snippets, or remote requests
              in this file.
            </p>
          ) : null}

          {usage.collections.length ? (
            <UsageSection
              icon={<Database size={14} />}
              title="Collections"
              count={usage.collections.length}
            >
              {usage.collections.map(({ collection, fields, access, ref }) => {
                const tone = toneFor(collection.modelZuid);
                return (
                  <UsageEntry
                    key={ref}
                    {...usageProps(ref)}
                    actions={
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground ml-4 inline-flex items-center gap-1 text-[11px] underline-offset-4 hover:underline"
                        onClick={() => onOpenCollection(collection.modelZuid)}
                      >
                        <ExternalLink size={11} aria-hidden="true" /> Open {collection.label} in
                        Explorer
                      </button>
                    }
                  >
                    {/* The code name fills what the label leaves and truncates; badges that
                        do not fit beside the label wrap under it instead of squeezing it. */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span
                        className={cn('size-2 shrink-0 rounded-full', tone.dot)}
                        aria-hidden="true"
                      />
                      <strong className={cn('shrink-0', tone.text)}>{collection.label}</strong>
                      <code className="text-muted-foreground min-w-0 flex-1 basis-0 truncate text-[11px]">
                        {collection.name}
                      </code>
                      <span className="ml-auto flex shrink-0 gap-1">
                        {access.map((kind) => (
                          <Badge key={kind} variant="outline">
                            {accessLabels[kind]}
                          </Badge>
                        ))}
                      </span>
                    </div>
                    {fields.length ? (
                      <div className="mt-1.5 flex flex-wrap gap-1 pl-4">
                        {fields.map((field) => (
                          <span
                            key={field.name}
                            className="border-border bg-background/60 text-muted-foreground rounded border px-1.5 py-0.5 text-[11px]"
                          >
                            {field.label}
                          </span>
                        ))}
                      </div>
                    ) : fieldsLoading ? (
                      <p className="text-muted-foreground mt-1 pl-4 text-[11px]">Loading fields…</p>
                    ) : null}
                  </UsageEntry>
                );
              })}
            </UsageSection>
          ) : null}

          <PlainEntries
            icon={<Braces size={14} />}
            title="Request parameters"
            entries={usage.inputs}
            className="text-orange-300"
            entryProps={usageProps}
          />
          <PlainEntries
            icon={<Variable size={14} />}
            title="Variables"
            entries={usage.variables}
            className="text-orange-200"
            entryProps={usageProps}
          />

          {usage.snippets.length ? (
            <UsageSection
              icon={<Puzzle size={14} />}
              title="Snippets"
              count={usage.snippets.length}
            >
              {usage.snippets.map((snippet) => (
                <UsageEntry
                  key={snippet.target}
                  {...usageProps(snippet.target)}
                  actions={
                    <OpenSnippetButton
                      snippet={snippet}
                      callSite={{ target: snippet.target, openedFrom: 'usage' }}
                      returnTo={returnTo}
                      onOpen={onOpenSnippet}
                      onViewLatest={onViewLatest}
                    />
                  }
                >
                  <code className="text-teal-300">{snippet.label}</code>
                  {snippet.detail ? (
                    <span className="text-muted-foreground ml-2 text-[11px]">{snippet.detail}</span>
                  ) : null}
                </UsageEntry>
              ))}
            </UsageSection>
          ) : null}

          <PlainEntries
            icon={<Globe size={14} />}
            title="Remote requests"
            entries={usage.remote}
            className="break-all text-[11px] text-emerald-300/85"
            entryProps={usageProps}
          />

          {unrecognizedCount ? (
            <UsageSection
              icon={<CircleHelp size={14} />}
              title="Not recognized"
              ref={notRecognized}
              count={unrecognizedCount}
            >
              <p className="text-muted-foreground px-2 text-[11px]">
                Zesty Explorer could not interpret these. That alone does not mean the code is
                wrong.
              </p>
              {usage.unrecognized.map((entry) => (
                <UsageEntry key={entry.target} {...usageProps(entry.target)}>
                  <code className="text-code-content break-all">{entry.label}</code>
                  {entry.detail ? (
                    <p className="text-muted-foreground mt-0.5 text-[11px]">{entry.detail}</p>
                  ) : null}
                </UsageEntry>
              ))}
            </UsageSection>
          ) : null}
        </aside>

        <section
          className="border-border bg-card flex min-h-0 scroll-pt-16 flex-col gap-2 overflow-auto rounded-xl border px-4 pb-4"
          aria-label="How it works"
          // End leads to the last step, also while the list renders.
          onKeyDownCapture={completeSteps}
          onKeyDown={moveBetweenEntries}
        >
          <div className={cardHeader}>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold">
              <ListOrdered size={15} aria-hidden="true" /> How it works
            </h3>
            <p className="text-muted-foreground mt-1 text-xs">What the code does, in order.</p>
          </div>
          {unrecognizedCount ? (
            <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <Info size={14} className="shrink-0" aria-hidden="true" />
              Partly explained.
              <button
                type="button"
                className="text-foreground focus-visible:ring-ring/45 rounded-sm underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2"
                onClick={() =>
                  notRecognized.current?.querySelector<HTMLElement>('[data-entry]')?.focus()
                }
              >
                {unrecognizedCount} {unrecognizedCount === 1 ? 'part' : 'parts'} not recognized
              </button>
            </p>
          ) : null}
          {steps.length ? (
            <ol className="grid gap-0.5">
              {shownSteps.map((step) => (
                <StepEntry
                  key={step.target}
                  step={step}
                  {...entryProps(step.target, 'steps')}
                  toneFor={toneFor}
                  returnTo={returnTo}
                  onOpenSnippet={onOpenSnippet}
                  onViewLatest={onViewLatest}
                />
              ))}
            </ol>
          ) : (
            <p className="text-muted-foreground text-xs">
              This file has no loops, conditions, assignments, or includes to explain.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

type Card = 'usage' | 'steps';

// A card's heading stays while its entries scroll.
const cardHeader = 'bg-card sticky top-0 z-10 -mx-4 px-4 pt-4 pb-2';

// Says where the closest highlighted line is while none is in view.
function OffscreenLineHint({
  line,
  above,
  onGo,
}: OffscreenLine & { readonly onGo: (() => void) | undefined }) {
  const className = cn(
    'absolute right-5 h-7 rounded-full shadow-md shadow-black/40',
    above ? 'top-3' : 'bottom-3',
  );
  const Arrow = above ? ArrowUp : ArrowDown;
  const label = (
    <>
      Line {line + 1} <Arrow size={13} aria-hidden="true" />
    </>
  );
  if (onGo) {
    return (
      <Button
        variant="outline"
        size="sm"
        className={className}
        aria-label={`Go to line ${line + 1}`}
        onClick={onGo}
      >
        {label}
      </Button>
    );
  }
  return (
    <span
      className={cn(
        buttonVariants({ variant: 'outline', size: 'sm' }),
        className,
        'pointer-events-none',
      )}
      aria-hidden="true"
    >
      {label}
    </span>
  );
}

// Arrow keys, Home and End move focus between a card's entries.
function moveBetweenEntries(event: ReactKeyboardEvent<HTMLElement>) {
  const move = listKeys[event.key];
  if (!move) return;
  const entries = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-entry]')];
  const index = entries.indexOf(event.target as HTMLElement);
  if (index < 0) return;
  event.preventDefault();
  entries[move(index, entries.length)]?.focus();
}
