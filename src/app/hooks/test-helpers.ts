import { fireEvent } from '@testing-library/react';
import { Effect } from 'effect';
import type { ContentItemReference, ItemZuid } from '../../domain';
import { collectionNode } from '../../test/fixtures';
import type { CollectionApi } from '../../zesty-api';

// An item of the `6-model` collection in the synthetic fixture instance.
export function itemReference(itemZuid: ItemZuid): ContentItemReference {
  return { ...collectionNode('node-model', '6-model').reference, itemZuid };
}

// A collection API that loads an empty catalog, no languages, and a schema without fields.
// Tests override what they read.
export function collectionApi(overrides: Partial<CollectionApi>): CollectionApi {
  return {
    loadCollectionCatalog: () => Effect.succeed({ collections: [], incomplete: false }),
    loadLanguages: () => Effect.succeed([]),
    loadCollectionSchema: (reference) =>
      Effect.succeed({ modelZuid: reference.modelZuid, label: reference.modelZuid, fields: [] }),
    loadCollectionSnapshot: () => Effect.never,
    ...overrides,
  };
}

// Base UI selects an option on a full pointer press, not on a bare click.
export function choose(option: HTMLElement) {
  fireEvent.pointerDown(option, { pointerType: 'mouse' });
  fireEvent.pointerUp(option, { pointerType: 'mouse' });
  fireEvent.click(option);
}
