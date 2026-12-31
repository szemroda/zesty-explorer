import { useEffect, type RefObject } from 'react';
import { searchPhrases } from '../../explorer-core';

const highlightName = 'search-match';

// One highlight holds the matches of every table, since the browser finds highlights by name.
function sharedHighlight(): Highlight | undefined {
  if (typeof Highlight === 'undefined') return undefined;
  const highlight = CSS.highlights.get(highlightName) ?? new Highlight();
  CSS.highlights.set(highlightName, highlight);
  return highlight;
}

/** The parts of the element's text that match, across the elements that format it. */
function matchingRanges(element: Element, pattern: RegExp): readonly Range[] {
  const texts: { readonly node: Text; readonly start: number }[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let whole = '';
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    texts.push({ node, start: whole.length });
    whole += node.data;
  }
  return [...whole.matchAll(pattern)].map((match) => {
    const end = match.index + match[0].length;
    const from = texts.findLast(({ start }) => start <= match.index)!;
    const to = texts.findLast(({ start }) => start < end)!;
    const range = document.createRange();
    range.setStart(from.node, match.index - from.start);
    range.setEnd(to.node, end - to.start);
    return range;
  });
}

function phrasePattern(phrases: readonly string[]): RegExp {
  const patterns = phrases
    .toSorted((left, right) => right.length - left.length)
    .map((phrase) => phrase.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&').replace(/\s+/g, '\\s+'));
  return new RegExp(patterns.join('|'), 'gi');
}

/**
 * Tints the searched words in the texts of `container` that match `selector`, and keeps up as its
 * rows change. The browser paints them, so the marked text keeps its elements and its name.
 */
export function useSearchHighlight(
  container: RefObject<HTMLElement | null>,
  selector: string,
  freeText: string,
) {
  useEffect(() => {
    const phrases = searchPhrases(freeText);
    const element = container.current;
    const highlight = phrases.length > 0 && element ? sharedHighlight() : undefined;
    if (!element || !highlight) return;
    const pattern = phrasePattern(phrases);
    let ranges: readonly Range[] = [];
    let frame = 0;
    const clear = () => ranges.forEach((range) => highlight.delete(range));
    const mark = () => {
      clear();
      ranges = [...element.querySelectorAll(selector)].flatMap((text) =>
        matchingRanges(text, pattern),
      );
      ranges.forEach((range) => highlight.add(range));
    };
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(mark);
    });
    mark();
    observer.observe(element, { childList: true, characterData: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      clear();
    };
  }, [container, freeText, selector]);
}
