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

/** Splits text around the matched terms: every second part, from index 1, is a match. */
export function splitByTerms(text: string, terms: readonly string[]): readonly string[] {
  if (terms.length === 0) return [text];
  const patterns = terms
    .toSorted((left, right) => right.length - left.length)
    .map((term) => term.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'));
  return text.split(new RegExp(`(${patterns.join('|')})`, 'gi'));
}
