import { Effect, Result } from 'effect';
import {
  collectionItemLimit,
  viewItemLimit,
  type CollectionNode,
  type CollectionNodeId,
  type CollectionSchema,
  type CollectionSnapshot,
  type ContentItem,
  type ContentScope,
  type ExplorerError,
} from '../domain';
import {
  buildRelationshipIndex,
  createExplorerGraph,
  joinRelatedItems,
  sortableValue,
  type ExplorerGraph,
  type RelatedTexts,
  type SortValue,
} from '../explorer-core';
import { itemDisplayLabel, relatedItemNames, relatedItemIds } from './content-item-presentation';
import {
  snapshotQueryKey,
  type CollectionApi,
  type CollectionLoadProgress,
  type SnapshotLoadResult,
} from '../zesty-api';

export interface LoadedCollection {
  readonly schema: CollectionSchema;
  readonly snapshot: CollectionSnapshot;
  /** The most items the load could return. */
  readonly itemLimit: number;
}

/** Whether loading the collection again for `itemLimit` items would give the same items. */
export function fillsItemLimit(loaded: LoadedCollection, itemLimit: number): boolean {
  if (loaded.snapshot.items.length > itemLimit) return false;
  return !loaded.snapshot.partial || loaded.itemLimit >= itemLimit;
}

export interface LoadedView {
  readonly snapshots: SnapshotLoadResult;
  readonly schemas: ReadonlyMap<CollectionNodeId, CollectionSchema>;
  readonly schemaErrors: ReadonlyMap<CollectionNodeId, ExplorerError>;
}

const itemsByLoadedView = new WeakMap<LoadedView, ReadonlyMap<string, ContentItem>>();

/** Every loaded item by ZUID, across the view's collections. ZUIDs are unique per instance. */
export function loadedItemsById(view: LoadedView): ReadonlyMap<string, ContentItem> {
  const cached = itemsByLoadedView.get(view);
  if (cached) return cached;
  const items = new Map<string, ContentItem>();
  for (const state of view.snapshots.snapshots.values()) {
    if (state.status === 'failed') continue;
    for (const [id, item] of state.snapshot.itemsById) items.set(id, item);
  }
  itemsByLoadedView.set(view, items);
  return items;
}

const namedSortValues = new WeakMap<LoadedView, SortValue>();

/**
 * Sorts a relationship column by the names its cells show, like relatedItemNames, rather than by
 * ZUID. One function per view, so memos keyed on it hold while the view stays the same.
 */
export function namedSortValue(view: LoadedView): SortValue {
  const cached = namedSortValues.get(view);
  if (cached) return cached;
  const valueOf: SortValue = (item, fieldPath) => {
    const value = sortableValue(item, fieldPath);
    return relatedItemNames(value, loadedItemsById(view)) ?? value;
  };
  namedSortValues.set(view, valueOf);
  return valueOf;
}

// Reads relationship fields by the names their cells show, once the related items have loaded.
function relatedTextsIn(view: LoadedView): RelatedTexts {
  const relationshipFields = new Map(
    [...view.schemas].map(([nodeId, schema]) => [
      nodeId,
      new Set(schema.fields.filter(({ kind }) => kind === 'relationship').map(({ name }) => name)),
    ]),
  );
  return (nodeId, item, fieldName) => {
    const value = item.fields[fieldName];
    if (typeof value !== 'string' || !relationshipFields.get(nodeId)?.has(fieldName)) {
      return undefined;
    }
    const items = loadedItemsById(view);
    const ids = relatedItemIds(value);
    const names = ids.flatMap((id) => {
      const related = items.get(id);
      return related ? [itemDisplayLabel(related)] : [];
    });
    const shown = relatedItemNames(value, items);
    return [value, ...ids, ...names, ...(shown === undefined ? [] : [shown])];
  };
}

export class ViewLoadError extends Error {
  constructor(readonly failure: ExplorerError) {
    super(failure.message);
    this.name = 'ViewLoadError';
  }
}

export function flattenCollectionNodes(root: CollectionNode): readonly CollectionNode[] {
  const nodes: CollectionNode[] = [];
  const visit = (node: CollectionNode) => {
    nodes.push(node);
    node.children.forEach(visit);
  };
  visit(root);
  return nodes;
}

export function viewLoadKey(root: CollectionNode, scope: ContentScope): readonly string[] {
  return flattenCollectionNodes(root).map(
    (node) => `${node.id}:${snapshotQueryKey(node.reference, scope)}`,
  );
}

