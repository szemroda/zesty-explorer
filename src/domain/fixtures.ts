import { collectionItemLimit } from './limits';
import type {
  CollectionField,
  CollectionSnapshot,
  ContentItem,
  FieldKind,
  ItemZuid,
  ModelZuid,
} from './types';

export const fixtureCollectionPage = {
  data: [
    {
      data: {
        title: 'First <strong>story</strong>',
        category: 'news',
        score: 12,
        featured: true,
        optional: null,
      },
      meta: {
        ZUID: '7-000000-aaaaaa',
        createdAt: '2026-01-01T12:00:00.000Z',
        updatedAt: '2026-02-01T12:00:00.000Z',
        version: 2,
        workflowStatus: 'ready',
      },
      siblings: {},
      web: { path: '/first-story/' },
    },
    {
      data: {
        title: 'Second story with a deliberately long value for popover tests',
        category: 'opinion',
        score: 0,
        featured: false,
      },
      meta: {
        ZUID: '7-000000-bbbbbb',
        createdAt: '2026-01-02T12:00:00.000Z',
        updatedAt: '2026-01-20T12:00:00.000Z',
        version: 1,
      },
      siblings: {},
      web: { path: '/second-story/' },
    },
  ],
  _meta: { totalResults: 2, start: 0, offset: 0, limit: 2 },
} as const;

function seededValue(index: number, seed: number): number {
  let value = (index + 1) * 2_654_435_761 + seed;
  value = Math.imul(value ^ (value >>> 16), 2_246_822_519);
  return (value ^ (value >>> 13)) >>> 0;
}

function itemZuid(prefix: string, index: number): ItemZuid {
  return `7-${prefix}-${index.toString().padStart(6, '0')}` as ItemZuid;
}

/** A schema field labelled with its capitalized name, e.g. `title` as `Title`. */
export function fixtureField(
  name: string,
  kind: FieldKind = 'text',
  extra: Partial<CollectionField> = {},
): CollectionField {
  return {
    id: `12-${name}`,
    name,
    label: name.charAt(0).toUpperCase() + name.slice(1),
    kind,
    ...extra,
  };
}

/** A content item with the given values and no raw API payload. */
export function fixtureItem(
  id: ItemZuid,
  fields: ContentItem['fields'] = {},
  metadata: ContentItem['metadata'] = {},
): ContentItem {
  return { id, fields, metadata, raw: {} };
}

/** A complete snapshot of `items` in latest English content of the `8-fixture-instance`. */
export function fixtureSnapshot(
  modelZuid: ModelZuid,
  items: readonly ContentItem[],
  id: string = modelZuid,
): CollectionSnapshot {
  return {
    id: `snapshot-${id}`,
    instanceZuid: '8-fixture-instance',
    modelZuid,
    state: 'latest',
    language: 'en-US',
    items,
    itemsById: new Map(items.map((item) => [item.id, item])),
    partial: false,
  };
}

function generatedMetadata(index: number) {
  return {
    created: new Date(1_704_067_200_000 + index * 1_000).toISOString(),
    modified: new Date(1_704_067_200_000 + index * 2_000).toISOString(),
    version: 1,
  };
}

export function generateRelationshipGraph(size: number, seed = 1) {
  if (!Number.isInteger(size) || size < 0 || size > collectionItemLimit) {
    throw new RangeError(
      `Fixture graph size must be an integer from 0 to ${collectionItemLimit.toLocaleString('en-US')}.`,
    );
  }

  const parents = Array.from({ length: size }, (_, index) =>
    fixtureItem(
      itemZuid('parent', index),
      {
        title: `Parent ${index}`,
        childKey: `group-${(index % 100).toString().padStart(3, '0')}`,
        score: seededValue(index, seed) % 10_000,
        optional: index % 7 === 0 ? null : `value-${index}`,
      },
      generatedMetadata(index),
    ),
  );
  const children = Array.from({ length: size }, (_, index) =>
    fixtureItem(
      itemZuid('child', index),
      {
        title: `Child ${index}`,
        parentKey: `group-${(index % 100).toString().padStart(3, '0')}`,
        active: index % 2 === 0,
      },
      generatedMetadata(index),
    ),
  );

  return {
    parents: fixtureSnapshot('6-fixture-parents', parents, 'fixture-parents'),
    children: fixtureSnapshot('6-fixture-children', children, 'fixture-children'),
  } as const;
}
