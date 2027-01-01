import { LoaderCircle } from 'lucide-react';
import {
  type ColumnSizingState,
  type ColumnVisibilityState,
  type PaginationState,
  type SortingState,
} from '@tanstack/react-table';
import { useEffect, useMemo, useRef, useState, type Ref, type RefObject } from 'react';
import type {
  CollectionNode,
  CollectionNodeId,
  CollectionReference,
  CollectionSchema,
  CollectionSnapshot,
  ContentItem,
  ContentScope,
  NodePresentation,
  ViewFilter,
} from '../../domain';
import {
  filterNodeItemIds,
  publicationStateOf,
  sortItemIds,
  type ExplorerGraph,
} from '../../explorer-core';
import { collectionsRead, publicationsRead, uncertainCountNote } from '../collections-read';
import type { Publications } from '../hooks/useViewPublications';
import { contentItemVersionNumber } from '../item-version-preview';
import type { CollectionLoadProgress } from '../../zesty-api';
import {
  contentActionColumnWidth,
  createContentTableColumns,
  hasPagination,
  paginationHeight,
  pinnedColumnIds,
  useContentTable,
} from '../content-table-model';
import {
  columnIdForSort,
  contentItemColumns,
  initialColumnVisibility,
  cellText,
  sortForColumn,
  visibleColumnIds,
} from '../content-item-presentation';
import {
  buildLoadedViewGraph,
  fieldsAwaitingNames,
  flattenCollectionNodes,
  loadedItemsById,
  namedSortValue,
  type LoadedView,
} from '../load-view';
import { tableFilterContext } from '../table-filter-context';
import { CellValue } from './CellValue';
import type { NamesOffer } from './ColumnMenu';
import { ContentColumnsMenu } from './ContentColumnsMenu';
import { ContentTableGrid, HiddenSortNote } from './ContentTable';
import { formatCount, plural, shownCount } from '../lib/utils';
import { AddFilterButton, FilterChipRow, SearchButton } from './FilterControls';
import { IncompleteViewNotice } from './IncompleteViewNotice';
import { NestedTable, type SharedNodeTableState } from './NestedTable';
import { RootTableExport } from './TableExport';
import { PublicationStatusCell, PublicationStatusNotice } from './PublicationStatusCell';
import { ScrollDockProvider } from './ScrollDock';
import { TableSkeleton } from './TableSkeleton';
import { UncertainResults } from './UncertainResults';
import { Button } from './ui/button';
import { Skeleton } from './ui/skeleton';

const panelClassName = 'min-w-0 rounded-xl border border-border bg-panel shadow-panel';
const headerClassName =
  'flex min-h-16 items-center justify-between gap-5 rounded-t-xl border-b border-border bg-surface-subtle px-3.5 py-3 pl-4.5 max-lg:items-start max-lg:flex-col';

// Stands in for RootTable, in the same panel and toolbar layout, while the root collection loads.
export function RootTableSkeleton({
  title,
  progress,
}: {
  readonly title: string;
  /** Shown once items arrive, because a large collection loads for a while. */
  readonly progress?: CollectionLoadProgress | undefined;
}) {
  return (
    <section className={`overflow-hidden ${panelClassName}`}>
      <div className={headerClassName}>
        <div className="grid gap-1.5">
          {/* The name is known before the items arrive, so the header shows it at once. The
              status below announces it; the real heading comes with the table. */}
          <p className="m-0 text-[17px] font-bold tracking-[-0.02em]" aria-hidden="true">
            {title}
          </p>
          {progress ? (
            <p className="m-0 text-xs text-muted-foreground tabular-nums">
              Loaded {formatCount(progress.loaded)} items
            </p>
          ) : (
            <Skeleton className="h-2.5 w-20" />
          )}
        </div>
        <div className="flex items-center gap-2 max-lg:w-full">
          {['w-24', 'w-18', 'w-24', 'w-20'].map((width, index) => (
            <Skeleton key={index} className={`h-8 ${width}`} />
          ))}
        </div>
      </div>
      <TableSkeleton label={`Loading ${title}`} rows={8} />
    </section>
  );
}

