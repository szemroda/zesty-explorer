import { describe, expect, it } from 'vitest';
import {
  fixtureField,
  fixtureItem as item,
  type CollectionField,
  type CollectionNodeId,
  type CollectionSchema,
  type ExplorerError,
  type ModelZuid,
  type ViewFilter,
} from '../domain';
import { matchesFilter } from '../explorer-core';
import { collectionNode } from '../test/fixtures';
import { collectionsRead } from './collections-read';
import {
  conditionsFor,
  describeFilter,
  draftFromFilter,
  emptyDraft,
  filterFields,
  filterFromDraft,
  optionCounts,
  parseScalar,
  withPublicationField,
  type FilterDraft,
  type FilterField,
} from './filter-fields';

// A field offering `options` as [value, label] pairs.
const field = (name: string, kind: CollectionField['kind'], ...options: [string, string][]) =>
  fixtureField(
    name,
    kind,
    options.length ? { options: options.map(([value, label]) => ({ value, label })) } : {},
  );

const blocks = { ...collectionNode('node-blocks', '6-blocks'), name: 'Blocks' };
const sections = { ...collectionNode('node-sections', '6-sections', [blocks]), name: 'Sections' };
const root = { ...collectionNode('node-root', '6-articles', [sections]), name: 'Articles' };
const schemas = new Map<CollectionNodeId, CollectionSchema>([
  [
    root.id,
    {
      modelZuid: '6-articles',
      label: 'Articles',
      fields: [
        field('active', 'boolean'),
        field('score', 'number'),
        field('state', 'text', ['draft', 'Draft'], ['review', 'In review']),
        field('featured', 'boolean', ['0', 'No'], ['1', 'Yes']),
        fixtureField('price', 'text', { datatype: 'currency' }),
      ],
    },
  ],
  [
    blocks.id,
    {
      modelZuid: '6-blocks',
      label: 'Blocks',
      fields: [field('type', 'text', ['hero', 'hero'], ['cta', 'cta'])],
    },
  ],
]);
const fields = filterFields(root, schemas);
const named = (name: string) =>
  fields.groups.flatMap((group) => group.items).find((entry) => entry.field.name === name)!;
const active = named('active');
const score = named('score');
const state = named('state');
const featured = named('featured');
const price = named('price');
const type = named('type');

const save = (target: FilterField, draft: Partial<FilterDraft>) =>
  filterFromDraft({ ...emptyDraft(target), ...draft }, target, 'f');
const filter = (fieldPath: string[], operator: ViewFilter['operator'], value?: unknown) =>
  ({ id: 'x', nodePath: [], fieldPath, operator, value }) as ViewFilter;

