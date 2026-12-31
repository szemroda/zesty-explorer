// Source code with line numbers, for the Code tab and code history.
import { memo, useMemo } from 'react';
import type { CodeFileZuid } from '../../domain';
import { nodeTarget, refCollection, type DisplayLine, type DisplayToken } from '../../parsley';
import { tokenClasses, type ToneLookup } from '../code-presentation';
import { cn } from '../lib/utils';

// Dimming the other lines of a longer source makes hovering an entry stutter.
const maxDimmedLines = 500;

// The browser lays out only the blocks of lines in view.
const linesPerBlock = 50;

/** The columns a line takes, for the width of a block that is not laid out yet. */
function columnsOf(line: DisplayLine): number {
  return line.tokens.reduce((columns, token) => columns + token.text.length, line.indent * 2);
}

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
  const dimmable = lines.length <= maxDimmedLines;
  const blocks = useMemo(
    () =>
      Array.from({ length: Math.ceil(lines.length / linesPerBlock) }, (_, block) => {
        const start = block * linesPerBlock;
        const blockLines = lines.slice(start, start + linesPerBlock);
        return { start, blockLines, columns: Math.max(...blockLines.map(columnsOf)) };
      }),
    [lines],
  );
  return (
    <div
      className={cn(
        !saved && 'w-max min-w-full',
        dimmable && 'motion-safe:[&_[data-line]]:transition-opacity',
        dimmable && matches?.size && '[&_[data-line]:not([data-highlighted])]:opacity-35',
      )}
    >
      {blocks.map(({ start, blockLines, columns }) => (
        <div
          key={start}
          // Wrapped lines have no height to foresee, so they are all laid out.
          {...(saved
            ? {}
            : {
                className: '[content-visibility:auto]',
                style: {
                  containIntrinsicSize: `auto calc(${columns}ch + 4rem) auto ${blockLines.length}lh`,
                },
              })}
        >
          {blockLines.map((line, at) => {
            const index = start + at;
            return (
              <SourceLine
                key={index}
                line={line}
                index={index}
                saved={saved}
                {...(matches?.has(index) ? { highlight: matchClassName ?? '' } : {})}
                {...actions}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

interface SourceLineProps extends TokenActions {
  readonly line: DisplayLine;
  readonly index: number;
  readonly saved: boolean;
  /** Set on a highlighted line: the classes that tint it. */
  readonly highlight?: string;
}

// A line renders again only when it looks or acts differently, since highlighting and each schema
// that explains more of a file change few of its thousands of lines.
const SourceLine = memo(function SourceLine({
  line,
  index,
  saved,
  highlight,
  ...actions
}: SourceLineProps) {
  return (
    <div
      data-line={index}
      {...(highlight === undefined ? {} : { 'data-highlighted': '' })}
      className={cn('flex', highlight)}
    >
      <span className="bg-surface-recessed sticky left-0 z-1 w-12 shrink-0 select-none">
        <span className={cn('text-muted-foreground block h-full pr-3 text-right', highlight)}>
          {index + 1}
        </span>
      </span>
      <span
        className={cn('min-w-0 pr-4', saved ? 'break-all whitespace-pre-wrap' : 'whitespace-pre')}
      >
        <IndentGuides count={line.indent} />
        <LineTokens line={line} saved={saved} {...actions} />
      </span>
    </div>
  );
}, sameSourceLine);

function sameSourceLine(left: SourceLineProps, right: SourceLineProps): boolean {
  return (
    left.index === right.index &&
    left.saved === right.saved &&
    left.highlight === right.highlight &&
    left.toneFor === right.toneFor &&
    left.onSelect === right.onSelect &&
    left.onOpenInclude === right.onOpenInclude &&
    left.line.indent === right.line.indent &&
    left.line.tokens.length === right.line.tokens.length &&
    left.line.tokens.every((token, at) => {
      const other = right.line.tokens[at]!;
      return (
        token.text === other.text &&
        token.kind === other.kind &&
        token.ref === other.ref &&
        token.hint === other.hint &&
        token.owners[0] === other.owners[0] &&
        fileOf(token, left.snippetFiles) === fileOf(other, right.snippetFiles)
      );
    })
  );
}

/** The file an include reference opens, when it resolves to one. */
function fileOf(token: DisplayToken, snippetFiles: TokenActions['snippetFiles']) {
  return token.ref ? snippetFiles?.get(token.ref) : undefined;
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
  const fileId = fileOf(token, snippetFiles);
  const include = token.owners[0];
  let act: (() => void) | undefined;
  if (ref && onSelect) act = () => onSelect(ref);
  if (fileId && include && onOpenInclude) act = () => onOpenInclude(fileId, nodeTarget(include));
  return (
    <span
      data-tooltip={fileId ? `Open snippet ${token.text}` : token.hint}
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
    </span>
  );
}
