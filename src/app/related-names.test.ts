import { describe, expect, it } from 'vitest';
import { generateRelationshipGraph } from '../domain';
import { relatedNameList, suggestedNames } from './related-names';

const { parents } = generateRelationshipGraph(1);
const [template] = parents.items;

function people(names: readonly string[], partial = false) {
  const items = names.map((name, index) => ({
    ...template!,
    id: `7-person-${index}` as (typeof parents.items)[number]['id'],
    fields: { title: name },
  }));
  return relatedNameList({ ...parents, partial, items });
}

describe('names a relationship filter suggests', () => {
  it('lists a shared name once and puts names that start with the text first', () => {
    const list = people(['Tomasz', 'Maya', 'Omar', 'Maya']);
    expect(list.names).toEqual([
      { name: 'Maya', itemCount: 2 },
      { name: 'Omar', itemCount: 1 },
      { name: 'Tomasz', itemCount: 1 },
    ]);
    expect(suggestedNames(list, 'ma', 8).map(({ name }) => name)).toEqual([
      'Maya',
      'Omar',
      'Tomasz',
    ]);
    expect(suggestedNames(list, 'ma', 1)).toHaveLength(1);
  });

  it('recognizes names, ZUIDs, and lists of them, and any text while names are missing', () => {
    const list = people(['Maya', 'Lindqvist, Omar']);
    for (const text of ['maya', '7-person-1', 'Lindqvist, Omar', 'Maya, 7-person-1']) {
      expect(list.recognizes(text)).toBe(true);
    }
    expect(list.recognizes('may')).toBe(false);
    expect(people(['Maya'], true).recognizes('may')).toBe(true);
  });
});