export async function loadCollection(
  api: CollectionApi,
  node: CollectionNode,
  scope: ContentScope,
  sessionToken: string,
  itemLimit: number,
  signal?: AbortSignal,
  onProgress?: (progress: CollectionLoadProgress) => void,
): Promise<LoadedCollection> {
  const program = Effect.all(
    [
      api.loadCollectionSchema(node.reference, sessionToken),
      api.loadCollectionSnapshot(node.reference, scope, sessionToken, itemLimit, onProgress),
    ] as const,
    { concurrency: 2 },
  ).pipe(Effect.result);
  const result = signal
    ? await Effect.runPromise(program, { signal })
    : await Effect.runPromise(program);
  if (Result.isFailure(result)) throw new ViewLoadError(result.failure);
  return { schema: result.success[0], snapshot: result.success[1], itemLimit };
}

/** A view of the loaded root, with the related collections of `earlier` until its own load. */
export function rootLoadedView(
  root: CollectionNode,
  scope: ContentScope,
  loaded: LoadedCollection,
  earlier?: LoadedView,
): LoadedView {
  return {
    snapshots: {
      snapshots: new Map([
        ...(earlier?.snapshots.snapshots ?? []),
        [
          snapshotQueryKey(root.reference, scope),
          loaded.snapshot.partial
            ? { status: 'partial', snapshot: loaded.snapshot }
            : { status: 'complete', snapshot: loaded.snapshot },
        ],
      ]),
      totalItems: loaded.snapshot.items.length,
    },
    schemas: new Map([...(earlier?.schemas ?? []), [root.id, loaded.schema]]),
    schemaErrors: new Map(earlier?.schemaErrors),
  };
}

function emptyPartialSnapshot(node: CollectionNode, scope: ContentScope): CollectionSnapshot {
  return {
    id: `snapshot-${node.reference.instanceZuid}-${node.reference.modelZuid}-${scope.state}-${scope.language}`,
    instanceZuid: node.reference.instanceZuid,
    modelZuid: node.reference.modelZuid,
    state: scope.state,
    language: scope.language,
    items: [],
    itemsById: new Map(),
    partial: true,
  };
}

type CachedCollectionLoader = (
  node: CollectionNode,
  itemLimit: number,
) => Promise<LoadedCollection>;

const graphCache = new WeakMap<LoadedView, Map<string, ExplorerGraph>>();

function relationshipGraphKey(root: CollectionNode, scope: ContentScope): string {
  const describe = (node: CollectionNode): unknown => ({
    id: node.id,
    reference: snapshotQueryKey(node.reference, scope),
    relationship: node.relationship,
    children: node.children.map(describe),
  });
  return JSON.stringify(describe(root));
}

export async function loadView(
  root: CollectionNode,
  scope: ContentScope,
  loadedRoot: LoadedCollection,
  loadCachedCollection: CachedCollectionLoader,
): Promise<LoadedView> {
  const nodes = flattenCollectionNodes(root);
  const snapshots = new Map(rootLoadedView(root, scope, loadedRoot).snapshots.snapshots);
  const schemas = new Map<CollectionNodeId, CollectionSchema>([[root.id, loadedRoot.schema]]);
  const schemaErrors = new Map<CollectionNodeId, ExplorerError>();
  const rootKey = snapshotQueryKey(root.reference, scope);
  const uniqueDescendants = new Map<string, CollectionNode>();
  for (const node of nodes.slice(1)) {
    const key = snapshotQueryKey(node.reference, scope);
    // A node that repeats the root's collection reads the root's complete snapshot.
    if (key === rootKey) schemas.set(node.id, loadedRoot.schema);
    else if (!uniqueDescendants.has(key)) uniqueDescendants.set(key, node);
  }

  let totalItems = loadedRoot.snapshot.items.length;
  for (const node of uniqueDescendants.values()) {
    const key = snapshotQueryKey(node.reference, scope);
    if (totalItems >= viewItemLimit) {
      const error: ExplorerError = {
        kind: 'data-limit',
        scope: 'view',
        message: `The view reached its ${viewItemLimit.toLocaleString('en-US')} content-item limit.`,
      };
      snapshots.set(key, { status: 'partial', snapshot: emptyPartialSnapshot(node, scope) });
      for (const matchingNode of nodes.filter(
        (candidate) => snapshotQueryKey(candidate.reference, scope) === key,
      )) {
        schemaErrors.set(matchingNode.id, error);
      }
      continue;
    }

    try {
      const loaded = await loadCachedCollection(
        node,
        Math.min(collectionItemLimit, viewItemLimit - totalItems),
      );
      totalItems += loaded.snapshot.items.length;
      snapshots.set(
        key,
        loaded.snapshot.partial
          ? { status: 'partial', snapshot: loaded.snapshot }
          : { status: 'complete', snapshot: loaded.snapshot },
      );
      for (const matchingNode of nodes.filter(
        (candidate) => snapshotQueryKey(candidate.reference, scope) === key,
      )) {
        schemas.set(matchingNode.id, loaded.schema);
      }
    } catch (error) {
      const failure: ExplorerError =
        error instanceof ViewLoadError
          ? error.failure
          : { kind: 'network', message: 'The collection could not be loaded.' };
      snapshots.set(key, { status: 'failed', error: failure });
      for (const matchingNode of nodes.filter(
        (candidate) => snapshotQueryKey(candidate.reference, scope) === key,
      )) {
        schemaErrors.set(matchingNode.id, failure);
      }
    }
  }

  return { snapshots: { snapshots, totalItems }, schemas, schemaErrors };
}

