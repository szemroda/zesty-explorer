import {
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createPaginatedRowModel,
  metaHelper,
  rowPaginationFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type ColumnPinningState,
  type ColumnSizingState,
  type ColumnVisibilityState,
  type OnChangeFn,
  type PaginationState,
  type SortingState,
} from '@tanstack/react-table';
import { useEffect, useState, type ReactNode } from 'react';
import type { ContentItem } from '../domain';
import type { ContentItemColumn, ContentValueColumn } from './content-item-presentation';
import {
  columnWidthLimits,
  defaultContentColumnWidth,
  initialColumnVisibility,
} from './content-item-presentation';

const contentTableFeatures = tableFeatures({
  columnPinningFeature,
  columnSizingFeature,
  columnResizingFeature,
  columnVisibilityFeature,
  rowSortingFeature,
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
  columnMeta: metaHelper<{ readonly lead?: true; readonly numeric?: true }>(),
});

const contentColumnHelper = createColumnHelper<typeof contentTableFeatures, ContentItem>();

/** Height of a table's pagination row, in pixels. */
export const paginationHeight = 40;

/** Whether a table is long enough to page: more items than its smallest page holds. */
export function hasPagination(itemCount: number): boolean {
  return itemCount > 25;
}

/** The row actions column, always pinned first. */
export const actionsColumnId = 'actions';

/** The column that says where a search found each item; there only while the table has a search. */
export const foundInColumnId = '$found';

interface CreateContentTableColumnsOptions {
  readonly definitions: readonly ContentItemColumn[];
  readonly actionColumnWidth: number;
  readonly renderValue: (value: unknown, column: ContentValueColumn) => ReactNode;
  readonly renderStatus: (item: ContentItem) => ReactNode;
  /** Names the fields where a search found the item, while the table has a search. */
  readonly foundIn: ((item: ContentItem) => string) | undefined;
}

export function createContentTableColumns({
  definitions,
  actionColumnWidth,
  renderValue,
  renderStatus,
  foundIn,
}: CreateContentTableColumnsOptions) {
  const foundInColumns = foundIn
    ? [
        contentColumnHelper.display({
          id: foundInColumnId,
          header: 'Found in',
          size: 170,
          enableSorting: false,
          enableHiding: false,
          enableResizing: false,
          enablePinning: false,
          cell: ({ row }) => foundIn(row.original),
        }),
      ]
    : [];
  return contentColumnHelper.columns([
    contentColumnHelper.display({
      id: actionsColumnId,
      header: 'Item actions',
      size: actionColumnWidth,
      minSize: 0,
      enableHiding: false,
      enableResizing: false,
      enablePinning: false,
    }),
    ...definitions.flatMap((column) =>
      column.kind === 'status'
        ? [
            // After the name and the ZUID, so those stay where they are when a search starts.
            ...foundInColumns,
            contentColumnHelper.display({
              id: column.id,
              header: column.label,
              size: column.defaultWidth,
              enableSorting: false,
              cell: ({ row }) => renderStatus(row.original),
            }),
          ]
        : [
            contentColumnHelper.accessor((item) => column.read(item), {
              id: column.id,
              header: column.label,
              size: column.defaultWidth,
              enableSorting: column.sortable,
              meta: {
                ...(column.lead && { lead: true }),
                ...(column.numeric && { numeric: true }),
              },
              cell: ({ getValue }) => renderValue(getValue(), column),
            }),
          ],
    ),
  ]);
}

/** A view's pinned columns; until it saves its own, the item's name, which says whose row it is. */
export function pinnedColumnIds(
  saved: readonly string[] | undefined,
  columns: readonly ContentItemColumn[],
): readonly string[] {
  return saved ?? columns.flatMap((column) => (column.lead ? [column.id] : []));
}

/** Room for one to three 28px buttons, 4px apart, inside 8px of padding. */
export function contentActionColumnWidth(canExpand: boolean, hasManagerLink: boolean): number {
  return 44 + 32 * (Number(canExpand) + Number(hasManagerLink));
}

/** Width that pinned columns always leave for the ones scrolling past them. */
const scrollingRoom = 240;

/**
 * How many of a table's leading columns, `widths` wide, stay in place while it scrolls sideways:
 * the row actions, then as many pinned columns as leave room in `scrollerWidth` for the rest.
 */
