import { describe, expect, it } from 'vitest';
import {
  generateRelationshipGraph,
  type CollectionSnapshot,
  type ContentItem,
  type FilterOperator,
  type ItemZuid,
} from '../domain';
import {
  createExplorerGraph,
  facetValues,
  filterNodeItemIds,
  matchesFilter,
  pageItemIds,
  publicationFieldPath,
  publicationStateOf,
  resolveFieldPath,
  sortItemIds,
} from './index';

function item(
  id: `7-${string}`,
  fields: Record<string, unknown>,
  modified = '2026-01-01',
): ContentItem {
  return { id, fields, metadata: { modified }, raw: { secretTechnicalValue: 'excluded' } };
}

function snapshot(items: readonly ContentItem[]): CollectionSnapshot {
  return {
    id: 'snapshot-query',
    instanceZuid: '8-query',
    modelZuid: '6-query',
    state: 'latest',
    language: 'en-US',
    items,
    itemsById: new Map(items.map((entry) => [entry.id, entry])),
    partial: false,
  };
}

describe('related lists shared between parents', () => {
  const parents = [item('7-parent1', {}), item('7-parent2', {})];
  const sharedList: readonly ItemZuid[] = ['7-child01'];
  // Both child nodes read the same list object, but it names a different item in each snapshot.
  const graph = createExplorerGraph({
    rootNodeId: 'node-root',
    snapshots: new Map([
      ['node-root', snapshot(parents)],
      ['node-news', snapshot([item('7-child01', { topic: 'news' })])],
      ['node-blog', snapshot([item('7-child01', { topic: 'blog' })])],
    ]),
    childrenByNode: new Map([['node-root', ['node-news', 'node-blog']]]),
    relationshipsByChildNode: new Map(
      (['node-news', 'node-blog'] as const).map((nodeId) => [
        nodeId,
        new Map(parents.map((parent) => [parent.id, sharedList])),
      ]),
    ),
  });
  const parentIds = parents.map((parent) => parent.id);

  it('answers a search separately for each child node', () => {
    expect(filterNodeItemIds(graph, 'node-root', parentIds, [], 'blog')).toEqual(parentIds);
  });

  it('applies every filter to its own child node', () => {
    const topicIs = (nodeId: 'node-news' | 'node-blog', value: string) => ({
      id: `filter-${nodeId}`,
      nodePath: [nodeId],
      fieldPath: ['topic'],
      operator: 'equals' as const,
      value,
    });

    expect(
      filterNodeItemIds(graph, 'node-root', parentIds, [
        topicIs('node-news', 'news'),
        topicIs('node-blog', 'blog'),
      ]),
    ).toEqual(parentIds);
    expect(
      filterNodeItemIds(graph, 'node-root', parentIds, [
        topicIs('node-news', 'news'),
        topicIs('node-blog', 'news'),
      ]),
    ).toEqual([]);
  });
});

const items = [
  item('7-one000', {
    title: '<p>Hello WORLD</p>',
    count: 10,
    publishedAt: '2026-02-03',
    enabled: true,
    category: 'news',
    empty: '',
    nested: { code: 'alpha' },
  }),
  item('7-two000', {
    title: 'Another story',
    count: 20,
    publishedAt: '2026-03-04',
    enabled: false,
    category: 'opinion',
    nullable: null,
  }),
  item('7-three0', { title: 'Last', count: null, category: 'news' }),
];

