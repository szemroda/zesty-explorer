import { describe, expect, it } from 'vitest';
import {
  fixtureField as field,
  fixtureItem as item,
  fixtureSnapshot,
  type CollectionNode,
  type CollectionSchema,
  type ContentItem,
} from '../domain';
import { nodePath } from '../explorer-core';
import { collectionNode, latestScope } from '../test/fixtures';
import { snapshotQueryKey, type SnapshotLoadState } from '../zesty-api';
import { contentItemColumns } from './content-item-presentation';
import { buildLoadedViewGraph, type LoadedView } from './load-view';
import {
  exportableColumns,
  exportTable,
  rowsUnderEveryParent,
  unnamedColumns,
  type ExportView,
} from './table-export';

const schema = (modelZuid: `6-${string}`, fields: CollectionSchema['fields']) => ({
  modelZuid,
  label: modelZuid,
  fields,
});
const articleSchema = schema('6-articles', [
  field('title'),
  field('body', 'text', { datatype: 'wysiwyg_basic' }),
  field('featured', 'boolean'),
  field('words', 'number'),
]);
const commentSchema = schema('6-comments', [field('name'), field('approved')]);
const replySchema = schema('6-replies', [field('reply')]);

const articles = [
  item('7-a1', {
    title: 'First',
    key: 'a1',
    body: '<p>Hello <b>world</b>.</p><ul><li>One</li><li>Two</li></ul>',
    featured: 1,
    words: 120,
  }),
  item('7-a2', { title: 'Second', key: 'a2', body: '<p>&nbsp;</p>', featured: 0, words: 80 }),
];
const comments = [
  item('7-c1', { name: 'Ann', article: 'a1', key: 'c1', approved: 'yes' }),
  item('7-c2', { name: 'Bot', article: 'a1', key: 'c2', approved: 'no' }),
  item('7-c3', { name: 'Cid', article: 'a2', key: 'c3', approved: 'yes' }),
];
const replies = [
  item('7-r1', { reply: 'Agreed', comment: 'c1' }),
  item('7-r2', { reply: 'Welcome', comment: 'c3' }),
  item('7-r3', { reply: 'Hidden', comment: 'c2' }),
];

const replyNode: CollectionNode = {
  ...collectionNode('node-replies', '6-replies'),
  relationship: { kind: 'custom', parentField: ['key'], childField: ['comment'] },
};
const base = collectionNode('node-comments', '6-comments', [replyNode]);
// Comments show only approved ones, so the spam comment and its reply stay out of every file.
const commentNode: CollectionNode = {
  ...base,
  name: 'Comments',
  relationship: { kind: 'custom', parentField: ['key'], childField: ['article'] },
  presentation: {
    ...base.presentation,
    filters: [
      { id: 'ok', nodePath: [], fieldPath: ['approved'], operator: 'equals', value: 'yes' },
    ],
  },
};
const root = collectionNode('node-articles', '6-articles', [commentNode]);

const collections = [
  [root, articleSchema, articles],
  [commentNode, commentSchema, comments],
  [replyNode, replySchema, replies],
] as const;
const loadedView: LoadedView = {
  snapshots: {
    snapshots: new Map(
      collections.map(([node, { modelZuid }, items]) => [
        snapshotQueryKey(node.reference, latestScope),
        { status: 'complete', snapshot: fixtureSnapshot(modelZuid, items) },
      ]),
    ),
    totalItems: 8,
  },
  schemas: new Map(collections.map(([node, schema]) => [node.id, schema])),
  schemaErrors: new Map(),
};
const view: ExportView = {
  graph: buildLoadedViewGraph(root, loadedView, latestScope),
  loadedView,
  scope: latestScope,
};

const columnsOf = (schema: CollectionSchema, items: readonly ContentItem[], ids: string[]) =>
  exportableColumns(contentItemColumns(schema, items)).filter((column) => ids.includes(column.id));

describe('table export', () => {
  it('keeps plain text that only looks like markup', () => {
    const rows = [item('7-a3', { title: '<unknown>', body: '<p>&nbsp;</p>' })];
    const table = exportTable(view, {
      rows: rows.map((row) => ({ item: row })),
      columns: columnsOf(articleSchema, rows, ['title', 'body']),
    });
    expect(table.rows).toEqual([['<unknown>', null]]);
  });

  it('writes cells as the table shows them, without publication status, and sums up related items after them', () => {
    const table = exportTable(view, {
      rows: articles.map((article) => ({ item: article })),
      columns: columnsOf(articleSchema, articles, [
        '$id',
        '$status',
        'title',
        'body',
        'featured',
        'words',
      ]),
      related: [
        { node: commentNode, summary: 'names' },
        { node: commentNode, summary: 'count' },
      ],
    });

    expect(table).toEqual({
      headers: ['Title', 'ZUID', 'Body', 'Featured', 'Words', 'Comments', 'Comments count'],
      rows: [
        ['First', '7-a1', 'Hello world.\nOne\nTwo', 'Yes', 120, 'Ann', 1],
        ['Second', '7-a2', null, 'No', 80, 'Cid', 1],
      ],
    });
  });

  it('names the relationship columns a file would hold as ZUIDs', () => {
    const author = field('author', 'relationship', { relatedModelZuid: '6-comments' });
    const schema = { ...articleSchema, fields: [author] };
    const unnamed = (state?: SnapshotLoadState) => {
      const snapshots = new Map(loadedView.snapshots.snapshots);
      const key = snapshotQueryKey(commentNode.reference, latestScope);
      if (state) snapshots.set(key, state);
      else snapshots.delete(key);
      const partly = {
        ...loadedView,
        schemas: new Map([[root.id, schema]]),
        snapshots: { snapshots, totalItems: 2 },
      };
      const columns = columnsOf(schema, articles, ['author', '$id']);
      return unnamedColumns({ ...view, loadedView: partly }, root, root, columns);
    };

    expect(unnamed()).toEqual({ loading: ['Author'], failed: [], partial: [] });
    expect(unnamed({ status: 'failed', error: { kind: 'network', message: 'Offline' } })).toEqual({
      loading: [],
      failed: ['Author'],
      partial: [],
    });
  });

  it('lists a nested collection below every root item, with each row naming its parent', () => {
    const table = exportTable(view, {
      rows: rowsUnderEveryParent(view, nodePath(root, replyNode.id), articles),
      columns: columnsOf(replySchema, replies, ['reply']),
      parentNode: commentNode,
    });

    expect(table).toEqual({
      headers: ['Comments ZUID', 'Comments', 'Reply'],
      rows: [
        ['7-c1', 'Ann', 'Agreed'],
        ['7-c3', 'Cid', 'Welcome'],
      ],
    });
  });

  it('numbers a repeated header, so JSON keeps every column', () => {
    const title = { node: { ...commentNode, name: 'Title' }, summary: 'names' } as const;
    const table = exportTable(view, {
      rows: [{ item: articles[0]! }],
      columns: columnsOf(articleSchema, articles, ['title']),
      related: [title, title],
    });

    expect(table.headers).toEqual(['Title', 'Title (2)', 'Title (3)']);
  });
});
