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
  isTextTarget,
  matchingLines,
  refCollection,
  targetNodeId,
  textTarget,
  type CodeAnalysis,
  type CollectionAccess,
  type DisplayLine,
  type Step,
} from '../../parsley';
import { neutralTone, type CollectionTone, type ToneLookup } from '../code-presentation';
import { useOffscreenLine, type OffscreenLine } from '../hooks/useOffscreenLine';
import { termsPattern } from '../picker-list';
import { isReachable } from '../hooks/useSlashKey';
import { matchingRanges, useTextHighlight } from '../hooks/useTextHighlight';
import { listKeys } from '../lib/list-keys';
import { cn } from '../lib/utils';
import { CopyButton } from './CopyButton';
import { RetryButton } from './IncompleteViewNotice';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { buttonVariants } from './ui/button-variants';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';
import {
  OpenSnippetButton,
  PlainEntries,
  StepContent,
  UsageEntry,
  UsageSection,
} from './CodeUsage';
import { SourceLines } from './SourceLines';

export type SourcePresentation = 'formatted' | 'saved';

/** An include in this file, and where on the page the user opened its snippet from. */
export interface CallSite {
  /** Unset once the file has changed, when the include may be elsewhere. */
  readonly target?: string;
  readonly openedFrom: Card | 'source';
}

/** Text to mark in the source. Each new object marks it and shows its first match again. */
export interface FoundText {
  readonly text: string;
}

interface CodeSourceViewProps {
  readonly analysis: CodeAnalysis;
  /** The source as saved, for Copy. */
  readonly code: string;
  readonly saved: readonly DisplayLine[];
  readonly formatted: readonly DisplayLine[];
  readonly presentation: SourcePresentation;
  readonly onPresentationChange: (presentation: SourcePresentation) => void;
  /** The include a user returns to: pinned and focused when the view opens. */
  readonly returnTo?: CallSite;
  /** Text whose lines are pinned; without it, a pin on found text goes. */
  readonly find?: FoundText;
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

function toneForTarget(
  target: string | undefined,
  steps: readonly Step[],
  toneFor: ToneLookup,
): CollectionTone {
  const collection =
    refCollection(target) ?? steps.find((step) => step.target === target)?.collection;
  return collection ? toneFor(collection) : neutralTone;
}

export function CodeSourceView({
  analysis,
  code,
  saved,
  formatted,
  presentation,
  onPresentationChange,
  returnTo,
  find,
  fieldsLoading,
  onRetryFields,
  toneFor,
  onOpenSnippet,
  onViewLatest,
  onOpenCollection,
}: CodeSourceViewProps) {
  const [hovered, setHovered] = useState<string>();
  const [pinned, setPinned] = useState(
    returnTo?.target ?? (find ? textTarget(find.text) : undefined),
  );
  const [shownFind, setShownFind] = useState(find);
  if (find !== shownFind) {
    setShownFind(find);
    setHovered(undefined);
    if (find) setPinned(textTarget(find.text));
    else if (pinned && isTextTarget(pinned)) setPinned(undefined);
  }
  const lines = presentation === 'formatted' ? formatted : saved;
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
  const foundPattern = useMemo(
    () => (find && pinned && isTextTarget(pinned) ? termsPattern([find.text]) : undefined),
    [find, pinned],
  );
  useTextHighlight(codeRef, codeText, foundPattern);
  // Found text leads on from match to match; other highlights only point to the closest line.
  const offscreen = useOffscreenLine(
    codeRef,
    matches,
    foundPattern && !hovered ? 'next' : 'closest',
  );
  const usageCard = useRef<HTMLElement>(null);
  const notRecognized = useRef<HTMLElement>(null);
  const { usage, steps } = analysis;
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
    steps: tabStopOf(steps.map((step) => step.target)),
  };
  const keysHint = useId();
  // Brings a target's first line into view unless it already is.
  const reveal = (target: string) => revealLine(Math.min(...matchingLines(lines, target)));
  const revealLine = (index: number) => {
    const container = codeRef.current;
    const line = container?.querySelector<HTMLElement>(`[data-line="${index}"]`);
    if (!container || !line) return;
    const top = line.offsetTop;
    const visible =
      top >= container.scrollTop &&
      top + line.offsetHeight <= container.scrollTop + container.clientHeight;
    const [found] = foundPattern ? matchingRanges(line.querySelector(codeText)!, foundPattern) : [];
    const left =
      found && hiddenSideways(container, found) ? sidewaysTo(container, found) : undefined;
    if (visible && left === undefined) return;
    const far = left !== undefined && Math.abs(left - container.scrollLeft) > maxSmoothScroll;
    container.scrollTo?.({
      // A smooth scroll along a very long line takes seconds.
      ...(far ? { behavior: 'instant' } : {}),
      ...(visible ? {} : { top: Math.max(0, top - container.clientHeight / 4) }),
      ...(left === undefined ? {} : { left }),
    });
  };
  const entryProps = (target: string, card: Card) => ({
    active: active === target,
    pinned: pinned === target,
    tabbable: tabStops[card] === target,
    keysHint,
    onEnter: () => setHovered(target),
    onLeave: () => setHovered(undefined),
    // Focus previews like hover does, and scrolls to the lines, since a keyboard can't look.
    onFocus: () => {
      setFocusedTarget(target);
      reveal(target);
    },
    onSelect: () => togglePin(target),
  });
  const usageProps = (target: string) => entryProps(target, 'usage');