describe('field paths and filter operators', () => {
  it('distinguishes missing, null, scalar, structured, and invalid paths', () => {
    const kinds = (
      [
        [0, ['title']],
        [1, ['nullable']],
        [1, ['missing']],
        [0, ['nested']],
        [0, ['title', 'child']],
      ] as const
    ).map(([index, path]) => resolveFieldPath(items[index]!, path).kind);
    expect(kinds).toEqual(['scalar', 'null', 'missing', 'structured', 'invalid']);
    expect(resolveFieldPath(items[0]!, ['nested', 'code'])).toEqual({
      kind: 'scalar',
      value: 'alpha',
    });
  });

  it.each<[number, string, FilterOperator, unknown, boolean]>([
    [0, 'title', 'contains', 'world', true],
    [0, 'title', 'equals', 'hello world', true],
    [0, 'title', 'starts-with', 'hello', true],
    [0, 'title', 'is-empty', undefined, false],
    [0, 'title', 'is-not-empty', undefined, true],
    [0, 'count', 'greater-than', 5, true],
    [0, 'count', 'equals', '10', false],
    [1, 'count', 'between', [10, 20], true],
    [0, 'publishedAt', 'less-than', '2026-03-01', true],
    [0, 'enabled', 'true', undefined, true],
    [1, 'enabled', 'false', undefined, true],
    [2, 'count', 'not-equal', 10, true],
    [1, 'missing', 'not-equal', 'news', true],
    [0, 'nested', 'not-equal', 'news', false],
    [1, 'missing', 'is-empty', undefined, true],
    [0, 'category', 'one-of', ['news', 'guide'], true],
  ])('item %i: %s %s %j is %s, without coercion', (index, field, operator, value, expected) => {
    expect(matchesFilter(items[index]!, { fieldPath: [field], operator, value })).toBe(expected);
  });

  // Zesty keeps yes/no fields as 1 and 0 and currencies as text.
  it.each<[unknown, FilterOperator, unknown, boolean]>([
    [1, 'true', undefined, true],
    ['0', 'false', undefined, true],
    [1, 'one-of', [true, false], true],
    ['', 'false', undefined, false],
    ['yes', 'one-of', [true, false], false],
    ['9.50', 'less-than', 10, true],
    ['19.00', 'equals', 19, true],
    ['10', 'between', [9.5, 10], true],
    ['', 'less-than', 10, false],
    ['free', 'not-equal', 10, true],
  ])('reads the stored value %j: %s %j is %s', (value, operator, operand, expected) => {
    const stored = item('7-stored', { value });
    expect(matchesFilter(stored, { fieldPath: ['value'], operator, value: operand })).toBe(
      expected,
    );
  });

  it('reads text "is not" as the exact inverse of "is"', () => {
    const story = item('7-story0', { title: '<b>Story</b>' });
    const condition = { fieldPath: ['title'], value: 'story' } as const;
    expect(matchesFilter(story, { ...condition, operator: 'equals' })).toBe(true);
    expect(matchesFilter(story, { ...condition, operator: 'not-equal' })).toBe(false);
  });

  // A date-only operand compares whole days of datetime values.
  it.each<[FilterOperator, unknown, readonly string[]]>([
    ['equals', '2026-01-31', ['7-start0', '7-end000']],
    ['not-equal', '2026-01-31', ['7-before', '7-after0']],
    ['greater-than', '2026-01-31', ['7-after0']],
    ['less-than', '2026-01-31', ['7-before']],
    ['between', ['2026-01-31', '2026-02-01'], ['7-start0', '7-end000', '7-after0']],
    ['greater-than', '2026-01-31 12:00:00', ['7-end000', '7-after0']],
  ])('compares dates by whole days: %s %j', (operator, value, expected) => {
    const dated = [
      item('7-before', { published: '2026-01-30 23:59:59' }),
      item('7-start0', { published: '2026-01-31 00:00:00' }),
      item('7-end000', { published: '2026-01-31 23:59:59' }),
      item('7-after0', { published: '2026-02-01 00:00:00' }),
    ];
    const matching = dated.filter((entry) =>
      matchesFilter(entry, { fieldPath: ['published'], operator, value }),
    );
    expect(matching.map((entry) => entry.id)).toEqual(expected);
  });
});

// A graph of `node-root` with one `node-child`, related by parent item ID → child item IDs.
function parentChildGraph(
  root: CollectionSnapshot,
  child: CollectionSnapshot,
  related: ReadonlyMap<ItemZuid, readonly ItemZuid[]>,
) {
  return createExplorerGraph({
    rootNodeId: 'node-root',
    snapshots: new Map([
      ['node-root', root],
      ['node-child', child],
    ]),
    childrenByNode: new Map([['node-root', ['node-child']]]),
    relationshipsByChildNode: new Map([['node-child', related]]),
  });
}