describe('filter fields', () => {
  it('groups own fields first and names descendants by their node path', () => {
    expect(
      fields.groups.map(({ label, items }) => [label, items.map((f) => f.field.label)]),
    ).toEqual([
      ['Articles', ['Active', 'Score', 'State', 'Featured', 'Price']],
      ['Sections › Blocks', ['Type']],
    ]);
  });

  it('writes, reads back, and describes a descendant option filter', () => {
    const result = save(type, { options: ['hero', 'cta'] });
    const written = {
      id: 'f',
      nodePath: ['node-sections', 'node-blocks'],
      fieldPath: ['type'],
      operator: 'one-of',
      value: ['hero', 'cta'],
    };
    expect(result).toEqual({ ok: true, filter: written });
    if (!result.ok) return;
    expect(describeFilter(result.filter, fields)).toEqual({
      field: type,
      scope: 'Sections › Blocks',
      text: 'Type is hero, cta',
      state: 'editable',
    });
    expect(draftFromFilter(result.filter).options).toEqual(['hero', 'cta']);
  });

  it.each([
    [filter(['active'], 'false'), 'Active is No', 'editable'],
    [filter(['score'], 'between', [10, 20]), 'Score between 10 and 20', 'editable'],
    [filter(['gone'], 'is-empty'), 'gone is empty', 'stale'],
    // Only a whole field path names a field.
    [filter(['state', 'caption'], 'contains', 'a'), 'state.caption contains “a”', 'stale'],
    // A condition the field does not offer.
    [filter(['score'], 'contains', 'a'), 'Score contains “a”', 'stale'],
    [filter(['price'], 'between', [9.5, 10]), 'Price between 9.5 and 10', 'editable'],
    // Links from before currencies compared as numbers.
    [filter(['price'], 'contains', '.50'), 'Price contains “.50”', 'editable'],
  ])('describes %j as "%s", as %s', (target, text, state) => {
    expect(describeFilter(target, fields)).toMatchObject({ text, state });
  });

  it('describes a filter on a collection that is loading or failed to load', () => {
    const target = { ...filter(['type'], 'contains', 'a'), nodePath: ['node-sections'] } as const;
    const own = new Map([...schemas].slice(0, 1));
    const error = { kind: 'network', message: 'Offline' } as const;
    const described = (errors?: Map<CollectionNodeId, ExplorerError>) =>
      describeFilter(target, filterFields(root, own, errors));

    expect(described()).toMatchObject({ scope: 'Sections', state: 'loading' });
    expect(described(new Map([[sections.id, error]]))).toMatchObject({ state: 'failed' });
  });

  it('counts and matches option values the way the filter engine reads stored ones', () => {
    const items = [
      item('7-a', { state: 'review', active: true, featured: 1 }),
      item('7-b', { state: 'review', active: false, featured: 0 }),
      item('7-c', { state: 'archived', active: 'yes', featured: 1 }),
      item('7-d', { active: 1 }, { state: 'review' }),
      item('7-e', { active: '0' }),
    ];
    const counts = (target: FilterField) =>
      Object.fromEntries(
        optionCounts(
          target.field,
          items.map((entry) => [entry]),
        ),
      );
    const ones = save(featured, { options: ['1'] });

    expect(counts(state)).toEqual({ draft: 0, review: 3 });
    // A row with several matching related items counts once.
    expect(Object.fromEntries(optionCounts(state.field, [items, items.slice(2)]))).toEqual({
      draft: 0,
      review: 2,
    });
    expect(counts(active)).toEqual({ true: 2, false: 2 });
    expect(counts(featured)).toEqual({ 0: 1, 1: 2 });
    expect(
      items.filter((entry) => ones.ok && matchesFilter(entry, ones.filter)).map(({ id }) => id),
    ).toEqual(['7-a', '7-c']);
  });

  it('saves one boolean choice as its own operator and both as one-of', () => {
    const one = save(active, { options: ['false'] });
    expect(one).toMatchObject({ ok: true, filter: { operator: 'false' } });
    expect(one.ok && draftFromFilter(one.filter).options).toEqual(['false']);
    expect(save(active, { options: ['true', 'false'] })).toMatchObject({
      filter: { operator: 'one-of', value: [true, false] },
    });
  });

  it.each([
    [
      { value: '5', upper: '1' },
      { ok: false, problem: 'Enter a value above the lower one.', input: 'upper' },
    ],
    [{ upper: '5' }, { ok: false, problem: 'Enter a lower value.', input: 'value' }],
    [
      { value: '1', upper: 'x' },
      { ok: false, problem: 'Enter a number, e.g. 1250.50.', input: 'upper' },
    ],
    [
      { value: '1', upper: ' 5 ' },
      { ok: true, filter: { operator: 'between', value: [1, 5] } },
    ],
  ])('reads the range draft %j', (draft, expected) => {
    expect(save(score, { condition: 'between', ...draft })).toMatchObject(expected);
  });

  it('compares a currency as a number, and keeps the text condition of an older link', () => {
    expect(save(price, { condition: 'less-than', value: '10' })).toMatchObject({
      filter: { value: 10 },
    });
    expect(conditionsFor(price.field).map(({ id }) => id)).not.toContain('contains');
    expect(save(price, { condition: 'contains', value: '.50' })).toMatchObject({
      filter: { operator: 'contains', value: '.50' },
    });
  });

  it.each([
    ['  ', 'text', { ok: false, problem: 'Enter a value.' }],
    ['ten', 'number', { ok: false, problem: 'Enter a number, e.g. 1250.50.' }],
    [' 10 ', 'number', { ok: true, value: 10 }],
    ['31/01/2026', 'date', { ok: false, problem: 'Enter a date as YYYY-MM-DD.' }],
    ['2026-01-31 12:00:00', 'date', { ok: true, value: '2026-01-31 12:00:00' }],
  ] as const)('parses %j typed into a %s input', (text, input, expected) => {
    expect(parseScalar(text, input)).toEqual(expected);
  });
});

