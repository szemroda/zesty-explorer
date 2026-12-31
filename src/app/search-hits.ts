import type { CollectionNode, CollectionSchema, ContentItem } from '../domain';
import {
  searchHitFinder,
  searchPhrases,
  type ExplorerGraph,
  type SearchHit,
} from '../explorer-core';
import { flattenCollectionNodes, type LoadedView } from './load-view';

/**
 * Returns what lists the fields where an item holds the words searched in `node`'s table, e.g.
 * `Title, Authors › Bio`. Undefined while the table has no search.
 */
export function searchPlaces(
  node: CollectionNode,
  graph: ExplorerGraph,
  { schemas }: LoadedView,
  freeText: string,
): ((item: ContentItem) => string) | undefined {
  const phrases = searchPhrases(freeText);
  if (phrases.length === 0) return undefined;
  const finders = phrases.map((phrase) => searchHitFinder(graph, node.id, phrase));
  const nodeNames = new Map(flattenCollectionNodes(node).map(({ id, name }) => [id, name]));
  const placesOf = (hit: SearchHit) => {
    const path = hit.nodePath.map((nodeId) => nodeNames.get(nodeId));
    return fieldLabels(schemas.get(hit.nodePath.at(-1) ?? node.id), hit).map((label) =>
      [...path, label].join(' › '),
    );
  };
  return (item) => {
    const hits = finders.flatMap((find) => find(item.id) ?? []);
    return [...new Set(hits.flatMap(placesOf))].join(', ');
  };
}

// In the schema's order; fields the schema lacks go by their name.
function fieldLabels(
  schema: CollectionSchema | undefined,
  { fieldNames }: SearchHit,
): readonly string[] {
  if (fieldNames.length === 0) return ['ZUID'];
  const known = (schema?.fields ?? []).filter(({ name }) => fieldNames.includes(name));
  const unknown = fieldNames.filter((name) => !known.some((field) => field.name === name));
  return [...known.map(({ label }) => label), ...unknown];
}