describe('graph queries', () => {
  it('uses descendant any semantics and retains the complete related-items list', () => {
    const generated = generateRelationshipGraph(200);
    const graph = parentChildGraph(
      generated.parents,
      generated.children,
      new Map(
        generated.parents.items.map((parent, index) => [
          parent.id,
          [generated.children.items[index]!.id, generated.children.items[(index + 1) % 200]!.id],
        ]),
      ),
    );
    const rootId = generated.parents.items[0]!.id;
    const filtered = filterNodeItemIds(
      graph,
      'node-root',
      [rootId],
      [
        {
          id: 'active-child',
          nodePath: ['node-child'],
          fieldPath: ['active'],
          operator: 'true',
        },
      ],
    );

    expect(filtered).toEqual([rootId]);
    expect(graph.relatedItemIds('node-child', rootId)).toHaveLength(2);
  });

  it('searches content fields recursively, strips HTML, and excludes technical values', () => {
    const root = snapshot([items[0]!, items[1]!, items[2]!]);
    const rootIds = root.items.map((entry) => entry.id);
    const graph = parentChildGraph(
      root,
      snapshot([item('7-child0', { body: '<b>Needle</b>' })]),
      new Map([
        [items[0]!.id, ['7-child0']],
        [items[2]!.id, ['7-child0']],
      ]),
    );

    expect(filterNodeItemIds(graph, 'node-root', rootIds, [], 'needle')).toEqual([
      items[0]!.id,
      items[2]!.id,
    ]);
    expect(filterNodeItemIds(graph, 'node-root', rootIds, [], 'excluded')).toEqual([]);
  });

  it('finds every searched word in an item or its related items, and quoted words together', () => {
    const root = snapshot([
      item('7-maya', { title: 'Winter layering' }),
      item('7-both', { title: 'Layering for a mild winter' }),
      item('7-none', { title: 'Summer hats' }),
    ]);
    const graph = parentChildGraph(
      root,
      snapshot([item('7-author', { name: 'Maya' }), item('7-tag', { name: 'Guide' })]),
      new Map([['7-maya', ['7-author', '7-tag']]]),
    );
    const search = (text: string) =>
      filterNodeItemIds(
        graph,
        'node-root',
        root.items.map(({ id }) => id),
        [],
        text,
      );

    expect(search('layering winter')).toEqual(['7-maya', '7-both']);
    expect(search('"winter layering"')).toEqual(['7-maya']);
    expect(search('guide "winter layering" maya')).toEqual(['7-maya']);
    expect(search('guide summer')).toEqual([]);
    // Quotes are written in several ways, and a phrase may lack its end.
    expect(search('“winter layering”')).toEqual(['7-maya']);
    expect(search('"winter layering')).toEqual(['7-maya']);
    expect(search('19"')).toEqual([]);
    expect(search('""')).toEqual(search(''));
    // A whole ZUID finds its item; a part of one would find them all.
    expect(search('7-none')).toEqual(['7-none']);
    expect(search('7-')).toEqual([]);
  });

  it.each(['', ' ', '<p><br></p>', '<p>&nbsp;</p>'])('reads %j as no value', (blank) => {
    const entry = item('7-blank', { value: blank });
    const passes = (operator: FilterOperator, value?: unknown) =>
      matchesFilter(entry, { fieldPath: ['value'], operator, value });
    expect(passes('is-empty')).toBe(true);
    expect(passes('less-than', '2026-01-02')).toBe(false);
    expect(passes('not-equal', 'x')).toBe(true);
  });

  it('keeps content without words as a value', () => {
    const entry = item('7-embed', { value: '<p><iframe src="https://video.test"></iframe></p>' });
    const filter = { fieldPath: ['value'], operator: 'is-not-empty' } as const;
    expect(matchesFilter(entry, filter)).toBe(true);
  });

  it('matches rich text by the characters its entities show', () => {
    const root = snapshot([
      item('7-fish', { body: '<p>Fish &amp; chips</p>' }),
      item('7-cafe', { body: '<p>caf&eacute;&nbsp;bar &#8211; open &#150; late</p>' }),
    ]);
    const graph = parentChildGraph(root, snapshot([]), new Map());
    const rootIds = root.items.map((entry) => entry.id);

    expect(filterNodeItemIds(graph, 'node-root', rootIds, [], 'fish & chips')).toEqual(['7-fish']);
    expect(filterNodeItemIds(graph, 'node-root', rootIds, [], 'café bar – open – late')).toEqual([
      '7-cafe',
    ]);
    expect(
      filterNodeItemIds(graph, 'node-root', rootIds, [
        {
          id: 'body',
          nodePath: [],
          fieldPath: ['body'],
          operator: 'equals',
          value: 'Fish & chips',
        },
      ]),
    ).toEqual(['7-fish']);
  });

  it('keeps table filtering local to that node', () => {
    const graph = createExplorerGraph({
      rootNodeId: 'node-root',
      snapshots: new Map([['node-root', snapshot(items)]]),
      childrenByNode: new Map(),
      relationshipsByChildNode: new Map(),
    });
    const filtered = filterNodeItemIds(
      graph,
      'node-root',
      items.map((entry) => entry.id),
      [{ id: 'news', nodePath: [], fieldPath: ['category'], operator: 'equals', value: 'news' }],
    );
    expect(filtered).toEqual(['7-one000', '7-three0']);
    expect(graph.snapshot('node-root').items).toHaveLength(3);
  });
});

