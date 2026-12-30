import type { ReactNode } from 'react';
import type {
  CollectionNode,
  CollectionNodeId,
  CollectionSchema,
  ContentScope,
  ContentState,
  ItemZuid,
  ViewFilter,
} from '../../domain';
import { relatedItemsAlong, type ExplorerGraph } from '../../explorer-core';
import {
  filterFields,
  isSearchFilter,
  searchFilter,
  withPublicationField,
  withSearchField,
  type FilterFields,
} from '../filter-fields';
import { loadedSnapshot, type LoadedView } from '../load-view';
import { AddFilterButton, FilterChip, FilterChipRow, type FilterListContext } from './FilterEditor';

type Schemas = ReadonlyMap<CollectionNodeId, CollectionSchema>;

type FieldsByState = ReadonlyMap<ContentState, FilterFields>;

const fieldsBySchemas = new WeakMap<Schemas, WeakMap<CollectionNode, FieldsByState>>();

// Every expanded row renders a table per child node, so each node's fields are built once.
function cachedFilterFields(
  node: CollectionNode,
  schemas: Schemas,
  contentState: ContentState,
): FilterFields {
  const byNode = fieldsBySchemas.get(schemas) ?? new WeakMap<CollectionNode, FieldsByState>();
  const cached = byNode.get(node)?.get(contentState);
  if (cached) return cached;
  const fields = withSearchField(
    withPublicationField(filterFields(node, schemas), node, contentState),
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
  /** Accessible name of the toolbar button, e.g. `Add view filter`. */
  readonly addLabel: string;
  /** The collection node whose rows the filters keep, used in the related-items hint. */
  readonly subject: string;
  /** Leads the chip row, e.g. `View filters`. */
  readonly heading: string;
  /** Says at the top of the editor what these filters affect, e.g. in a nested table. */
  readonly hint?: string;
  readonly loadedView: LoadedView;
  readonly contentScope: ContentScope;
  readonly graph: ExplorerGraph;
  /** The table's rows before its own filters; option counts cover these and their related items. */
  readonly itemIds: readonly ItemZuid[];
  /** The table's free-text search, which the controls edit as the field "Any field". */
  readonly freeText: string;
  readonly filters: readonly ViewFilter[];
  /** Sets the search and the filters together, so one update doesn't undo the other. */
  readonly onChange: (freeText: string, filters: readonly ViewFilter[]) => void;
}

export interface TableFilterControls {
  /** Opens an empty filter editor from the table toolbar. */
  readonly toolbarButton: ReactNode;
  /** The search and every filter, as chips; null while there are none. */
  readonly chipRow: ReactNode;
}

/** The toolbar button and chip row of one table, both editing its search and `filters`. */
export function tableFilterControls(options: TableFilterOptions): TableFilterControls {
  const { node, label, subject, hint, loadedView, contentScope, graph, itemIds, filters } = options;
  const { freeText, onChange } = options;
  // The editor and the chips see the search as the first filter; writes split it back out.
  const currentSearch = freeText.trim() ? searchFilter(freeText) : undefined;
  const context: FilterListContext = {
    label,
    subject,
    root: options.root,
    hint,
    fields: cachedFilterFields(node, loadedView.schemas, contentScope.state),
    itemsFor: (field) => {
      const snapshot = loadedSnapshot(field.node, loadedView, contentScope);
      if (!snapshot) return undefined;
      return relatedItemsAlong(graph, itemIds, field.nodePath).flatMap((id) => {
        const item = snapshot.itemsById.get(id);
        return item ? [item] : [];
      });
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

  return {
    toolbarButton: <AddFilterButton {...context} addLabel={options.addLabel} />,
    chipRow:
      context.filters.length > 0 ? (
        <FilterChipRow heading={options.heading} onClearAll={() => context.onChange([])}>
          {context.filters.map((filter) => (
            <FilterChip key={filter.id} {...context} filter={filter} />
          ))}
        </FilterChipRow>
      ) : null,
  };
}