/** Floats over the previous items while the ones replacing them load. */
export function ReplacingItemsStatus({
  label,
  progress,
}: {
  readonly label: string;
  readonly progress?: CollectionLoadProgress | undefined;
}) {
  return (
    // No height of its own, so the items below stay where they are.
    <div className="sticky top-[84px] z-20 flex h-0 justify-center" role="status">
      <span className="flex h-9 items-center gap-2 rounded-full border border-border bg-popover px-4 text-sm whitespace-nowrap shadow-xl">
        <LoaderCircle
          size={14}
          className="text-primary motion-safe:animate-spin"
          aria-hidden="true"
        />
        {label}
        {progress ? (
          <span className="text-muted-foreground tabular-nums" aria-hidden="true">
            {formatCount(progress.loaded)}
          </span>
        ) : null}
      </span>
    </div>
  );
}

interface RootTableProps {
  /** The collection's display name, as the collection tree shows it. */
  readonly title: string;
  readonly schema: CollectionSchema;
  readonly snapshot: CollectionSnapshot;
  readonly reference: CollectionReference;
  readonly treeRoot: CollectionNode;
  readonly loadedView: LoadedView;
  readonly contentScope: ContentScope;
  /**
   * What the search or view filters need that is still loading, so the current results may be
   * wrong. The toolbar and chips stay usable while the results wait.
   */
  readonly waitingFor?: 'related collections' | 'publication status' | undefined;
  /** The related collections are still being found, before they join the tree. */
  readonly findingRelated: boolean;
  /** The version of an item live now; undefined until publication state is loaded or needed. */
  readonly publications?: Publications | undefined;
  readonly viewFilters?: readonly ViewFilter[];
  readonly onViewFiltersChange: (filters: readonly ViewFilter[]) => void;
  /** Offers the names behind the ZUIDs of a relationship field of the node's collection. */
  readonly namesOffer: (nodeId: CollectionNodeId, fieldName: string) => NamesOffer | undefined;
  readonly onOpenDetails: (item: ContentItem, trigger: HTMLElement) => void;
  /** Loads the related collections that failed again; settles once they have loaded or failed. */
  readonly onRetry: () => Promise<void>;
  readonly onPresentationChange: (nodeId: CollectionNodeId, presentation: NodePresentation) => void;
  /** Whether the table is on screen, not on a hidden tab. */
  readonly shown: boolean;
  /** The page's sticky header; table headers stick below it. */
  readonly pageHeader: RefObject<HTMLElement | null>;
  /** Receives the collection heading, which can take focus when the view opens. */
  readonly headingRef?: Ref<HTMLHeadingElement>;
}