describe('publication state filters', () => {
  // Articles › Sections › Blocks, with the version each item has live now, if any.
  const versioned = (id: `7-${string}`, version: number) => ({
    ...item(id, {}),
    metadata: { version },
  });
  const published = new Map<ItemZuid, number>([
    ['7-article-live', 2],
    ['7-article-parent', 4],
    ['7-section-live', 1],
    ['7-block-changed', 1],
  ]);
  const base = createExplorerGraph({
    rootNodeId: 'node-articles',
    snapshots: new Map([
      [
        'node-articles',
        snapshot([
          versioned('7-article-live', 2),
          versioned('7-article-draft', 1),
          versioned('7-article-parent', 4),
        ]),
      ],
      ['node-sections', snapshot([versioned('7-section-live', 1)])],
      ['node-blocks', snapshot([versioned('7-block-changed', 3)])],
    ]),
    childrenByNode: new Map([
      ['node-articles', ['node-sections']],
      ['node-sections', ['node-blocks']],
    ]),
    relationshipsByChildNode: new Map<`node-${string}`, ReadonlyMap<ItemZuid, readonly ItemZuid[]>>(
      [
        ['node-sections', new Map([['7-article-parent', ['7-section-live']]])],
        ['node-blocks', new Map([['7-section-live', ['7-block-changed']]])],
      ],
    ),
  });
  const graph = {
    ...base,
    publicationState: (entry: ContentItem) =>
      publicationStateOf(entry.metadata.version as number, published.get(entry.id)),
  };
  const articles = ['7-article-live', '7-article-draft', '7-article-parent'] as const;
  const statusFilter = (operator: FilterOperator, value: readonly string[]) => ({
    id: 'status',
    nodePath: [],
    fieldPath: publicationFieldPath,
    operator,
    value,
  });

  it('names an item unpublished, changed, or published from its two versions', () => {
    expect(
      [
        [3, undefined],
        [3, 2],
        [3, 3],
        [undefined, 3],
      ].map(([latest, live]) => publicationStateOf(latest, live)),
    ).toEqual(['not-published', 'unpublished-changes', 'published', undefined]);
  });

  it.each([
    [
      'tests only the item itself with "is"',
      graph,
      'one-of',
      ['not-published', 'unpublished-changes'],
      ['7-article-draft'],
    ],
    [
      'also keeps an item whose related item at any level below matches',
      graph,
      'one-of-or-below',
      ['unpublished-changes'],
      ['7-article-parent'],
    ],
    [
      'matches nothing until the publication state has loaded',
      base,
      'one-of-or-below',
      ['not-published', 'unpublished-changes', 'published'],
      [],
    ],
  ] as const)('%s', (_, source, operator, states, expected) => {
    expect(
      filterNodeItemIds(source, 'node-articles', articles, [statusFilter(operator, states)]),
    ).toEqual(expected);
  });
});

