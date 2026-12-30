import { describe, expect, it } from 'vitest';
import { fixtureItem, type ContentItem } from '../domain';
import {
  collapseUnchanged,
  compareContentItems,
  diffRawJson,
  diffText,
  diffTextSideBySide,
  resolveVersionPair,
  type ChangedValue,
  type NumberedLine,
  type TextFragment,
} from './item-version-comparison';

const lineText = (line: NumberedLine | undefined) => line?.fragments.map((f) => f.text).join('');
const highlighted = (fragments: readonly TextFragment[]) =>
  fragments.filter((fragment) => fragment.highlighted).map((fragment) => fragment.text);
// Each change as `kind path: before → after`, with `∅` for the side a change lacks.
const changeList = (values: readonly ChangedValue[]) =>
  values.flatMap(({ name, changes }) =>
    changes.map((change) => {
      const before = 'before' in change ? JSON.stringify(change.before) : '∅';
      const after = 'after' in change ? JSON.stringify(change.after) : '∅';
      return `${change.kind} ${[name, ...change.path].join('.')}: ${before} → ${after}`;
    }),
  );
const fieldChanges = (before: ContentItem['fields'], after: ContentItem['fields']) =>
  changeList(compareContentItems(fixtureItem('7-a', before), fixtureItem('7-a', after)).fields);

describe('compareContentItems', () => {
  it('lists only differing content fields and technical metadata as separate groups', () => {
    const { fields, metadata } = compareContentItems(
      fixtureItem('7-a', { title: 'Same', author: 'john' }, { version: 2, workflow: 'draft' }),
      fixtureItem('7-a', { title: 'Same', author: 'sdf' }, { version: 3, workflow: 'ready' }),
    );

    expect(changeList(fields)).toEqual(['changed author: "john" → "sdf"']);
    // The version itself always differs, so it is no news.
    expect(changeList(metadata)).toEqual(['changed workflow: "draft" → "ready"']);
  });

  it('locates nested changes and compares array entries by position', () => {
    expect(
      fieldChanges(
        { seo: { title: 'Old', tags: ['a', 'b'] } },
        { seo: { title: 'New', tags: ['b', 'a', 'c'] } },
      ),
    ).toEqual([
      'changed seo.title: "Old" → "New"',
      'changed seo.tags.0: "a" → "b"',
      'changed seo.tags.1: "b" → "a"',
      'added seo.tags.2: ∅ → "c"',
    ]);
  });

  it('keeps missing fields, null, empty text, and different JSON types distinct', () => {
    expect(
      fieldChanges(
        { removed: 'x', nullable: null, empty: '', count: 2 },
        { nullable: '', empty: null, count: '2', added: null },
      ),
    ).toEqual([
      'removed removed: "x" → ∅',
      'changed nullable: null → ""',
      'changed empty: "" → null',
      'changed count: 2 → "2"',
      'added added: ∅ → null',
    ]);
  });
});

describe('diffText', () => {
  it('keeps unchanged lines as context and highlights the changed words of a changed line', () => {
    const lines = diffText(
      '<p>One</p>\n<p>Two</p>\n<p>Three</p>',
      '<p>One</p>\n<p>2</p>\n<p>Three</p>',
    );

    expect(lines.map((line) => [line.kind, highlighted(line.fragments)])).toEqual([
      ['unchanged', []],
      ['removed', ['Two']],
      ['added', ['2']],
      ['unchanged', []],
    ]);
  });

  it('compares HTML saved as one line block by block', () => {
    const html = (word: string) =>
      `<h2>Trails</h2><p>Bring ${word} water.</p><ul><li>Map</li></ul>`;
    const kinds = (before: string, after: string) =>
      diffText(before, after).map((line) => line.kind);

    expect(kinds(html('some'), html('more'))).toEqual([
      'unchanged',
      'removed',
      'added',
      'unchanged',
      'unchanged',
    ]);
    // Only the source's own line break differs.
    expect(kinds('<p>A</p><p>B</p>', '<p>A</p>\n<p>B</p>')).toEqual(['removed', 'added', 'added']);
  });

  it.each([
    ['lines that share no words', 'john smith', 'sdf', 2],
    [
      'too scattered a rewrite',
      Array.from({ length: 1_500 }, (_, index) => `line ${index} old`).join('\n'),
      Array.from({ length: 1_500 }, (_, index) => `line ${index} new`).join('\n'),
      3_000,
    ],
  ])('shows %s as replaced lines without word highlights', (_, before, after, length) => {
    const lines = diffText(before, after);

    expect(lines).toHaveLength(length);
    expect(lines.flatMap((line) => highlighted(line.fragments))).toEqual([]);
  });
});

