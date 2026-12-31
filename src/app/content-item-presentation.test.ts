import { describe, expect, it } from 'vitest';
import { fixtureField as field, fixtureItem, type ContentItem } from '../domain';
import {
  cellText,
  columnIdForSort,
  contentItemColumns,
  formatContentValue,
  hiddenColumnIds,
  initialColumnVisibility,
  itemDisplayLabel,
  relatedItemNames,
  sortForColumn,
  visibleColumnIds,
} from './content-item-presentation';

const schema = { fields: [field('title'), field('score', 'number')] };
const item = fixtureItem(
  '7-item',
  { title: '<p>Hello</p>', score: 2 },
  { created: '2026-01-01', modified: '2026-01-02', version: 3, workflowStatus: 'ready' },
);
const columns = contentItemColumns(schema, [item]);

describe('content item presentation', () => {
  it('describes content fields and all technical metadata once', () => {
    const read = (id: string) => columns.find((column) => column.id === id);

    expect(columns.map(({ id, label, technical }) => [id, label, technical])).toEqual([
      ['title', 'Title', false],
      ['$id', 'ZUID', true],
      ['$status', 'Status', false],
      ['score', 'Score', false],
      ['$created', 'Created', true],
      ['$modified', 'Modified', true],
      ['$version', 'Version', true],
      ['$meta.workflowStatus', 'workflowStatus', true],
      ['$raw', 'Raw JSON', true],
    ]);
    expect(
      [read('title'), read('$meta.workflowStatus')].map((c) => c?.kind === 'value' && c.read(item)),
    ).toEqual(['<p>Hello</p>', 'ready']);
    expect(read('$raw')?.sortable).toBe(false);
  });

  it.each([
    ['$id', ['id']],
    ['$modified', ['metadata', 'modified']],
    ['$meta.workflowStatus', ['metadata', 'workflowStatus']],
    ['id', ['fields', 'id']],
  ])('translates column %s to and from the persisted sort path %j', (columnId, fieldPath) => {
    expect(sortForColumn(columnId, 'desc')).toEqual({ fieldPath, direction: 'desc' });
    expect(columnIdForSort({ fieldPath, direction: 'asc' })).toBe(columnId);
  });

  it.each([
    [['product_name', 'name'], 'name'],
    [['sku', 'product_name', 'headline'], 'product_name'],
    [['sku', 'price'], '$id'],
  ])('leads the columns of fields %j with %s', (names, first) => {
    const ids = contentItemColumns({ fields: names.map((name) => field(name)) }, []).map(
      ({ id }) => id,
    );
    expect(ids[0]).toBe(first);
    expect(ids.filter((id) => id === first)).toHaveLength(1);
  });

  it('applies default and explicit column visibility consistently', () => {
    const visible = (saved: string[], statusHidden?: boolean) =>
      visibleColumnIds(columns, initialColumnVisibility(columns, saved, statusHidden));

    expect(visible(['*'])).toEqual(['title', '$id', '$status', 'score']);
    expect([...hiddenColumnIds(columns, ['*'])]).toEqual([
      '$created',
      '$modified',
      '$version',
      '$meta.workflowStatus',
      '$raw',
    ]);
    expect(visible(['title', '$id'])).toEqual(['title', '$id', '$status']);
    expect(visible(['title'], true)).toEqual(['title']);
  });

  it('formats content values for table cells', () => {
    expect(formatContentValue('<p>Hello</p>   there')).toBe('Hello there');
    expect(formatContentValue('Fish &amp; chips&nbsp;')).toBe('Fish & chips');
    expect(formatContentValue('<p>&nbsp;</p>')).toBe('—');
    expect(formatContentValue({ nested: true })).toBe('{\n  "nested": true\n}');
  });

  it.each([
    [{ title: '<p>Hello</p>', name: 'Named item' }, 'Hello'],
    [{ name: 'Named item' }, 'Named item'],
    [{ title: '', name: 'Named item' }, 'Named item'],
    [{ role: 'Editor', full_name: 'Ada Keller' }, 'Ada Keller'],
    [{ title: '<p></p>' }, '7-item'],
    [{ title: '<p>&nbsp;</p>', name: 'Q&amp;A' }, 'Q&A'],
  ])('labels an item with fields %j as %s', (fields, label) => {
    expect(itemDisplayLabel({ ...item, fields })).toBe(label);
  });
});

it('names loaded related items, keeps the ZUIDs of the rest, and leaves unknown values alone', () => {
  const loaded = new Map<string, ContentItem>([
    ['7-cat-1', fixtureItem('7-cat-1', { title: 'Engineering' })],
    ['7-cat-2', fixtureItem('7-cat-2', { name: 'Design' })],
  ]);

  expect(relatedItemNames('7-cat-1, 7-cat-9,7-cat-2', loaded)).toBe('Engineering, 7-cat-9, Design');
  expect(relatedItemNames('7-cat-9', loaded)).toBeUndefined();
  expect(relatedItemNames(null, loaded)).toBeUndefined();
});

it('shows yes/no fields as Yes and No and leaves other values alone', () => {
  const text = (yesNo: boolean, value: unknown) =>
    cellText({ relationship: false, yesNo }, value, () => new Map());

  expect([1, 0, '1', true, null].map((value) => text(true, value))).toEqual([
    'Yes',
    'No',
    'Yes',
    'Yes',
    undefined,
  ]);
  expect(text(false, 1)).toBeUndefined();
});
