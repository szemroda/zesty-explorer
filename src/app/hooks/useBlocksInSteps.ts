import { useSteps } from './useSteps';

/** Source and colored responses are laid out in blocks of this many lines. */
export const linesPerBlock = 50;

/** Of a line that doesn't wrap, in pixels. */
export const lineHeight = 24;

/** The blocks of lines to render now, from `first` up to but without `end`. */
export interface ShownBlocks {
  readonly first: number;
  readonly end: number;
}

/**
 * Renders the lines of `source` in steps, from the block with `startLine` outwards. The first step
 * is more than the source shows at once. For `wrapped` lines it has every line above too: their
 * heights are unknown until then, so adding them later would move what is in view.
 */
export function useBlocksInSteps(
  source: unknown,
  {
    lineCount,
    startLine,
    wrapped,
  }: { readonly lineCount: number; readonly startLine: number; readonly wrapped: boolean },
): ShownBlocks {
  const blockCount = Math.ceil(lineCount / linesPerBlock);
  const from = Math.max(0, Math.min(Math.floor(startLine / linesPerBlock), blockCount - 1));
  const { count } = useSteps(source, {
    total: Math.max(wrapped ? 0 : from + 1, blockCount - from),
    first: 2,
    step: 7,
  });
  return { first: wrapped ? 0 : from - count + 1, end: from + count };
}
