import type { MouseEvent, RefObject } from 'react';

/**
 * Handles a press on a picker's list: focus goes to the search field, not the pressed option, so
 * the arrow keys, Enter and typing work right after a click.
 */
export function keepSearchFocused(input: RefObject<HTMLInputElement | null>) {
  return (event: MouseEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    input.current?.focus({ preventScroll: true });
  };
}

/** The words of a picker search. An option matches when it contains all of them, in any order. */
export function searchTerms(search: string): readonly string[] {
  return search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
}

export function matchesTerms(terms: readonly string[], texts: readonly string[]): boolean {
  const searched = texts.join(' ').toLocaleLowerCase();
  return terms.every((term) => searched.includes(term));
}

/** Finds any of the terms, ignoring case and how much space is between their words. */
export function termsPattern(terms: readonly string[]): RegExp {
  const patterns = terms
    .toSorted((left, right) => right.length - left.length)
    .map((term) => term.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&').replace(/\s+/g, '\\s+'));
  return new RegExp(patterns.join('|'), 'gi');
}

/** Splits text around the matched terms: every second part, from index 1, is a match. */
export function splitByTerms(text: string, terms: readonly string[]): readonly string[] {
  if (terms.length === 0) return [text];
  return text.split(new RegExp(`(${termsPattern(terms).source})`, 'gi'));
}

/**
 * The option Enter should open for a search: a label that starts with it, then one with a word
 * that starts with it, then any match; among equals the shortest, which it completes the most.
 */
export function bestMatch<Option>(
  options: readonly Option[],
  search: string,
  labelOf: (option: Option) => string,
): Option | undefined {
  const typed = search.trim().toLocaleLowerCase();
  const rank = (option: Option) => {
    const label = labelOf(option).toLocaleLowerCase();
    if (label.startsWith(typed)) return 0;
    return label.split(/[\s_-]+/).some((word) => word.startsWith(typed)) ? 1 : 2;
  };
  return options.toSorted(
    (left, right) => rank(left) - rank(right) || labelOf(left).length - labelOf(right).length,
  )[0];
}
