import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';
import type {
  CollectionNode,
  CollectionReference,
  ContentState,
  ItemPublishing,
  ItemZuid,
  ModelZuid,
  ViewFilter,
} from '../../domain';
import { publicationsRead } from '../collections-read';
import { flattenCollectionNodes } from '../load-view';
import { explorerFailure } from './explorer-query';
import { modelPublicationsQuery, type ModelPublicationsSource } from './model-publications-query';

export interface Publications {
  /** The version live now, or undefined when the item has none or its model failed. */
  readonly publishedVersion: (itemId: ItemZuid) => number | undefined;
  /** Models whose publications never loaded. */
  readonly failedModels: ReadonlySet<ModelZuid>;
}

/** What publication state filters can read in the current view. */
export type ViewPublications =
  | { readonly kind: 'not-needed' }
  /** Published content has no newer saved version to compare with, so it has no state. */
  | { readonly kind: 'published-content' }
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'ready';
      readonly publications: Publications;
      readonly tokenRejected: boolean;
    };

const notNeeded: ViewPublications = { kind: 'not-needed' };
const publishedContent: ViewPublications = { kind: 'published-content' };
const loading: ViewPublications = { kind: 'loading' };

/** The collections whose items the view's filters test for publication state, one per model. */
function testedCollections(
  root: CollectionNode,
  viewFilters: readonly ViewFilter[],
): readonly CollectionReference[] {
  const nodes = [
    ...publicationsRead(root, viewFilters),
    ...flattenCollectionNodes(root).flatMap((node) =>
      publicationsRead(node, node.presentation.filters),
    ),
  ];
  return [...new Map(nodes.map(({ reference }) => [reference.modelZuid, reference])).values()];
}

type ModelPublications = ReadonlyMap<ItemZuid, readonly ItemPublishing[]>;

function combinePublications(results: readonly UseQueryResult<ModelPublications, Error>[]) {
  // Item ZUIDs are unique across models, so the first map that knows the item has its records.
  const publishedVersion = (itemId: ItemZuid) => {
    for (const { data } of results) {
      const records = data?.get(itemId);
      if (records) return records.find((record) => record.active)?.version;
    }
    return undefined;
  };
  return {
    loading: results.some(({ data, error }) => !data && !error),
    // A failed refresh leaves the publications loaded before it.
    failed: results.map(({ data, error }) => !data && error !== null),
    tokenRejected: results.some(
      ({ error }) => error && explorerFailure(error)?.kind === 'authentication',
    ),
    publishedVersion,
  };
}

/**
 * Loads the publication state of the collections that publication filters test, each model once
 * however many nodes show it. Nothing loads while no filter tests publication state.
 */
export function useViewPublications({
  source,
  root,
  viewFilters,
  contentState,
  enabled,
}: {
  readonly source: ModelPublicationsSource;
  readonly root: CollectionNode | undefined;
  readonly viewFilters: readonly ViewFilter[];
  readonly contentState: ContentState;
  readonly enabled: boolean;
}): ViewPublications {
  const references = useMemo(
    () => (enabled && root ? testedCollections(root, viewFilters) : []),
    [enabled, root, viewFilters],
  );
  const loads = contentState === 'latest' && references.length > 0;
  const combined = useQueries({
    queries: loads ? references.map((reference) => modelPublicationsQuery(source, reference)) : [],
    // A module-level function keeps its identity, so TanStack can reuse the combined result.
    combine: combinePublications,
  });
  // The tables filter again only when this changes.
  const ready = useMemo((): ViewPublications => {
    const failedModels = new Set(
      references.filter((_, index) => combined.failed[index]).map(({ modelZuid }) => modelZuid),
    );
    const { publishedVersion, tokenRejected } = combined;
    return { kind: 'ready', publications: { publishedVersion, failedModels }, tokenRejected };
  }, [combined, references]);
  if (references.length === 0) return notNeeded;
  if (!loads) return publishedContent;
  return combined.loading ? loading : ready;
}
