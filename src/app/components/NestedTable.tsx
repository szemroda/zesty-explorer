import {
  type ColumnSizingState,
  type ColumnVisibilityState,
  type PaginationState,
  type SortingState,
} from '@tanstack/react-table';
import { useRef, useState } from 'react';
import type {
  CollectionNode,
  CollectionNodeId,
  CollectionSchema,
  CollectionSnapshot,
  ContentItem,
  ContentScope,
  ItemZuid,
  NodePresentation,
  SortState,
  ViewFilter,
} from '../../domain';
import {
  filterNodeItemIds,
  scalarFieldPaths,
  sortItemIds,
  type SortValue,
  validateRelationshipPaths,
  type ExplorerGraph,
} from '../../explorer-core';
import { snapshotQueryKey } from '../../zesty-api';
import {
  contentActionColumnWidth,
  pinnedColumnIds,
  createContentTableColumns,
  useContentTable,
} from '../content-table-model';
import { uncertainCountNote, type FilterReads } from '../collections-read';
import { loadedItemsById, loadedSnapshot, namedSortValue, type LoadedView } from '../load-view';
import { describeExplorerError } from '../error-message';
import {
  columnIdForSort,
  contentItemColumns,
  hiddenColumnIds,
  cellText,
  sortForColumn,
  visibleColumnIds,
  statusColumnId,
} from '../content-item-presentation';
import { tableFilterContext } from '../table-filter-context';
import { CellValue } from './CellValue';
import type { NamesOffer } from './ColumnMenu';
import { ContentColumnsMenu } from './ContentColumnsMenu';
import { ContentTableGrid, HiddenSortNote } from './ContentTable';
import { cn, shownCount } from '../lib/utils';
import { ErrorTechnicalDetails } from './ErrorTechnicalDetails';
import { AddFilterButton, FilterChipRow, SearchButton } from './FilterEditor';
import { PublicationStatusCell, PublicationStatusNotice } from './PublicationStatusCell';
import { NestedTableExport } from './TableExport';
import { TableSkeleton } from './TableSkeleton';
import { UncertainResults } from './UncertainResults';
import { Button } from './ui/button';

export interface SharedNodeTableState {
  readonly freeText: string;
  readonly filters: readonly ViewFilter[];
  readonly sort: SortState;
  readonly hiddenColumns: ReadonlySet<string>;
  readonly columnWidths: Readonly<Record<string, number>>;
  readonly pinnedColumns: readonly string[];
}

interface NestedTableProps {
  readonly node: CollectionNode;
  readonly parentNode: CollectionNode;
  readonly parentItemId: ItemZuid;
  readonly graph: ExplorerGraph;
  readonly loadedView: LoadedView;
  readonly contentScope: ContentScope;
  readonly nodeStates: ReadonlyMap<CollectionNodeId, SharedNodeTableState>;
  readonly updateNodeState: (nodeId: CollectionNodeId, state: SharedNodeTableState) => void;
  readonly onPresentationChange: (nodeId: CollectionNodeId, presentation: NodePresentation) => void;
  /** Offers the names behind the ZUIDs of a relationship field of a node's collection. */
  readonly namesOffer: (nodeId: CollectionNodeId, fieldName: string) => NamesOffer | undefined;
  readonly onOpenDetails: (item: ContentItem, trigger: HTMLElement) => void;
  readonly onRetry: () => Promise<void>;
  /** The view's root, which the filter editor names as unaffected by table filters. */
  readonly root: CollectionNode;
  /** Root items that match the view's search and filters, in table order. */
  readonly rootItems: readonly ContentItem[];
  /** The collections the view's search and filters read to choose `rootItems`. */
  readonly rootFilterReads: FilterReads;
}

type ContentItemColumns = ReturnType<typeof contentItemColumns>;

const emptyColumns: ContentItemColumns = [];
const columnsWithoutSnapshot = new WeakMap<CollectionSchema, ContentItemColumns>();
const columnsBySnapshot = new WeakMap<
  CollectionSnapshot,
  WeakMap<CollectionSchema, ContentItemColumns>
>();
const pathsWithoutSnapshot = new WeakMap<CollectionSchema, readonly string[]>();
const pathsBySnapshot = new WeakMap<
  CollectionSnapshot,
  WeakMap<CollectionSchema, readonly string[]>