  // Pinning scrolls the first matching line into view, in either presentation.
  const revealPinned = useEffectEvent((target: string) => reveal(target));
  useEffect(() => {
    if (pinned) revealPinned(pinned);
  }, [pinned, lines, find]);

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
    document.addEventListener('keydown', clear);
    return () => document.removeEventListener('keydown', clear);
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
              if (next) onPresentationChange(next);
            }}
          >
            <ToggleGroupItem value="formatted">Formatted</ToggleGroupItem>
            <ToggleGroupItem value="saved">As saved</ToggleGroupItem>
          </ToggleGroup>
          <span className="text-muted-foreground ml-auto text-xs tabular-nums">
            {lines.length} {lines.length === 1 ? 'line' : 'lines'}
            {saved.length === formatted.length
              ? null
              : presentation === 'formatted'
                ? ` · ${saved.length} as saved`
                : ` · ${formatted.length} formatted`}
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
              lines={lines}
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
                      revealLine(offscreen.line);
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
              {steps.map((step) => (
                <li key={step.target} style={{ paddingLeft: `${step.depth * 14}px` }}>
                  <UsageEntry
                    {...entryProps(step.target, 'steps')}
                    actions={
                      step.snippet ? (
                        <OpenSnippetButton
                          snippet={step.snippet}
                          callSite={{ target: step.target, openedFrom: 'steps' }}
                          returnTo={returnTo}
                          onOpen={onOpenSnippet}
                          onViewLatest={onViewLatest}
                          className="ml-5"
                        />
                      ) : undefined
                    }
                  >
                    <StepContent step={step} toneFor={toneFor} />
                  </UsageEntry>
                </li>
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

/** The part of a line that holds its code, without the line number. */
const codeText = '[data-code-text]';

const gutterWidth = 48;

const maxSmoothScroll = 3000;

function hiddenSideways(container: HTMLElement, range: Range): boolean {
  const pane = container.getBoundingClientRect();
  const text = range.getBoundingClientRect();
  return text.left < pane.left + gutterWidth || text.right > pane.left + container.clientWidth;
}

// The scroll offset that shows the text a quarter of the way into the pane.
function sidewaysTo(container: HTMLElement, range: Range): number {
  const offset = range.getBoundingClientRect().left - container.getBoundingClientRect().left;
  return Math.max(0, container.scrollLeft + offset - gutterWidth - container.clientWidth / 4);
}

// Says where the closest highlighted line is while none is in view.
function OffscreenLineHint({
  line,
  above,
  wraps,
  onGo,
}: OffscreenLine & { readonly onGo: (() => void) | undefined }) {
  const className = cn(
    'absolute right-5 h-7 rounded-full shadow-md shadow-black/40',
    above ? 'top-3' : 'bottom-3',
  );
  const Arrow = above ? ArrowUp : ArrowDown;
  const label = (
    <>
      {wraps ? 'First match' : `Line ${line + 1}`} <Arrow size={13} aria-hidden="true" />
    </>
  );
  if (onGo) {
    return (
      <Button
        variant="outline"
        size="sm"
        className={className}
        aria-label={wraps ? 'Go to the first match' : `Go to line ${line + 1}`}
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