export function RootTable({
  title,
  schema,
  snapshot,
  reference,
  treeRoot,
  loadedView,
  contentScope,
  waitingFor,
  findingRelated,
  publications,
  viewFilters = [],
  onViewFiltersChange,
  namesOffer,
  onOpenDetails,
  onRetry,
  onPresentationChange,
  shown,
  pageHeader,
  headingRef,
}: RootTableProps) {
  const [nodeStates, setNodeStates] = useState<ReadonlyMap<CollectionNodeId, SharedNodeTableState>>(
    new Map(),
  );
  const { freeText } = treeRoot.presentation;
  const resultsPending = waitingFor !== undefined;
  const filterButton = useRef<HTMLButtonElement>(null);
  const itemColumnDefinitions = useMemo(
    () => contentItemColumns(schema, snapshot.items),
    [schema, snapshot.items],
  );
  const [sorting, setSorting] = useState<SortingState>([
    {
      id: columnIdForSort(treeRoot.presentation.sort),
      desc: treeRoot.presentation.sort.direction === 'desc',
    },
  ]);
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>(
    treeRoot.presentation.columnWidths,
  );
  const [chosenVisibility, setChosenVisibility] = useState<ColumnVisibilityState>({});
  // Columns that appear with newly loaded items start as the view's columns say.
  const columnVisibility = useMemo(
    () => ({
      ...initialColumnVisibility(
        itemColumnDefinitions,
        treeRoot.presentation.visibleColumns,
        treeRoot.presentation.statusColumnHidden,
      ),
      ...chosenVisibility,
    }),
    [
      chosenVisibility,
      itemColumnDefinitions,
      treeRoot.presentation.statusColumnHidden,
      treeRoot.presentation.visibleColumns,
    ],
  );
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 100 });
  const [pinnedColumns, setPinnedColumns] = useState(() =>
    pinnedColumnIds(treeRoot.presentation.pinnedColumns, itemColumnDefinitions),
  );

  useEffect(() => {
    const active = sorting[0];
    const sort = sortForColumn(active?.id ?? '$modified', active?.desc === false ? 'asc' : 'desc');
    if (
      treeRoot.presentation.sort.direction === sort.direction &&
      treeRoot.presentation.sort.fieldPath.join('.') === sort.fieldPath.join('.')
    ) {
      return;
    }
    const timer = window.setTimeout(
      () =>
        onPresentationChange(treeRoot.id, {
          ...treeRoot.presentation,
          sort,
        }),
      300,
    );
    return () => window.clearTimeout(timer);
  }, [onPresentationChange, sorting, treeRoot.id, treeRoot.presentation]);

  // Stays the same graph while only the presentation changes, so a column resize filters nothing.
  const loadedGraph = buildLoadedViewGraph(treeRoot, loadedView, contentScope);
  const graph = useMemo((): ExplorerGraph => {
    if (!publications) return loadedGraph;
    const { failedModels, publishedVersion } = publications;
    return {
      ...loadedGraph,
      failedPublications: failedModels,
      publicationState: (item, nodeId) =>
        failedModels.has(loadedGraph.snapshot(nodeId).modelZuid)
          ? undefined
          : publicationStateOf(contentItemVersionNumber(item), publishedVersion(item.id)),
    };
  }, [loadedGraph, publications]);
  const allItemIds = useMemo(() => snapshot.items.map((item) => item.id), [snapshot.items]);
  // Filtering and sorting are memoized apart, so changing one doesn't repeat the other's work.
  const matching = useMemo(
    () => filterNodeItemIds(graph, treeRoot.id, allItemIds, viewFilters, freeText),
    [allItemIds, freeText, graph, treeRoot.id, viewFilters],
  );
  // Without a search or filters it is `allItemIds` itself, so related items that load change no rows.
  const matchingIds = useMemo(() => new Set(matching), [matching]);
  const activeSort = sorting[0];
  const sortsRelationship = itemColumnDefinitions.some(
    (column) => column.id === activeSort?.id && column.kind === 'value' && column.relationship,
  );
  const relationshipSortValue = sortsRelationship ? namedSortValue(loadedView) : undefined;
  const sortedIds = useMemo(
    () =>
      sortItemIds(
        snapshot,
        allItemIds,
        sortForColumn(activeSort?.id ?? '$modified', activeSort?.desc === false ? 'asc' : 'desc'),
        relationshipSortValue,
      ),
    [activeSort?.desc, activeSort?.id, allItemIds, relationshipSortValue, snapshot],
  );
  const filteredItems = useMemo(
    () =>
      sortedIds.flatMap((id) => {
        const item = matchingIds.has(id) ? snapshot.itemsById.get(id) : undefined;
        return item ? [item] : [];
      }),
    [matchingIds, snapshot.itemsById, sortedIds],
  );
  // The root collection's filters are the view filters.
  const filterContext = tableFilterContext({
    node: treeRoot,
    root: treeRoot,
    label: 'View filter',
    subject: treeRoot.name,
    loadedView,
    contentScope,
    graph,
    findingRelated,
    itemIds: allItemIds,
    freeText,
    filters: viewFilters,
    onChange: (text, filters) => {
      persistPresentation({ freeText: text });
      applyViewFilters(filters);
    },
  });
  const { missingData } = filterContext;
  const filterReads = {
    collections: collectionsRead(
      { node: treeRoot, root: treeRoot, schemas: loadedView.schemas },
      viewFilters,
      freeText,
    ),
    publications: publicationsRead(treeRoot, viewFilters),
  };
  const hasManagerLink = reference.area !== 'other';
  const canExpand = treeRoot.children.length > 0;
  const actionColumnWidth = contentActionColumnWidth(canExpand, hasManagerLink);

  const awaitingNames = useMemo(
    () => fieldsAwaitingNames(treeRoot.children, loadedView, contentScope),
    [contentScope, loadedView, treeRoot.children],
  );
  const columns = useMemo(
    () =>
      createContentTableColumns({
        definitions: itemColumnDefinitions,
        actionColumnWidth,
        renderValue: (value, column) => (
          <CellValue
            value={value}
            richText={column.richText && !column.lead}
            text={cellText(column, value, () => loadedItemsById(loadedView))}
            awaitsNames={awaitingNames.has(column.id)}
          />
        ),
        renderStatus: (item) => (
          <PublicationStatusCell item={item} reference={{ ...reference, itemZuid: item.id }} />
        ),
      }),
    [actionColumnWidth, awaitingNames, itemColumnDefinitions, loadedView, reference],
  );

  const table = useContentTable({
    data: filteredItems,
    columns,
    sorting,
    columnSizing,
    columnVisibility,
    pagination,
    pinnedColumns,
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater;
      setSorting(next);
      setPagination((current) => ({ ...current, pageIndex: 0 }));
    },
    onColumnSizingChange: (next) => {
      setColumnSizing(next);
      persistPresentation({ columnWidths: next });
    },
    onColumnVisibilityChange: (updater) => {
      const next = typeof updater === 'function' ? updater(columnVisibility) : updater;
      setChosenVisibility(next);
      persistPresentation({
        visibleColumns: visibleColumnIds(itemColumnDefinitions, next),
        statusColumnHidden: next.$status === false,
      });
    },
    onPaginationChange: setPagination,
    onPinnedColumnsChange: (next) => {
      setPinnedColumns(next);
      persistPresentation({ pinnedColumns: next });
    },
  });

  function persistPresentation(patch: Partial<NodePresentation>) {
    onPresentationChange(treeRoot.id, { ...treeRoot.presentation, ...patch });
  }

  function applyViewFilters(next: readonly ViewFilter[]) {
    onViewFiltersChange(next);
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  }

  function clearSearchAndFilters() {
    filterButton.current?.focus();
    persistPresentation({ freeText: '' });
    applyViewFilters([]);
  }

  function updateNodeState(nodeId: CollectionNodeId, state: SharedNodeTableState) {
    setNodeStates((current) => {
      const next = new Map(current);
      next.set(nodeId, state);
      return next;
    });
  }

  return (
    <ScrollDockProvider
      shown={shown}
      pageHeader={pageHeader}
      bottomInset={!resultsPending && hasPagination(filteredItems.length) ? paginationHeight : 0}
    >
      <section
        className={`relative overflow-visible ${panelClassName}`}
        aria-label={`${title} collection`}
      >
        <div className={headerClassName}>
          <div className="min-w-36">
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="m-0 text-[17px] font-bold tracking-[-0.02em] outline-none"
            >
              {title}
            </h2>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              <span role="status">
                {resultsPending
                  ? plural(snapshot.items.length, 'item', 'items')
                  : shownCount(filteredItems.length, snapshot.items.length, 'item', 'items')}
                {missingData && !resultsPending ? ` · ${uncertainCountNote(missingData)}` : null}
              </span>
              {resultsPending ? (
                <span aria-hidden="true"> · loading {waitingFor}…</span>
              ) : (
                <HiddenSortNote table={table} columns={itemColumnDefinitions} />
              )}
            </span>
          </div>
          <div className="flex items-center gap-2 max-lg:w-full">
            <SearchButton {...filterContext} searchLabel={`Search ${title}`} shortcut />
            <AddFilterButton
              {...filterContext}
              addLabel="Add view filter"
              buttonRef={filterButton}
            />
            <ContentColumnsMenu
              table={table}
              columns={itemColumnDefinitions}
              label="Choose visible columns"
            />
            <RootTableExport
              title={title}
              // A file made before the names arrive could hold the wrong rows.
              waitingFor={waitingFor ?? (missingData?.finding ? 'related collections' : undefined)}
              view={{ graph, loadedView, scope: contentScope }}
              node={treeRoot}
              filteredItems={filteredItems}
              filterReads={filterReads}
              allItemIds={sortedIds}
              columns={itemColumnDefinitions}
              columnVisibility={columnVisibility}
              pinnedColumns={pinnedColumns}
            />
          </div>
        </div>
        <FilterChipRow {...filterContext} heading="View filters" filterButton={filterButton} />
        <IncompleteViewNotice
          root={treeRoot}
          loadedView={loadedView}
          contentScope={contentScope}
          failedPublications={graph.failedPublications}
          onRetry={onRetry}
          finalFocus={filterButton}
        />
        <PublicationStatusNotice
          // The notice above already names a status that filters read.
          nodes={flattenCollectionNodes(treeRoot).filter(
            ({ presentation, reference: { modelZuid } }) =>
              !presentation.statusColumnHidden && !graph.failedPublications.has(modelZuid),
          )}
          finalFocus={filterButton}
        />
        {snapshot.items.length === 0 ? (
          <p className="m-0 p-7 text-center text-sm text-muted-foreground">
            {contentScope.state === 'published'
              ? 'This collection has no published content items.'
              : 'This collection has no content items.'}
          </p>
        ) : (
          <>
            {resultsPending ? <TableSkeleton label={`Loading ${waitingFor}`} rows={8} /> : null}
            {/* Hidden rather than unmounted while results wait, so expanded rows stay open. */}
            <div hidden={resultsPending}>
              <ContentTableGrid
                table={table}
                columns={itemColumnDefinitions}
                label={title}
                reference={reference}
                canExpand={canExpand}
                freeText={freeText}
                filterContext={filterContext}
                namesOffer={(columnId) => namesOffer(treeRoot.id, columnId)}
                onOpenDetails={onOpenDetails}
                itemCount={filteredItems.length}
                stickyPagination
                emptyContent={
                  missingData ? (
                    <UncertainResults
                      missing={missingData}
                      clearLabel="Clear search and filters"
                      onClear={clearSearchAndFilters}
                      onRetry={() => {
                        // Retry hides these results and itself, which would drop the focus.
                        filterButton.current?.focus();
                        return onRetry();
                      }}
                      finalFocus={filterButton}
                      className="items-center p-7 text-center text-sm"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-2 p-7 text-center text-sm text-muted-foreground">
                      <p className="m-0 font-medium text-foreground">
                        No items match your search or filters.
                      </p>
                      {viewFilters.length > 0 || freeText !== '' ? (
                        <Button variant="outline" size="sm" onClick={clearSearchAndFilters}>
                          Clear search and filters
                        </Button>
                      ) : null}
                    </div>
                  )
                }
                renderExpandedRow={(item) => (
                  <div className="grid gap-2.5 border-l-3 border-accent/30 py-3 pr-3 pl-4.5">
                    {treeRoot.children.map((child) => (
                      <NestedTable
                        key={child.id}
                        node={child}
                        parentNode={treeRoot}
                        parentItemId={item.id}
                        graph={graph}
                        loadedView={loadedView}
                        contentScope={contentScope}
                        nodeStates={nodeStates}
                        updateNodeState={updateNodeState}
                        onPresentationChange={onPresentationChange}
                        namesOffer={namesOffer}
                        onOpenDetails={onOpenDetails}
                        onRetry={onRetry}
                        root={treeRoot}
                        rootItems={filteredItems}
                        rootFilterReads={filterReads}
                      />
                    ))}
                  </div>
                )}
              />
            </div>
          </>
        )}
      </section>
    </ScrollDockProvider>
  );
}
