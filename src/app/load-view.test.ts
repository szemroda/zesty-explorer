import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import {
  collectionItemLimit,
  fixtureItem as item,
  fixtureSnapshot as snapshot,
  generateRelationshipGraph,
  viewItemLimit,
  type CollectionSchema,
} from '../domain';
import { sortItemIds } from '../explorer-core';
import { collectionNode as node, latestScope } from '../test/fixtures';
import { loadCollection, loadedSnapshot, loadView, namedSortValue } from './load-view';

const { parents, children } = generateRelationshipGraph(3);
const schema: CollectionSchema = { modelZuid: '6-root', label: 'Root', fields: [] };

describe('view loading', () => {
  it('deduplicates collection identities and spends the shared budget before starting more work', async () => {
    const repeated = node('node-repeat', '6-child');
    const skipped = node('node-skipped', '6-skipped');
    const root = node('node-root', '6-root', [node('node-child', '6-child'), repeated, skipped]);
    const rootItems = Array.from({ length: viewItemLimit - 2 }, (_, i) => parents.items[i % 3]!);
    const requests: [string, number][] = [];

    const loaded = await loadView(
      root,
      latestScope,
      { schema, snapshot: snapshot('6-root', rootItems), itemLimit: collectionItemLimit },
      ({ reference: { modelZuid } }, itemLimit) => {
        requests.push([modelZuid, itemLimit]);
        return Promise.resolve({
          schema: { ...schema, modelZuid },
          snapshot: snapshot(modelZuid, children.items.slice(0, itemLimit)),
          itemLimit,
        });
      },
    );

    expect(requests).toEqual([['6-child', 2]]);
    expect(loaded.schemas.has(repeated.id)).toBe(true);
    expect(loaded.snapshots.totalItems).toBe(viewItemLimit);
    expect(
      loaded.snapshots.snapshots.get('8-fixture-instance:production:6-skipped:latest:en-US'),
    ).toMatchObject({ status: 'partial', snapshot: { partial: true, items: [] } });
    expect(loaded.schemaErrors.get(skipped.id)).toMatchObject({
      kind: 'data-limit',
      scope: 'view',
    });
  });

  it('reads a node that repeats the root collection from the complete root snapshot', async () => {
    const repeatedRoot = node('node-repeat', '6-root');
    const rootSnapshot = snapshot('6-root', parents.items);
    const loadCachedCollection = vi.fn<Parameters<typeof loadView>[3]>();

    const loaded = await loadView(
      node('node-root', '6-root', [repeatedRoot]),
      latestScope,
      { schema, snapshot: rootSnapshot, itemLimit: collectionItemLimit },
      loadCachedCollection,
    );

    expect(loadCachedCollection).not.toHaveBeenCalled();
    expect(loaded.snapshots.totalItems).toBe(3);
    expect(loaded.schemas.get(repeatedRoot.id)).toBe(schema);
    expect(loadedSnapshot(repeatedRoot, loaded, latestScope)).toBe(rootSnapshot);
  });

  it('interrupts Effect work when its query signal is aborted', async () => {
    const onInterrupt = vi.fn<() => void>();
    const controller = new AbortController();
    const pending = loadCollection(
      {
        loadCollectionCatalog: () => Effect.never,
        loadLanguages: () => Effect.never,
        loadCollectionSchema: () => Effect.succeed(schema),
        loadCollectionSnapshot: () =>
          Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(onInterrupt))),
      },
      node('node-root', '6-root'),
      latestScope,
      'token',
      10_000,
      controller.signal,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();

    await expect(pending).rejects.toThrow();
    expect(onInterrupt).toHaveBeenCalledOnce();
  });
});

it('orders a relationship column by the names of the related items', () => {
  const categories = snapshot('6-categories', [
    item('7-cat-a', { title: 'Zoology' }),
    item('7-cat-b', { title: 'Art' }),
  ]);
  const articles = snapshot('6-articles', [
    item('7-art-1', { category: '7-cat-a' }),
    item('7-art-2', { category: '7-cat-b' }),
  ]);
  const view = {
    snapshots: {
      snapshots: new Map(
        [categories, articles].map((loaded) => [
          loaded.id,
          { status: 'complete' as const, snapshot: loaded },
        ]),
      ),
      totalItems: 4,
    },
    schemas: new Map(),
    schemaErrors: new Map(),
  };

  expect(
    sortItemIds(
      articles,
      ['7-art-1', '7-art-2'],
      { fieldPath: ['fields', 'category'], direction: 'asc' },
      namedSortValue(view),
    ),
  ).toEqual(['7-art-2', '7-art-1']);
});