describe('sorting, facets, and pages', () => {
  it('sorts stably with nulls last in either direction', () => {
    const source = snapshot([
      item('7-a00000', { score: 2 }),
      item('7-b00000', { score: null }),
      item('7-c00000', { score: 1 }),
      item('7-d00000', { score: 2 }),
    ]);
    const ids = source.items.map((entry) => entry.id);
    expect(sortItemIds(source, ids, { fieldPath: ['score'], direction: 'asc' })).toEqual([
      '7-c00000',
      '7-a00000',
      '7-d00000',
      '7-b00000',
    ]);
    expect(sortItemIds(source, ids, { fieldPath: ['score'], direction: 'desc' }).at(-1)).toBe(
      '7-b00000',
    );
  });

  it('sorts a reserved-name numeric field and keeps every empty representation last', () => {
    const source = snapshot([
      item('7-a00000', { id: null }),
      item('7-b00000', { id: 123_456 }),
      item('7-c00000', { id: '' }),
      item('7-d00000', { id: 999 }),
      item('7-e00000', { id: 123.123 }),
      item('7-f00000', {}),
    ]);
    const ids = source.items.map((entry) => entry.id);

    expect(sortItemIds(source, ids, { fieldPath: ['fields', 'id'], direction: 'asc' })).toEqual([
      '7-e00000',
      '7-d00000',
      '7-b00000',
      '7-a00000',
      '7-c00000',
      '7-f00000',
    ]);
    expect(sortItemIds(source, ids, { fieldPath: ['fields', 'id'], direction: 'desc' })).toEqual([
      '7-b00000',
      '7-d00000',
      '7-e00000',
      '7-a00000',
      '7-c00000',
      '7-f00000',
    ]);
  });

  it.each([
    ['alike', ['2026-02-01 10:00:00', '2025-12-31 23:59:59', '2026-02-01 09:30:00']],
    ['with and without a time', ['2026-02-01', '2025-12-31 23:59:59', '2026-01-15']],
  ])('sorts timestamps written %s by time', (_, dates) => {
    const source = snapshot([
      ...dates.map((date, index) => item(`7-${index}00000`, { date })),
      item('7-e00000', { date: null }),
    ]);
    const ids = source.items.map((entry) => entry.id);
    const sorted = sortItemIds(source, ids, { fieldPath: ['date'], direction: 'desc' });
    expect(sorted.map((id) => source.itemsById.get(id)?.fields['date'])).toEqual([
      ...dates.toSorted().toReversed(),
      null,
    ]);
  });

  it('sorts equally long timestamps in different formats as it sorts any text', () => {
    const dates = ['2026-02-01T10:00:00.11', '2026-02-01T10:00:00.1Z'];
    const order = (values: readonly string[]) => {
      const source = snapshot(values.map((date, index) => item(`7-${index}00000`, { date })));
      const ids = source.items.map((entry) => entry.id);
      return sortItemIds(source, ids, { fieldPath: ['date'], direction: 'asc' })
        .map((id) => source.itemsById.get(id)?.fields['date'])
        .filter((date) => dates.includes(String(date)));
    };
    expect(order(dates)).toEqual(order([...dates, 'some text']));
  });

  it('computes scalar facets on demand and selects page IDs', () => {
    expect(facetValues(snapshot(items), ['category'])).toEqual(['news', 'opinion']);
    expect(
      pageItemIds(
        items.map((entry) => entry.id),
        1,
        2,
      ),
    ).toEqual(['7-three0']);
  });
});
