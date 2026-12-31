import type { CollectionNode, CollectionNodeId, CollectionSchema, ContentItem } from '../domain';
import {
  normalizedText,
  searchHitFinder,
  searchPhrases,
  type ExplorerGraph,
  type SearchHit,
} from '../explorer-core';
import { cellText, formatContentValue, type ContentItemColumn } from './content-item-presentation';
import { flattenCollectionNodes, loadedItemsById, type LoadedView } from './load-view';

/** A table's search, and what tells where its rows hold the words. */
export interface TableSearch {
  readonly node: CollectionNode;
  readonly graph: ExplorerGraph;
  readonly loadedView: LoadedView;
  readonly freeText: string;
}

/** A column on show and how many pixels of its width are in sight before any scrolling. */
export interface ShownColumn {
  readonly column: ContentItemColumn;
  readonly width: number;
}

// What a cell keeps free beside its text, the most its text takes, and about what a letter takes
// at its text size.
const cellPadding = 24;
const longestText = 440;
const letterWidth = 6.2;

/** Whether the cell shows the phrase, rather than cutting its text off before it. */
function showsPhrase(
  { column, width }: ShownColumn,
  { item, fieldNames }: SearchHit,
  phrase: string,
  loadedView: LoadedView,
): boolean {
  if (column.kind !== 'value') return false;
  // The search was for the item's own ZUID.
  if (fieldNames.length === 0) return column.id === '$id';
  if (!fieldNames.includes(column.id)) return false;
  const value = column.read(item);
  const text = cellText(column, value, () => loadedItemsById(loadedView));
  const shown = normalizedText(text ?? formatContentValue(value));
  const start = shown.indexOf(phrase);
  return (
    start >= 0 &&
    (start + phrase.length) * letterWidth <= Math.min(width - cellPadding, longestText)
  );
}

/**
 * Returns what names the place of the first searched word that an item's row doesn't show, e.g.
 * `Body` or `Authors › Bio`, or undefined when the row shows every word.
 */
export function unseenSearchHits(
  { node, graph, loadedView, freeText }: TableSearch,
  shownColumns: readonly ShownColumn[],
): (item: ContentItem) => string | undefined {
  const finders = searchPhrases(freeText).map(
    (phrase) => [phrase, searchHitFinder(graph, node.id, phrase)] as const,
  );
  const nodeNames = new Map(flattenCollectionNodes(node).map(({ id, name }) => [id, name]));
  return (item) => {
    for (const [phrase, find] of finders) {
      const hit = find(item.id);
      if (!hit) continue;
      const shown =
        hit.nodePath.length === 0 &&
        shownColumns.some((column) => showsPhrase(column, hit, phrase, loadedView));
      if (shown) continue;
      const owner = hit.nodePath.at(-1) ?? node.id;
      return [
        ...hit.nodePath.map((nodeId) => nodeNames.get(nodeId)),
        fieldLabel(loadedView.schemas, owner, hit),
      ].join(' › ');
    }
    return undefined;
  };
}

// The first field in the schema's order; fields the schema lacks go by their name.
function fieldLabel(
  schemas: ReadonlyMap<CollectionNodeId, CollectionSchema>,
  nodeId: CollectionNodeId,
  { fieldNames }: SearchHit,
): string {
  if (fieldNames.length === 0) return 'ZUID';
  const field = schemas.get(nodeId)?.fields.find(({ name }) => fieldNames.includes(name));
  return field?.label ?? fieldNames[0]!;
}