>();

function cachedContentItemColumns(
  schema: CollectionSchema,
  snapshot?: CollectionSnapshot,
): ContentItemColumns {
  if (!snapshot) {
    const cached = columnsWithoutSnapshot.get(schema);
    if (cached) return cached;
    const columns = contentItemColumns(schema, []);
    columnsWithoutSnapshot.set(schema, columns);
    return columns;
  }

  const bySchema = columnsBySnapshot.get(snapshot) ?? new WeakMap();
  const cached = bySchema.get(schema);
  if (cached) return cached;
  const columns = contentItemColumns(schema, snapshot.items);
  bySchema.set(schema, columns);
  columnsBySnapshot.set(snapshot, bySchema);
  return columns;
}

function cachedScalarFieldPaths(
  schema: CollectionSchema,
  snapshot?: CollectionSnapshot,
): readonly string[] {
  if (!snapshot) {
    const cached = pathsWithoutSnapshot.get(schema);
    if (cached) return cached;
    const paths = scalarFieldPaths(schema);
    pathsWithoutSnapshot.set(schema, paths);
    return paths;
  }

  const bySchema = pathsBySnapshot.get(snapshot) ?? new WeakMap();
  const cached = bySchema.get(schema);
  if (cached) return cached;
  const paths = scalarFieldPaths(schema, snapshot);
  bySchema.set(schema, paths);
  pathsBySnapshot.set(snapshot, bySchema);
  return paths;
}

interface SortedIdsInput {
  readonly snapshot: CollectionSnapshot | undefined;
  readonly graph: ExplorerGraph;
  readonly nodeId: CollectionNodeId;
  readonly parentItemId: ItemZuid;
  readonly filters: readonly ViewFilter[];
  readonly freeText: string;
  readonly sort: SortState;
  /** Set when the sort column holds relationships, to order them by name. */
  readonly valueOf: SortValue | undefined;
}

function createSortedIdsMemo() {
  let previousInput: SortedIdsInput | undefined;
  let previousResult: readonly ItemZuid[] = [];

  return (input: SortedIdsInput): readonly ItemZuid[] => {
    if (
      previousInput !== undefined &&
      previousInput.snapshot === input.snapshot &&
      previousInput.graph === input.graph &&
      previousInput.nodeId === input.nodeId &&
      previousInput.parentItemId === input.parentItemId &&
      previousInput.filters === input.filters &&
      previousInput.freeText === input.freeText &&
      previousInput.sort === input.sort &&
      previousInput.valueOf === input.valueOf
    ) {
      return previousResult;
    }

    previousInput = input;
    if (!input.snapshot) {
      previousResult = [];
      return previousResult;
    }

    const related = input.graph.relatedItemIds(input.nodeId, input.parentItemId);
    const filtered = filterNodeItemIds(
      input.graph,
      input.nodeId,
      related,
      input.filters,
      input.freeText,
    );
    previousResult = sortItemIds(input.snapshot, filtered, input.sort, input.valueOf);
    return previousResult;
  };
}

function createItemsMemo() {
  let previousSnapshot: CollectionSnapshot | undefined;
  let previousIds: readonly ItemZuid[] | undefined;
  let previousResult: readonly ContentItem[] = [];

  return (
    snapshot: CollectionSnapshot | undefined,
    itemIds: readonly ItemZuid[],
  ): readonly ContentItem[] => {
    if (snapshot === previousSnapshot && itemIds === previousIds) return previousResult;

    previousSnapshot = snapshot;
    previousIds = itemIds;
    previousResult = itemIds.flatMap((itemId) => {
      const item = snapshot?.itemsById.get(itemId);
      return item ? [item] : [];
    });
    return previousResult;
  };
}

function stateFor(
  node: CollectionNode,
  states: ReadonlyMap<CollectionNodeId, SharedNodeTableState>,
  columns: ReturnType<typeof contentItemColumns>,
): SharedNodeTableState {
  return (
    states.get(node.id) ?? {
      freeText: node.presentation.freeText,
      filters: node.presentation.filters,
      sort: node.presentation.sort,
      hiddenColumns: hiddenColumnIds(
        columns,
        node.presentation.visibleColumns,
        node.presentation.statusColumnHidden,
      ),
      columnWidths: node.presentation.columnWidths,
      pinnedColumns: pinnedColumnIds(node.presentation.pinnedColumns, columns),
    }
  );
}

