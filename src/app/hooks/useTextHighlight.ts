import { useEffect, type RefObject } from 'react';

const highlightName = 'search-match';

// The text each highlighted range marks.
const markedTexts = new WeakMap<AbstractRange, string>();

// Every caller shares one highlight, since the browser finds highlights by name.
function sharedHighlight(): Highlight | undefined {
  if (typeof Highlight === 'undefined') return undefined;
  const highlight = CSS.highlights.get(highlightName) ?? new Highlight();
  CSS.highlights.set(highlightName, highlight);
  return highlight;
}

/**
 * The parts of the element's text that match, across the elements that format it. Static, since
 * the browser updates every live range each time an element leaves the page.
 */
function matchingRanges(element: Element, pattern: RegExp): readonly StaticRange[] {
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
    const range = new StaticRange({
      startContainer: from.node,
      startOffset: match.index - from.start,
      endContainer: to.node,
      endOffset: end - to.start,
    });
    markedTexts.set(range, match[0].toLowerCase());
    return range;
  });
}

/** The texts tinted in an element, so a preview of it can tint them too. */
export function tintedTexts(element: Element): readonly string[] {
  if (typeof Highlight === 'undefined') return [];
  const texts = [...(CSS.highlights.get(highlightName) ?? [])]
    .filter((found) => element.contains(found.startContainer))
    .map((found) => markedTexts.get(found)!);
  return [...new Set(texts)];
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
    let ranges: readonly StaticRange[] = [];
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
