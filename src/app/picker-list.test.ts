import { describe, expect, it } from 'vitest';
import { bestMatch, matchesTerms, searchTerms, splitByTerms } from './picker-list';

describe('picker search', () => {
  it('matches every word in any order, across the texts of an option', () => {
    const terms = searchTerms('  LOC sto ');
    expect(matchesTerms(terms, ['Store locations', '6-stores'])).toBe(true);
    expect(matchesTerms(terms, ['Stores', '6-stores'])).toBe(false);
    expect(matchesTerms(searchTerms(' '), ['Anything'])).toBe(true);
  });

  it.each([
    ['product', 'Products'],
    ['loc', 'Store locations'],
  ])('opens %s as %s', (search, label) => {
    const labels = ['Allocations', 'Product reviews', 'Products', 'Store locations'].filter(
      (option) => matchesTerms(searchTerms(search), [option]),
    );
    expect(bestMatch(labels, search, (option) => option)).toBe(label);
  });

  it('marks the longest match and takes special characters literally', () => {
    expect(splitByTerms('Store (local)', searchTerms('loc local) s'))).toEqual([
      '',
      'S',
      'tore (',
      'local)',
      '',
    ]);
  });
});