/** A node's loaded snapshot, complete or partial; undefined while it loads or after it failed. */
export function loadedSnapshot(
  node: CollectionNode,
  loaded: LoadedView,
  scope: ContentScope,
): CollectionSnapshot | undefined {
  const snapshotState = loaded.snapshots.snapshots.get(snapshotQueryKey(node.reference, scope));
  return snapshotState?.status === 'complete' || snapshotState?.status === 'partial'
    ? snapshotState.snapshot
    : undefined;
}

/** The parent fields whose ZUIDs get names once these related collections have loaded. */
export function fieldsAwaitingNames(
  children: readonly CollectionNode[],
  loaded: LoadedView,
  scope: ContentScope,
): ReadonlySet<string> {
  const { loading } = nodesByLoadState(children, loaded, scope);
  return new Set(
    loading.flatMap(({ relationship }) =>
      relationship?.kind === 'native' && relationship.fieldSide === 'parent'
        ? [relationship.field.at(-1) ?? '']
        : [],
    ),
  );
}

/** The nodes among some whose items are not all there, by what became of their load. */
export interface NodesByLoadState {
  readonly loading: readonly CollectionNode[];
  readonly failed: readonly CollectionNode[];
  /** Loaded up to an item limit. */
  readonly partial: readonly CollectionNode[];
}

export function nodesByLoadState(
  nodes: readonly CollectionNode[],
  loaded: LoadedView,
  scope: ContentScope,
): NodesByLoadState {
  const statusOf = (node: CollectionNode) =>
    loaded.snapshots.snapshots.get(snapshotQueryKey(node.reference, scope))?.status;
  return {
    loading: nodes.filter((node) => statusOf(node) === undefined),
    failed: nodes.filter((node) => statusOf(node) === 'failed'),
    partial: nodes.filter((node) => statusOf(node) === 'partial'),
  };
}

export function buildLoadedViewGraph(
  root: CollectionNode,
  loaded: LoadedView,
  scope: ContentScope,
): ExplorerGraph {
  const key = relationshipGraphKey(root, scope);
  const cached = graphCache.get(loaded)?.get(key);
  if (cached) return cached;

  const nodes = flattenCollectionNodes(root);
  const snapshots = new Map<CollectionNodeId, CollectionSnapshot>();
  const childrenByNode = new Map<CollectionNodeId, readonly CollectionNodeId[]>();
  const relationshipsByChildNode = new Map<
    CollectionNodeId,
    ReadonlyMap<ContentItem['id'], readonly ContentItem['id'][]>
  >();

  for (const node of nodes) {
    childrenByNode.set(
      node.id,
      node.children.map((child) => child.id),
    );
    const snapshot = loadedSnapshot(node, loaded, scope);
    if (snapshot) snapshots.set(node.id, snapshot);
  }

  const visit = (parent: CollectionNode) => {
    const parentSnapshot = snapshots.get(parent.id);
    for (const child of parent.children) {
      const childSnapshot = snapshots.get(child.id);
      if (parentSnapshot && childSnapshot && child.relationship) {
        const index = buildRelationshipIndex(childSnapshot, child.relationship);
        relationshipsByChildNode.set(
          child.id,
          joinRelatedItems(parentSnapshot, index, child.relationship),
        );
      }
      visit(child);
    }
  };
  visit(root);

  const graph = createExplorerGraph({
    rootNodeId: root.id,
    snapshots,
    childrenByNode,
    relationshipsByChildNode,
    relatedTexts: relatedTextsIn(loaded),
  });
  const entries = graphCache.get(loaded) ?? new Map<string, ExplorerGraph>();
  entries.set(key, graph);
  graphCache.set(loaded, entries);
  return graph;
}