export function NestedTable(props: NestedTableProps) {
  // Holds focus from Retry on, while the message with the button gives way to the loaded table.
  const frame = useRef<HTMLDivElement>(null);
  const { onRetry } = props;
  return (
    <div ref={frame} tabIndex={-1} className="min-w-0 rounded-lg">
      <NestedTableContent
        {...props}
        onRetry={() => {
          frame.current?.focus({ preventScroll: true });
          return onRetry();
        }}
      />
    </div>
  );
}

function NestedTableContent(props: NestedTableProps) {
  const {
    node,
    parentNode,
    parentItemId,
    graph,
    loadedView,
    contentScope,
    nodeStates,
    updateNodeState,
    onPresentationChange,
    namesOffer,
    onOpenDetails,
    onRetry,
    root,
    rootItems,
    rootFilterReads,
  } = props;
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 25 });
  const [deriveSortedIds] = useState(createSortedIdsMemo);
  const [deriveItems] = useState(createItemsMemo);
  const filterButton = useRef<HTMLButtonElement>(null);
  // Every table of this node shares its filters, so only the one they changed in announces them.
  const [announcesResults, setAnnouncesResults] = useState(false);
  const state = loadedView.snapshots.snapshots.get(snapshotQueryKey(node.reference, contentScope));
  const schema = loadedView.schemas.get(node.id);
  const parentSchema = loadedView.schemas.get(parentNode.id);
  const parentSnapshot = loadedSnapshot(parentNode, loadedView, contentScope);
  const childSnapshot = loadedSnapshot(node, loadedView, contentScope);
  const columns = schema ? cachedContentItemColumns(schema, childSnapshot) : emptyColumns;
  const sharedState = stateFor(node, nodeStates, columns);
  const relationshipIsStale = Boolean(
    !node.relationship ||
    !parentSchema ||
    !schema ||
    !validateRelationshipPaths(
      node.relationship,
      cachedScalarFieldPaths(parentSchema, parentSnapshot),
      cachedScalarFieldPaths(schema, childSnapshot),
    ).valid,
  );

  const sortedIds = deriveSortedIds({
    snapshot: childSnapshot,
    graph,
    nodeId: node.id,
    parentItemId,
    filters: sharedState.filters,
    freeText: sharedState.freeText,
    sort: sharedState.sort,
    valueOf: columns.some(
      (column) =>
        column.id === columnIdForSort(sharedState.sort) &&
        column.kind === 'value' &&
        column.relationship,
    )
      ? namedSortValue(loadedView)
      : undefined,
  });

  const items = deriveItems(childSnapshot, sortedIds);
  // Before this table's search and filters, for "2 of 5" and to tell "none" from "none match".
  const relatedCount = graph.relatedItemIds(node.id, parentItemId).length;
  const hasManagerLink = node.reference.area !== 'other';
  const canExpand = node.children.length > 0;
  const actionColumnWidth = contentActionColumnWidth(canExpand, hasManagerLink);
  const tableColumns = createContentTableColumns({
    definitions: columns,
    actionColumnWidth,
    renderValue: (value, column) => (
      <CellValue
        value={value}
        richText={column.richText}
        text={cellText(column, value, () => loadedItemsById(loadedView))}
      />
    ),
    renderStatus: (item) => (
      <PublicationStatusCell item={item} reference={{ ...node.reference, itemZuid: item.id }} />
    ),
  });
  const sorting: SortingState = [
    {
      id: columnIdForSort(sharedState.sort),
      desc: sharedState.sort.direction === 'desc',
    },
  ];
  const columnSizing: ColumnSizingState = sharedState.columnWidths;
  const columnVisibility: ColumnVisibilityState = Object.fromEntries(
    columns.map((column) => [column.id, !sharedState.hiddenColumns.has(column.id)]),
  );
  const table = useContentTable({
    data: items,
    columns: tableColumns,
    sorting,
    columnSizing,
    columnVisibility,
    pagination,
    pinnedColumns: sharedState.pinnedColumns,
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater;
      const active = next[0];
      if (!active) return;
      updateSharedState({
        ...sharedState,
        sort: sortForColumn(active.id, active.desc ? 'desc' : 'asc'),
      });
      setPagination((current) => ({ ...current, pageIndex: 0 }));
    },
    onColumnSizingChange: (columnWidths) => updateSharedState({ ...sharedState, columnWidths }),
    onColumnVisibilityChange: (updater) => {
      const next = typeof updater === 'function' ? updater(columnVisibility) : updater;
      updateSharedState({
        ...sharedState,
        hiddenColumns: new Set(
          columns.filter((column) => next[column.id] === false).map((column) => column.id),
        ),
      });
    },
    onPaginationChange: setPagination,
    onPinnedColumnsChange: (pinnedColumns) => updateSharedState({ ...sharedState, pinnedColumns }),
  });

  if (!state) {
    const namedByParent =
      node.relationship?.kind === 'native' && node.relationship.fieldSide === 'parent';
    return (
      <div className="overflow-hidden rounded-lg border border-divider-emphasis bg-surface-nested">
        <div
          className="flex min-h-12 items-center gap-1 border-b border-border bg-surface-control px-3.5 text-xs"
          aria-hidden="true"
        >
          <strong>{node.name}</strong>
          <span className="text-muted-foreground">· loading…</span>
        </div>
        {/* A field of the parent item usually names a single related item. */}
        <TableSkeleton label={`Loading ${node.name}`} rows={namedByParent ? 1 : 3} />
      </div>
    );
  }
  if (state.status === 'failed' || !schema) {
    const failure = state.status === 'failed' ? state.error : loadedView.schemaErrors.get(node.id);
    const message = failure ? describeExplorerError(failure, window.location.origin) : undefined;
    return (
      <div
        className="m-0 flex items-start justify-between gap-4 p-4.5 text-xs text-destructive"
        role="alert"
      >
        <div className="min-w-0">
          <span>
            {node.name}: {message?.message ?? 'The collection schema could not load.'}{' '}
            {message?.recovery}
          </span>
          {failure ? <ErrorTechnicalDetails error={failure} /> : null}
        </div>
        <Button variant="outline" onClick={() => void onRetry()}>
          Retry
        </Button>
      </div>
    );
  }

  const noun = contentScope.state === 'published' ? 'published related' : 'related';
  // Nothing to browse and nothing hidden, so the table is a single line.
  const nothingRelated =
    relatedCount === 0 &&
    state.status === 'complete' &&
    !relationshipIsStale &&
    sharedState.filters.length === 0 &&
    sharedState.freeText.trim() === '';

  const filterContext = tableFilterContext({
    node,
    root,
    label: `${node.name} table filter`,
    subject: node.name,
    hint: `Filters ${node.name} rows in every ${node.name} table; all ${root.name} items stay. To keep only ${root.name} items with a matching ${node.name} item, use Filter on the ${root.name} table.`,
    loadedView,
    contentScope,
    graph,
    itemIds: graph.relatedItemIds(node.id, parentItemId),
    freeText: sharedState.freeText,
    filters: sharedState.filters,
    onChange: (freeText, filters) => {
      setAnnouncesResults(true);
      updateSharedState({ ...sharedState, freeText, filters });
      setPagination((current) => ({ ...current, pageIndex: 0 }));
    },
  });

  const { missingData } = filterContext;
  const resultCount = [
    shownCount(items.length, relatedCount, 'related item', 'related items'),
    ...(missingData ? [uncertainCountNote(missingData)] : []),
  ].join(' · ');

  function clearFilters() {
    filterButton.current?.focus();
    filterContext.onChange([]);
  }

  function updateSharedState(next: SharedNodeTableState) {
    updateNodeState(node.id, next);
    onPresentationChange(node.id, {
      freeText: next.freeText,
      filters: next.filters,
      sort: next.sort,
      visibleColumns: visibleColumnIds(
        columns,
        Object.fromEntries(
          columns.map((column) => [column.id, !next.hiddenColumns.has(column.id)]),
        ),
      ),
      statusColumnHidden: next.hiddenColumns.has(statusColumnId),
      columnWidths: next.columnWidths,
      pinnedColumns: next.pinnedColumns,
    });
  }

  return (
    <section
      className="relative min-w-0 overflow-visible rounded-lg border border-divider-emphasis bg-surface-nested"
      aria-label={`${node.name} related items`}
    >
      <div
        className={cn(
          'flex items-center justify-between gap-4 bg-surface-control px-2.5 pl-3.5 max-lg:items-start max-lg:flex-col',
          nothingRelated
            ? 'min-h-10 rounded-lg py-1'
            : 'min-h-12 rounded-t-lg border-b border-border py-2',
        )}
      >
        <div className="min-w-28 text-xs">
          <strong>{node.name}</strong>
          {nothingRelated ? (
            <span className="text-muted-foreground"> · no {noun} items</span>
          ) : (
            <span className="mt-0.5 block text-muted-foreground">
              <span>{resultCount}</span>
              <HiddenSortNote table={table} columns={columns} />
            </span>
          )}
          <span className="sr-only" role="status">
            {announcesResults ? `${node.name}, ${resultCount}` : ''}
          </span>
        </div>
        <div className="flex items-center gap-2 max-lg:w-full">
          <SearchButton {...filterContext} searchLabel={`Search ${node.name}`} />
          <AddFilterButton
            {...filterContext}
            addLabel={`Add ${node.name} filter`}
            buttonRef={filterButton}
          />
          <ContentColumnsMenu
            table={table}
            columns={columns}
            label={`Choose ${node.name} columns`}
          />
          <NestedTableExport
            view={{ graph, loadedView, scope: contentScope }}
            root={root}
            node={node}
            parentNode={parentNode}
            parentItem={parentSnapshot?.itemsById.get(parentItemId)}
            items={items}
            rootItems={rootItems}
            rootFilterReads={rootFilterReads}
            columns={columns}
            columnVisibility={columnVisibility}
            pinnedColumns={sharedState.pinnedColumns}
          />
        </div>
      </div>
      <FilterChipRow {...filterContext} heading="Table filters" filterButton={filterButton} />
      {state.status === 'partial' ? (
        <p
          className="m-0 border-b border-warning-border bg-warning px-3.5 py-2 text-xs text-warning-foreground"
          role="status"
        >
          {node.name} loaded only in part because of the item limit, so items may be missing.
        </p>
      ) : null}
      {relationshipIsStale ? (
        <p
          className="m-0 border-b border-stale-border bg-stale px-3.5 py-2 text-xs text-stale-foreground"
          role="status"
        >
          This relationship uses a field path that is no longer in the collection schema. Edit the
          relationship to repair it.
        </p>
      ) : null}
      {nothingRelated ||
      sharedState.hiddenColumns.has(statusColumnId) ||
      graph.failedPublications.has(node.reference.modelZuid) ? null : (
        <PublicationStatusNotice
          name={node.name}
          reference={node.reference}
          finalFocus={filterButton}
        />
      )}
      {nothingRelated ? null : (
        <ContentTableGrid
          table={table}
          columns={columns}
          label={node.name}
          reference={node.reference}
          canExpand={canExpand}
          search={{ node, graph, loadedView, freeText: sharedState.freeText }}
          filterContext={filterContext}
          namesOffer={(columnId) => namesOffer(node.id, columnId)}
          onOpenDetails={onOpenDetails}
          itemCount={items.length}
          emptyContent={
            missingData && relatedCount > 0 ? (
              <UncertainResults
                missing={missingData}
                clearLabel="Clear filters"
                onClear={clearFilters}
                onRetry={onRetry}
                finalFocus={filterButton}
                className="items-start p-4.5 text-xs"
              />
            ) : (
              <div className="flex flex-col items-start gap-2 p-4.5 text-xs text-muted-foreground">
                <p className="m-0">
                  {relatedCount > 0
                    ? 'No related items match these filters.'
                    : `This item has no ${noun} ${node.name}.`}
                </p>
                {relatedCount > 0 ? (
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : null}
              </div>
            )
          }
          renderExpandedRow={(item) => (
            <div className="grid gap-2.5 border-l-3 border-accent/30 py-3 pr-3 pl-4.5">
              {node.children.map((child) => (
                <NestedTable
                  key={child.id}
                  {...props}
                  node={child}
                  parentNode={node}
                  parentItemId={item.id}
                />
              ))}
            </div>
          )}
        />
      )}
    </section>
  );
}
