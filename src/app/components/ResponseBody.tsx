// The body of an endpoint's response, which can be megabytes long.
import { memo, useCallback, useMemo, useState } from 'react';
import { tokenClasses } from '../code-presentation';
import { lineHeight, linesPerBlock, useBlocksInSteps } from '../hooks/useBlocksInSteps';
import { bodyBlocks, bodyTokens, type BodyBlock, type BodyFormat } from '../response-body';

// Beyond this many lines, numbering would cost more than it helps, so the body goes without it.
const numberedLineLimit = 100_000;

// Beyond this many characters, coloring would take too long to render, so the body goes without it.
const highlightLimit = 250_000;

// Without colors, a block is one piece of text, so it can be longer.
const plainLinesPerBlock = 1_000;

/** The body as numbered lines, colored when it is short enough. */
export function ResponseBody({
  text,
  format,
}: {
  readonly text: string;
  readonly format: BodyFormat | undefined;
}) {
  const colored = format !== undefined && text.length <= highlightLimit;
  const blocks = useMemo(
    () =>
      colored
        ? bodyBlocks(bodyTokens(text, format), linesPerBlock)
        : bodyBlocks([{ text, kind: 'text' }], plainLinesPerBlock),
    [colored, format, text],
  );
  const last = blocks.at(-1)!;
  const lineCount = last.start + last.lineCount;
  // Another body keeps the scroll position, so its first step is what shows there.
  const [startLine, setStartLine] = useState(0);
  const startInView = useCallback((element: HTMLElement | null) => {
    setStartLine(Math.floor((element?.parentElement?.scrollTop ?? 0) / lineHeight));
  }, []);
  // Blocks without colors are cheap, so they all render at once.
  const shown = useBlocksInSteps(blocks, {
    lineCount: colored ? lineCount : 0,
    startLine,
    wrapped: false,
  });
  return (
    <div
      ref={startInView}
      className="w-max min-w-full py-2 font-mono text-[12.5px] leading-6"
      data-testid="response-body"
    >
      {blocks.map((block, index) => (
        <ResponseBlock
          key={block.start}
          block={block}
          numbered={lineCount <= numberedLineLimit}
          shown={!colored || (index >= shown.first && index < shown.end)}
        />
      ))}
    </div>
  );
}

// The browser lays out only the blocks in view.
const ResponseBlock = memo(function ResponseBlock({
  block: { tokens, start, lineCount, columns },
  numbered,
  shown,
}: {
  readonly block: BodyBlock;
  readonly numbered: boolean;
  /** A block that is not shown yet only takes up its room. */
  readonly shown: boolean;
}) {
  const width = `calc(${columns}ch + ${numbered ? 4 : 2}rem)`;
  const height = `${lineCount}lh`;
  if (!shown) return <div style={{ height, width }} />;
  return (
    <div
      className="flex w-max [content-visibility:auto]"
      style={{ containIntrinsicSize: `auto ${width} auto ${height}` }}
    >
      {numbered ? (
        <pre
          className="text-muted-foreground/60 w-12 shrink-0 pr-3 text-right select-none"
          aria-hidden="true"
        >
          {Array.from({ length: lineCount }, (_, index) => start + index + 1).join('\n')}
        </pre>
      ) : (
        <span className="w-4 shrink-0" />
      )}
      <pre className="text-code-content pr-4 whitespace-pre">
        {tokens.map((token, index) =>
          token.kind === 'text' ? (
            token.text
          ) : (
            <span key={index} className={tokenClasses[token.kind]}>
              {token.text}
            </span>
          ),
        )}
      </pre>
    </div>
  );
});