export function stickyColumnCount(
  widths: readonly number[],
  scrollerWidth: number | undefined,
): number {
  if (scrollerWidth === undefined) return widths.length;
  let end = 0;
  const overflowing = widths.findIndex((width, index) => {
    end += width;
    return index > 0 && end + scrollingRoom > scrollerWidth;
  });
  return overflowing === -1 ? widths.length : overflowing;
}

interface UseContentTableOptions {
  readonly data: readonly ContentItem[];
  readonly columns: ReturnType<typeof createContentTableColumns>;
  readonly sorting: SortingState;
  readonly columnSizing: ColumnSizingState;
  readonly columnVisibility: ColumnVisibilityState;
  readonly pagination: PaginationState;
  /** Columns pinned after the row actions, which are always pinned first. */
  readonly pinnedColumns: readonly string[];
  readonly onSortingChange: OnChangeFn<SortingState>;
  /** Called with the new widths once a resize pauses, not on every move. */
  readonly onColumnSizingChange: (columnSizing: ColumnSizingState) => void;
  readonly onColumnVisibilityChange: OnChangeFn<ColumnVisibilityState>;
  readonly onPaginationChange: OnChangeFn<PaginationState>;
  readonly onPinnedColumnsChange: (pinnedColumns: readonly string[]) => void;
}

export function useContentTable({
  data,
  columns,
  sorting,
  columnSizing,
  columnVisibility,
  pagination,
  pinnedColumns,
  onSortingChange,
  onColumnSizingChange,
  onColumnVisibilityChange,
  onPaginationChange,
  onPinnedColumnsChange,
}: UseContentTableOptions) {
  const columnPinning: ColumnPinningState = {
    start: [actionsColumnId, ...pinnedColumns.filter((id) => id !== actionsColumnId)],
    end: [],
  };
  const [draggedSizing, setDraggedSizing] = useState<ColumnSizingState>();
  const lastPageIndex = Math.ceil(data.length / pagination.pageSize) - 1;
  const table = useTable({
    features: contentTableFeatures,
    data,
    columns,
    state: {
      sorting,
      columnSizing: draggedSizing ?? columnSizing,
      columnVisibility,
      // The last page may be gone after a refresh, or a filter set in another table.
      pagination: {
        ...pagination,
        pageIndex: Math.max(0, Math.min(pagination.pageIndex, lastPageIndex)),
      },
      columnPinning,
    },
    onSortingChange,
    // TanStack clamps getSize(), but its resize handler can emit smaller raw widths.
    onColumnSizingChange: (updater) =>
      setDraggedSizing((dragged) => {
        const next = typeof updater === 'function' ? updater(dragged ?? columnSizing) : updater;
        return Object.fromEntries(
          Object.entries(next).map(([id, width]) => [
            id,
            Math.max(columnWidthLimits.min, Math.min(columnWidthLimits.max, width)),
          ]),
        );
      }),
    onColumnVisibilityChange,
    onPaginationChange,
    onColumnPinningChange: (updater) => {
      const next = typeof updater === 'function' ? updater(columnPinning) : updater;
      onPinnedColumnsChange(next.start.filter((id) => id !== actionsColumnId));
    },
    // Filters and sorting open page 1 themselves; data that only reloads keeps the page.
    autoResetPageIndex: false,
    manualSorting: true,
    enableSortingRemoval: false,
    defaultColumn: {
      size: defaultContentColumnWidth,
      minSize: columnWidthLimits.min,
      maxSize: columnWidthLimits.max,
    },
    columnResizeMode: 'onChange',
  });

  // Saving a width updates the whole view and its URL, which browsers let change only so often.
  useEffect(() => {
    if (!draggedSizing) return;
    const timer = window.setTimeout(() => {
      onColumnSizingChange(draggedSizing);
      setDraggedSizing(undefined);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [draggedSizing, onColumnSizingChange]);
  return table;
}

export type ContentTableInstance = ReturnType<typeof useContentTable>;

/** Marks a table's Columns button, which takes focus once the table has no column to focus. */
export const columnsMenuAttribute = 'data-columns-menu';

/** Shows the content fields, Status, and ZUID, as a view's tables start out. */
export function showDefaultColumns(
  table: ContentTableInstance,
  columns: readonly ContentItemColumn[],
) {
  table.setColumnVisibility(initialColumnVisibility(columns, ['*']));
}
