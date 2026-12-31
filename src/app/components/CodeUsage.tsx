// The entries of the "What this code uses" and "How it works" cards.
import { CircleHelp, MessageSquareText, Puzzle, Repeat, Split, Variable } from 'lucide-react';
import { memo, type ReactNode, type Ref } from 'react';
import type { CodeFileZuid } from '../../domain';
import { type SnippetUsage, type Step } from '../../parsley';
import { type ToneLookup } from '../code-presentation';
import { cn } from '../lib/utils';
import { Button } from './ui/button';
import type { CallSite } from './CodeSourceView';

export function PlainEntries({
  icon,
  title,
  entries,
  className,
  entryProps,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly entries: readonly {
    readonly target: string;
    readonly label: string;
    readonly detail?: string;
  }[];
  readonly className: string;
  readonly entryProps: (target: string) => UsageEntryState;
}) {
  if (!entries.length) return null;
  return (
    <UsageSection icon={icon} title={title} count={entries.length}>
      {entries.map((entry) => (
        <UsageEntry key={entry.target} {...entryProps(entry.target)}>
          <code className={className}>{entry.label}</code>
          {entry.detail ? (
            <span className="text-muted-foreground ml-2 text-[11px]">{entry.detail}</span>
          ) : null}
        </UsageEntry>
      ))}
    </UsageSection>
  );
}

export function OpenSnippetButton({
  snippet,
  callSite,
  returnTo,
  onOpen,
  onViewLatest,
  className,
}: {
  readonly snippet: SnippetUsage;
  readonly callSite: CallSite;
  readonly returnTo: CallSite | undefined;
  readonly onOpen: (fileId: CodeFileZuid, callSite: CallSite) => void;
  readonly onViewLatest: (fileId: CodeFileZuid) => void;
  readonly className?: string;
}) {
  const { fileId, latestFileId } = snippet;
  if (latestFileId) {
    return (
      <Button
        variant="outline"
        size="sm"
        className={cn('h-6 px-2 text-[11px]', className)}
        onClick={() => onViewLatest(latestFileId)}
      >
        View latest
      </Button>
    );
  }
  if (!fileId) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      className={cn('h-6 px-2 text-[11px]', className)}
      autoFocus={
        returnTo?.target === callSite.target && returnTo?.openedFrom === callSite.openedFrom
      }
      onClick={() => onOpen(fileId, callSite)}
    >
      Open snippet
    </Button>
  );
}

function StepContent({ step, toneFor }: { readonly step: Step; readonly toneFor: ToneLookup }) {
  const tone = step.collection ? toneFor(step.collection) : undefined;
  const icons: Readonly<Record<Step['kind'], ReactNode>> = {
    loop: <Repeat size={12} className={cn('mt-0.5 shrink-0', tone?.text ?? 'text-orange-300')} />,
    condition: <Split size={12} className="mt-0.5 shrink-0 text-fuchsia-300" />,
    branch: <Split size={12} className="mt-0.5 shrink-0 text-fuchsia-300" />,
    assignment: <Variable size={12} className="mt-0.5 shrink-0 text-orange-200" />,
    include: <Puzzle size={12} className="mt-0.5 shrink-0 text-teal-300" />,
    note: <MessageSquareText size={12} className="text-muted-foreground mt-0.5 shrink-0" />,
    unrecognized: <CircleHelp size={12} className="text-muted-foreground mt-0.5 shrink-0" />,
  };
  return (
    <div className="flex gap-1.5">
      <span aria-hidden="true">{icons[step.kind]}</span>
      <div className="grid min-w-0 gap-0.5">
        <p className={cn(step.kind === 'note' ? 'text-muted-foreground italic' : 'font-semibold')}>
          {step.number ? (
            <span className="text-muted-foreground mr-1.5 font-mono text-[10px] font-normal">
              {step.number}
            </span>
          ) : null}
          <span className={step.kind === 'loop' ? tone?.text : undefined}>{step.title}</span>
        </p>
        {step.details.map((detail, index) => (
          <p key={index} className="text-muted-foreground break-words">
            {detail}
          </p>
        ))}
      </div>
    </div>
  );
}

export interface UsageEntryState {
  /** What the entry is about, which its handlers receive. */
  readonly target: string;
  readonly active: boolean;
  readonly pinned: boolean;
  /** Whether this entry is its card's Tab stop. */
  readonly tabbable: boolean;
  /** The id of the text that says arrow keys move between entries. */
  readonly keysHint: string;
  /** Undefined when the pointer or focus leaves the entry. */
  readonly onHover: (target: string | undefined) => void;
  readonly onFocus: (target: string) => void;
  readonly onSelect: (target: string) => void;
}

export function UsageSection({
  icon,
  title,
  count,
  ref,
  children,
}: {
  readonly ref?: Ref<HTMLElement>;
  readonly icon: ReactNode;
  readonly title: string;
  readonly count: number;
  readonly children: ReactNode;
}) {
  return (
    <section ref={ref} className="grid gap-1" aria-label={title}>
      <h4 className="text-muted-foreground flex items-center gap-1.5 text-[11px] font-semibold tracking-wider uppercase">
        {icon}
        {title}
        <span className="text-muted-foreground/70">{count}</span>
      </h4>
      {children}
    </section>
  );
}

// Hovering an entry previews its lines; activating it pins them. Actions such as "Open snippet"
// sit beside the pressable area rather than inside it.
export function UsageEntry({
  target,
  active,
  pinned,
  tabbable,
  keysHint,
  onHover,
  onFocus,
  onSelect,
  actions,
  children,
}: UsageEntryState & { readonly actions?: ReactNode; readonly children: ReactNode }) {
  return (
    <div
      onMouseEnter={() => onHover(target)}
      onMouseLeave={() => onHover(undefined)}
      className={cn(
        'hover:bg-surface-menu-hover rounded-md',
        active && 'bg-surface-menu-hover',
        pinned && 'ring-primary/50 ring-1 ring-inset',
      )}
    >
      <div
        role="button"
        tabIndex={tabbable ? 0 : -1}
        aria-describedby={keysHint}
        data-entry=""
        aria-pressed={pinned}
        onFocus={() => {
          onHover(target);
          onFocus(target);
        }}
        onBlur={() => onHover(undefined)}
        onClick={() => onSelect(target)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelect(target);
          }
        }}
        className="focus-visible:ring-ring/40 cursor-pointer rounded-md px-2 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset"
      >
        {children}
      </div>
      {actions ? <div className="px-2 pb-1.5">{actions}</div> : null}
    </div>
  );
}

/** One step of "How it works". Memoized, so hovering one renders only the steps it changes. */
export const StepEntry = memo(function StepEntry({
  step,
  toneFor,
  returnTo,
  onOpenSnippet,
  onViewLatest,
  ...entry
}: UsageEntryState & {
  readonly step: Step;
  readonly toneFor: ToneLookup;
  readonly returnTo: CallSite | undefined;
  readonly onOpenSnippet: (fileId: CodeFileZuid, callSite: CallSite) => void;
  readonly onViewLatest: (fileId: CodeFileZuid) => void;
}) {
  return (
    <li
      // A long file has hundreds of steps, so the browser lays out only those in view.
      className="[contain-intrinsic-size:auto_none_auto_2rem] [content-visibility:auto]"
      style={{ paddingLeft: `${step.depth * 14}px` }}
    >
      <UsageEntry
        {...entry}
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
  );
});
