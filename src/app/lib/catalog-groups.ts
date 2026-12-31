import type { CollectionCatalogGroup } from '../../domain';

/** The groups a collection picker lists, in order. */
export const groupOrder: readonly CollectionCatalogGroup[] = ['content', 'blocks', 'other'];

export const groupLabels: Readonly<Record<CollectionCatalogGroup, string>> = {
  content: 'Content',
  blocks: 'Blocks',
  other: 'Other',
};
