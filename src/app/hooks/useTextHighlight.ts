import { useEffect, type RefObject } from 'react';

const highlightName = 'search-match';

// Every caller shares one highlight, since the browser finds highlights by name.
function sharedHighlight(): Highlight | undefined {
  if (typeof Highlight === 'undefined') return undefined;
  const highlight = CSS.highlights.get(highlightName) ?? new Highlight();
  CSS.highlights.set(highlightName, highlight);
  return highlight;
}

/** The parts of the element's text that match, across the elements that format it. */
export function matchingRanges(element: Element, pattern: RegExp): readonly Range[] {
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

/** The texts tinted in an element, so a preview of it can tint them too. */
export function tintedTexts(element: Element): readonly string[] {
  if (typeof Highlight === 'undefined') return [];
  const ranges = [...(CSS.highlights.get(highlightName) ?? [])].filter(
    (range): range is Range => range instanceof Range && element.contains(range.startContainer),
  );
  return [...new Set(ranges.map((range) => range.toString().toLowerCase()))];
}

/**
 * Tints what `pattern` finds in the elements of `container` that match `selector`, and keeps up as
 * they change. The browser paints it, so the marked text keeps its elements and its name.
 */
export function useTextHighlight(
  container: RefObject<HTMLElement | null>,
  selector: string,
  pattern: RegExp | undefined,
) {
  useEffect(() => {
    const element = container.current;
    const highlight = pattern && element ? sharedHighlight() : undefined;
    if (!pattern || !element || !highlight) return;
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
  }, [container, pattern, selector]);
}
