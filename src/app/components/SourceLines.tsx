// Source code with line numbers, for the Code tab and code history.
import type { CodeFileZuid } from '../../domain';
import { nodeTarget, refCollection, type DisplayLine, type DisplayToken } from '../../parsley';
import { tokenClasses, type ToneLookup } from '../code-presentation';
import { cn } from '../lib/utils';
import { TooltipTrigger } from './ui/tooltip';

// Dimming the other lines of a longer source makes hovering an entry stutter.
const maxDimmedLines = 500;

/**
 * Numbered source lines, as wide as the longest one. The numbers stay at the left edge while the
 * lines scroll sideways, unless `saved`, which wraps long lines instead.
 */
export function SourceLines({
  lines,
  saved,
  matches,
  matchClassName,
  ...actions
}: TokenActions & {
  readonly lines: readonly DisplayLine[];
  readonly saved: boolean;
  /** The highlighted lines, by index. */
  readonly matches?: ReadonlySet<number> | undefined;
  readonly matchClassName?: string;
}) {
  const dims = matches !== undefined && matches.size > 0 && lines.length <= maxDimmedLines;
  return (
    <div className={saved ? undefined : 'w-max min-w-full'}>
      {lines.map((line, index) => {
        const matched = matches?.has(index);
        return (
          <div
            key={index}
            data-line={index}
            {...(matched ? { 'data-highlighted': '' } : {})}
            className={cn(
              'flex',
              lines.length <= maxDimmedLines && 'motion-safe:transition-opacity',
              dims && !matched && 'opacity-35',
              matched && matchClassName,
            )}
          >
            <span className="bg-surface-recessed sticky left-0 z-1 w-12 shrink-0 select-none">
              <span
                className={cn(
                  'text-muted-foreground block h-full pr-3 text-right',
                  matched && matchClassName,
                )}
              >
                {index + 1}
              </span>
            </span>
            <span
              data-code-text=""
              className={cn(
                'min-w-0 pr-4',
                saved ? 'break-all whitespace-pre-wrap' : 'whitespace-pre',
              )}
            >
              <IndentGuides count={line.indent} />
              <LineTokens line={line} saved={saved} {...actions} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

function IndentGuides({ count }: { readonly count: number }) {
  return Array.from({ length: count }, (_, guide) => (
    <span
      key={guide}
      className="border-divider-emphasis inline-block w-[2ch] border-l"
      aria-hidden="true"
    >
      {' '}
    </span>
  ));
}

// In `As saved`, leading whitespace stays as saved but draws a guide every two columns.
function SavedIndent({ text }: { readonly text: string }) {
  const units = text.match(/\t| {2}| /g) ?? [];
  return units.map((unit, index) => (
    <span key={index} className={cn(unit !== ' ' && 'border-divider-emphasis border-l')}>
      {unit}
    </span>
  ));
}

interface TokenActions {
  readonly toneFor: ToneLookup;
  /** The actions are unset where tokens only explain themselves, e.g. in code history. */
  readonly onSelect?: (target: string) => void;
  /** The file each include reference resolves to, when it does. */
  readonly snippetFiles?: ReadonlyMap<string, CodeFileZuid | undefined>;
  readonly onOpenInclude?: (fileId: CodeFileZuid, include: string) => void;
}

function LineTokens({
  line,
  saved,
  ...actions
}: TokenActions & {
  readonly line: DisplayLine;
  readonly saved: boolean;
}) {
  return line.tokens.map((token, index) => {
    if (saved && index === 0 && token.kind === 'text') {
      const indent = /^[ \t]+/.exec(token.text)?.[0];
      if (indent) {
        return (
          <span key={index}>
            <SavedIndent text={indent} />
            <TokenSpan token={{ ...token, text: token.text.slice(indent.length) }} {...actions} />
          </span>
        );
      }
    }
    return <TokenSpan key={index} token={token} {...actions} />;
  });
}

function TokenSpan({
  token,
  toneFor,
  onSelect,
  snippetFiles,
  onOpenInclude,
}: TokenActions & { readonly token: DisplayToken }) {
  const collection = refCollection(token.ref);
  const tone = collection ? toneFor(collection) : undefined;
  const className = cn(
    tokenClasses[token.kind],
    tone && token.kind === 'collection' && cn(tone.text, tone.chip),
    tone && (token.kind === 'alias' || token.kind === 'field') && tone.text,
  );
  if (!token.hint) return <span className={className}>{token.text}</span>;
  const { ref } = token;
  const fileId = ref ? snippetFiles?.get(ref) : undefined;
  const include = token.owners[0];
  let act: (() => void) | undefined;
  if (ref && onSelect) act = () => onSelect(ref);
  if (fileId && include && onOpenInclude) act = () => onOpenInclude(fileId, nodeTarget(include));
  return (
    <TooltipTrigger
      text={fileId ? `Open snippet ${token.text}` : token.hint}
      render={<span />}
      className={cn(
        className,
        act ? 'cursor-pointer hover:brightness-125' : 'cursor-help',
        fileId && 'underline underline-offset-4',
      )}
      // A click that ends a text selection is not meant for the token.
      onClick={() => {
        if (window.getSelection()?.isCollapsed ?? true) act?.();
      }}
    >
      {token.text}
    </TooltipTrigger>
  );
}
