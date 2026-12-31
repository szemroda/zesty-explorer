import type {
  CollectionNode,
  CollectionNodeId,
  CollectionSchema,
  ContentScope,
  ViewFilter,
} from '../domain';
import { isPublicationFilter, type ExplorerGraph } from '../explorer-core';
import { lacksRelatedNames } from './filter-fields';
import {
  flattenCollectionNodes,
  nodesByLoadState,
  type LoadedView,
  type NodesByLoadState,
} from './load-view';
import { listNames } from './lib/utils';

type Schemas = ReadonlyMap<CollectionNodeId, Pick<CollectionSchema, 'fields'>>;

/** A table whose search and filters are asked about: its node, and the view's root above it. */
export interface FilteredTable {
  readonly node: CollectionNode;
  readonly root: CollectionNode;
  readonly schemas: Schemas;
}

/**
 * The collections, other than its own, that a table's search and filters read, to test their items
 * or to name them. While one is missing, the table can't tell which of its items match.
 */
export function collectionsRead(
  { node, root, schemas }: FilteredTable,
  filters: readonly ViewFilter[],
  freeText: string,
): readonly CollectionNode[] {
  const read = new Set<CollectionNode>();
  const viewNodes = flattenCollectionNodes(root);

  // Relationship fields match by name, which the related collection holds.
  function readNames(owner: CollectionNode, fieldName?: string) {
    for (const { name, kind, relatedModelZuid } of schemas.get(owner.id)?.fields ?? []) {
      if (kind !== 'relationship' || (fieldName !== undefined && name !== fieldName)) continue;
      const naming = viewNodes.find(({ reference }) => reference.modelZuid === relatedModelZuid);
      if (naming) read.add(naming);
    }
  }

  if (freeText.trim() !== '') {
    for (const searched of flattenCollectionNodes(node)) {
      read.add(searched);
      readNames(searched);
    }
  }
  for (const { nodePath, fieldPath, operator } of filters) {
    let tested: CollectionNode | undefined = node;
    for (const id of nodePath) {
      tested = tested?.children.find((child) => child.id === id);
      if (tested) read.add(tested);
    }
    if (!tested) continue;
    if (operator === 'one-of-or-below') {
      flattenCollectionNodes(tested).forEach((below) => read.add(below));
    } else if (operator !== 'is-empty' && operator !== 'is-not-empty') {
      readNames(tested, fieldPath[0]);
    }
  }
  read.delete(node);
  return [...read];
}

/**
 * The collections, a table's own included, whose items' publication state its filters test. "Or
 * below" tests every collection under the filtered one.
 */
export function publicationsRead(
  node: CollectionNode,
  filters: readonly ViewFilter[],
): readonly CollectionNode[] {
  const read = filters.filter(isPublicationFilter).flatMap(({ nodePath, operator }) => {
    let tested: CollectionNode | undefined = node;
    for (const id of nodePath) tested = tested?.children.find((child) => child.id === id);
    if (!tested) return [];
    return operator === 'one-of-or-below' ? flattenCollectionNodes(tested) : [tested];
  });
  return [...new Set(read)];
}

/** What a table's search and filters read to choose its rows. */
export interface FilterReads {
  readonly collections: readonly CollectionNode[];
  /** Collections whose items' publication state is tested. */
  readonly publications: readonly CollectionNode[];
}

export const nothingRead: FilterReads = { collections: [], publications: [] };

/** The nodes among some whose publication state couldn't load. */
export function withoutPublications(
  nodes: readonly CollectionNode[],
  { failedPublications }: ExplorerGraph,
): readonly CollectionNode[] {
  return nodes.filter(({ reference }) => failedPublications.has(reference.modelZuid));
}

/** What a table's search and filters read that isn't all there, so its results may be wrong. */
export interface MissingData extends NodesByLoadState {
  /** Collections whose publication state couldn't load. */
  readonly publications: readonly CollectionNode[];
  /** The view is still finding the related collections that may name its items. */
  readonly finding: boolean;
}

export function missingData(
  table: { readonly node: CollectionNode; readonly root: CollectionNode },
  loadedView: LoadedView,
  scope: ContentScope,
  graph: ExplorerGraph,
  findingRelated: boolean,
  filters: readonly ViewFilter[],
  freeText: string,
): MissingData | undefined {
  const { schemas } = loadedView;
  const read = collectionsRead({ ...table, schemas }, filters, freeText);
  const states = nodesByLoadState(read, loadedView, scope);
  const readsUnfoundNames = filters.some(({ nodePath, fieldPath, operator }) => {
    if (operator === 'is-empty' || operator === 'is-not-empty') return false;
    const field = schemas.get(table.node.id)?.fields.find(({ name }) => name === fieldPath[0]);
    return nodePath.length === 0 && field !== undefined && lacksRelatedNames(field, table.root);
  });
  const finding = findingRelated && (freeText.trim() !== '' || readsUnfoundNames);
  const publications = withoutPublications(publicationsRead(table.node, filters), graph);
  const { loading, failed, partial } = states;
  const complete = [loading, failed, partial, publications].every((nodes) => nodes.length === 0);
  return complete && !finding ? undefined : { ...states, publications, finding };
}

/** Follows a table's result count while data that its search or filters read is missing. */
export function uncertainCountNote({ finding, loading }: MissingData): string {
  if (finding) return 'finding related collections…';
  if (loading.length > 0) return `loading ${listNames(loading)}…`;
  return 'results may be inaccurate';
}
