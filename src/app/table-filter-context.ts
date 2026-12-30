import type {
  CollectionNode,
  CollectionNodeId,
  CollectionSchema,
  ContentScope,
  ContentState,
  ItemZuid,
  ViewFilter,
} from '../domain';
import { filterNodeItemIds, relatedItemsAlong, type ExplorerGraph } from '../explorer-core';
import {
  filterFields,
  isSearchFilter,
  optionCounts,
  searchFilter,
  withPublicationField,
  withSearchField,
  type FilterFields,
} from './filter-fields';
import { loadedSnapshot, type LoadedView } from './load-view';
import type { FilterListContext } from './components/FilterEditor';

type Schemas = ReadonlyMap<CollectionNodeId, CollectionSchema>;

type FieldsByState = ReadonlyMap<ContentState, FilterFields>;

const fieldsBySchemas = new WeakMap<Schemas, WeakMap<CollectionNode, FieldsByState>>();

// Every expanded row renders a table per child node, so each node's fields are built once.
function cachedFilterFields(
  node: CollectionNode,
  { schemas, schemaErrors }: LoadedView,
  contentState: ContentState,
): FilterFields {
  const byNode = fieldsBySchemas.get(schemas) ?? new WeakMap<CollectionNode, FieldsByState>();
  const cached = byNode.get(node)?.get(contentState);
  if (cached) return cached;
  const fields = withSearchField(
    withPublicationField(filterFields(node, schemas, schemaErrors), node, contentState),
    node,
  );
  byNode.set(node, new Map([...(byNode.get(node) ?? []), [contentState, fields]]));
  fieldsBySchemas.set(schemas, byNode);
  return fields;
}

export interface TableFilterOptions {
  readonly node: CollectionNode;
  /** The view's root collection, whose tree holds the items that relationship fields name. */
  readonly root: CollectionNode;
  /** Names the editor for assistive technology, e.g. `View filter`. */
  readonly label: string;
  /** The collection node whose rows the filters keep, used in the related-items hint. */
  readonly subject: string;
  /** Says at the top of the editor what these filters affect, e.g. in a nested table. */
  readonly hint?: string;
  readonly loadedView: LoadedView;
  readonly contentScope: ContentScope;
  readonly graph: ExplorerGraph;
  /** The table's rows before its search and filters, which option counts start from. */
  readonly itemIds: readonly ItemZuid[];
  /** The table's free-text search, which the controls edit as the field "Any field". */
  readonly freeText: string;
  readonly filters: readonly ViewFilter[];
  /** Sets the search and the filters together, so one update doesn't undo the other. */
  readonly onChange: (freeText: string, filters: readonly ViewFilter[]) => void;
}

/** The search and filters of one table, as its Filter button and chips read and edit them. */
export function tableFilterContext(options: TableFilterOptions): FilterListContext {
  const { node, loadedView, contentScope, graph, itemIds, filters, freeText, onChange } = options;
  // The editor and the chips see the search as the first filter; writes split it back out.
  const currentSearch = freeText.trim() ? searchFilter(freeText) : undefined;
  return {
    label: options.label,
    subject: options.subject,
    root: options.root,
    hint: options.hint,
    fields: cachedFilterFields(node, loadedView, contentScope.state),
    countOptions: (field, edited) => {
      const snapshot = loadedSnapshot(field.node, loadedView, contentScope);
      if (!snapshot) return undefined;
      const others = filters.filter(({ id }) => id !== edited?.id);
      const rowIds = filterNodeItemIds(graph, node.id, itemIds, others, freeText);
      const rows = rowIds.map((rowId) =>
        relatedItemsAlong(graph, [rowId], field.nodePath).flatMap(
          (id) => snapshot.itemsById.get(id) ?? [],
        ),
      );
      return {
        byOption: optionCounts(field.field, rows),
        rows: rows.length,
        narrowed: others.length > 0 || freeText.trim() !== '',
      };
    },
    filters: currentSearch ? [currentSearch, ...filters] : filters,
    onChange: (next) => {
      // A search added while one exists comes last and replaces it.
      const nextSearch = next.filter(isSearchFilter).at(-1);
      onChange(
        typeof nextSearch?.value === 'string' ? nextSearch.value : '',
        next.filter((filter) => !isSearchFilter(filter)),
      );
    },
  };
}