describe('side-by-side diffs', () => {
  it('aligns unchanged text lines and pairs a changed line with its changed words', () => {
    const rows = diffTextSideBySide('a\nlimit 10\nz', 'a\nlimit 20\nnew\nz');

    expect(rows.map((row) => [row.before?.number, row.after?.number, row.changed])).toEqual([
      [1, 1, false],
      [2, 2, true],
      [undefined, 3, true],
      [3, 4, false],
    ]);
    expect([
      highlighted(rows[1]!.before!.fragments),
      highlighted(rows[1]!.after!.fragments),
    ]).toEqual([['10'], ['20']]);
  });

  it('diffs raw JSON regardless of property order and formatting', () => {
    const rows = diffRawJson({ b: 1, a: { d: 2, c: 3 } }, { a: { c: 3, d: 2 }, b: 1 });

    expect(rows.filter((row) => row.changed)).toEqual([]);
    expect(rows).toHaveLength(7);
  });

  it('aligns a JSON sibling addition without marking the neighbour whose trailing comma moved', () => {
    const rows = diffRawJson({ a: 1 }, { a: 1, b: 2 });

    expect(rows.map((row) => [lineText(row.before), lineText(row.after), row.changed])).toEqual([
      ['{', '{', false],
      ['  "a": 1', '  "a": 1,', false],
      [undefined, '  "b": 2', true],
      ['}', '}', false],
    ]);
  });

  it('compares JSON array entries by position, like Fields', () => {
    const changed = diffRawJson({ list: [1, 2, 3] }, { list: [3, 1, 2] }).filter(
      (row) => row.changed,
    );

    expect(changed.map((row) => [lineText(row.before), lineText(row.after)])).toEqual([
      ['    1,', '    3,'],
      ['    2,', '    1,'],
      ['    3', '    2'],
    ]);
  });
});

it('collapses long unchanged runs away from changes and keeps short ones and nearby context', () => {
  const sections = (rows: boolean[]) =>
    collapseUnchanged(rows, (changed) => changed, 1).map(({ hidden, rows }) => [
      hidden,
      rows.length,
    ]);

  expect(sections([true, false, false, false, false, false, false, false, true])).toEqual([
    [false, 2],
    [true, 5],
    [false, 2],
  ]);
  expect(sections([true, false, false, false, false, true])).toEqual([[false, 6]]);
});

describe('resolveVersionPair', () => {
  const options = [4, 3, 2, 1].map((number) => ({
    number,
    authorState: 'unavailable' as const,
    latestSaved: false,
    currentlyPublished: false,
  }));

  it.each([
    ['the previewed version with the save before it', 3, undefined, [2, 3]],
    ['the two oldest when the oldest is previewed', 1, undefined, [1, 2]],
    ['a chosen pair while both versions exist', 3, { before: 1, after: 4 }, [1, 4]],
    ['the default for a chosen pair out of order', 3, { before: 4, after: 1 }, [2, 3]],
  ])('compares %s', (_, previewed, chosen, expected) => {
    const pair = resolveVersionPair(options, previewed, chosen);
    expect([pair?.before.number, pair?.after.number]).toEqual(expected);
  });

  it('has nothing to compare with fewer than two versions', () => {
    expect(resolveVersionPair(options.slice(3), 1, undefined)).toBeUndefined();
  });
});