it.each([
  ['$19', 19],
  ['19,50 €', 19.5],
  ['1,000', 1000],
  ['12,500.50', 12500.5],
  ['1 000,5', 1000.5],
  ['-1,000', -1000],
  ['1,00', 1],
  ['1 00', undefined],
  ['12,34,567', undefined],
  ['$', undefined],
])('reads the number people write as %s', (text, value) => {
  expect(parseScalar(text, 'number')).toMatchObject(
    value === undefined ? { ok: false } : { value },
  );
});

it('reads related collections only for filters that test or name their items', () => {
  const relation = (name: string, relatedModelZuid: ModelZuid) =>
    fixtureField(name, 'relationship', { relatedModelZuid });
  const schema: CollectionSchema = {
    modelZuid: '6-articles',
    label: 'Articles',
    fields: [relation('section', '6-sections'), relation('author', '6-authors')],
  };
  const schemas = new Map([[root.id, schema]]);
  const reads = (target: ViewFilter) =>
    collectionsRead({ node: root, root, schemas }, [target], '').length > 0;

  expect(reads(filter(['section'], 'contains', 'a'))).toBe(true);
  expect(reads({ ...filter(['type'], 'is-empty'), nodePath: [sections.id] })).toBe(true);
  // The view holds no authors, so the filter can only read their ZUIDs.
  expect(reads(filter(['author'], 'contains', 'a'))).toBe(false);
  expect(reads(filter(['section'], 'is-empty'))).toBe(false);
  expect(reads(filter(['score'], 'equals', 1))).toBe(false);
});

describe('publication status field', () => {
  const latest = withPublicationField(fields, root, 'latest');
  const status = latest.groups[0]!.items[0]!;
  const labels = (target: FilterField) => conditionsFor(target.field).map(({ label }) => label);

  it('comes first in latest content and matches through related items only above them', () => {
    const leaf = withPublicationField(filterFields(blocks, schemas), blocks, 'latest');
    expect(latest.groups.map(({ label }) => label)).toEqual([
      'Publication',
      'Articles',
      'Sections › Blocks',
    ]);
    expect(labels(status)).toEqual(['is', 'is, or a related item is']);
    expect(labels(leaf.groups[0]!.items[0]!)).toEqual(['is']);
  });

  it('writes, reads back, and describes a filter through related items', () => {
    const result = save(status, { condition: 'one-of-or-below', options: ['not-published'] });
    expect(result).toEqual({
      ok: true,
      filter: {
        id: 'f',
        nodePath: [],
        fieldPath: ['$publication'],
        operator: 'one-of-or-below',
        value: ['not-published'],
      },
    });
    if (!result.ok) return;
    expect(draftFromFilter(result.filter).options).toEqual(['not-published']);
    // Published content offers no state, but still names a filter a link carries.
    const published = withPublicationField(fields, root, 'published');
    expect(published.groups.map(({ label }) => label)).toEqual(['Articles', 'Sections › Blocks']);
    expect(describeFilter(result.filter, published)).toMatchObject({
      text: 'Publication status is, or a related item is Not published',
      state: 'editable',
    });
  });
});
