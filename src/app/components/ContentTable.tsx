import { FlexRender } from '@tanstack/react-table';
import { ChevronDown, ChevronLeft, ChevronRight, Eye, ExternalLink } from 'lucide-react';
import {
  Fragment,
  memo,
  type CSSProperties,
  type ReactNode,
  use,
  useCallback,
  useDeferredValue,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import type { CollectionReference, ContentItem } from '../../domain';
import { searchPhrases } from '../../explorer-core';
import {
  actionsColumnId,
  columnsMenuAttribute,
  hasPagination,
  paginationHeight,
  showDefaultColumns,
  stickyColumnCount,
  type ContentTableInstance,
} from '../content-table-model';
import { ScrollDockContext } from '../scroll-dock';
import {
  itemDisplayLabel,
  managerItemUrl,
  type ContentItemColumn,
  isBlankValue,
} from '../content-item-presentation';
import { columnFilterField } from '../filter-fields';
import { fittingColumnWidth } from '../fit-column';
import { termsPattern } from '../picker-list';
import { useCellCopy } from '../hooks/useCellCopy';
import { gridRowAttribute, useGridNavigation } from '../hooks/useGridNavigation';
import { useReadingPlace } from '../hooks/useReadingPlace';
import { useTextHighlight } from '../hooks/useTextHighlight';
import { cn, formatCount } from '../lib/utils';
import { ColumnMenuHeader, type NamesOffer } from './ColumnMenu';
import { FilterListEditor, type FilterListContext } from './FilterEditor';
import { Button } from './ui/button';
import { buttonVariants } from './ui/button-variants';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { TooltipTrigger } from './ui/tooltip';

interface ContentTableGridProps {
  readonly table: ContentTableInstance;
  /** Every column the table has, shown or not. */
  readonly columns: readonly ContentItemColumn[];
  /** Names the table's collection, e.g. for its docked scrollbar. */
  readonly label: string;
  readonly reference: CollectionReference;
  readonly canExpand: boolean;
  /** The table's search, whose words are tinted. */
  readonly freeText: string;
  /** The table's own filters, which column menus add to. */
  readonly filterContext: FilterListContext;
  /** Offers the names behind the ZUIDs of a relationship column. */
  readonly namesOffer: (columnId: string) => NamesOffer | undefined;
  readonly onOpenDetails: (item: ContentItem, trigger: HTMLElement) => void;
  readonly renderExpandedRow: (item: ContentItem) => ReactNode;
  /** Shown under the headers while no rows match. */
  readonly emptyContent: ReactNode;
  readonly itemCount: number;
  /** Keeps the pagination at the window's bottom edge while the table is on screen. */
  readonly stickyPagination?: boolean;
}

type ContentTableRowModel = ReturnType<ContentTableInstance['getRowModel']>['rows'][number];
type ContentTableColumn = ReturnType<ContentTableInstance['getStartVisibleLeafColumns']>[number];

/**
 * Sticky placement of the cell at `index` among a row's visible cells. The row actions and pinned
 * columns come first, and the leading `stickyCount` of them stick; their left offsets live in `--pinned-start-<index>` on the table, so they
 * stay right even when a memoized row skips rendering. The last of them casts the scroll edge.
 */
function pinnedCellPlacement(
  index: number,
  stickyCount: number,
): { readonly className: string; readonly style?: CSSProperties } {
  if (index >= stickyCount) return { className: '' };
  return {
    className: index === stickyCount - 1 ? 'sticky sticky-edge' : 'sticky',
    style: { left: `var(--pinned-start-${index})` },
  };
}

/**
 * Returns the function that flips the frame's edge state, 0 or 1, for CSS to read:
 * `--grid-scrolled` once the scroller leaves its left edge, and `--grid-more-right` while
 * columns are hidden to the right. It writes only the values that changed.
 */
function edgeStateUpdater(scroller: HTMLElement, frame: HTMLElement) {
  const written = new Map<string, string>();
  const write = (name: string, on: boolean) => {
    const value = on ? '1' : '0';
    if (written.get(name) === value) return;
    written.set(name, value);
    frame.style.setProperty(name, value);
  };
  // A few pixels of overflow come from borders and rounding, not hidden columns.
  const slack = 4;
  return () => {
    write('--grid-scrolled', scroller.scrollLeft > 1);
    write(
      '--grid-more-right',
      scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft > slack,
    );
  };
}

/** The texts of cells that a search reads. */
const searchableCells = 'td [data-cell-text=""], td [data-rich-text]';

/** Marks a cell the arrow keys stop at because it only shows text. */
const gridCellFocus =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring';

interface ContentTableBodyRowProps {
  readonly row: ContentTableRowModel;
  /** The visible columns, in the order their cells render. */
  readonly columns: readonly ContentTableColumn[];
  readonly reference: CollectionReference;
  readonly canExpand: boolean;
  readonly expanded: boolean;
  /** How many leading cells stay in place, from `stickyColumnCount`. */
  readonly stickyCount: number;
  readonly toggleExpanded: (itemId: ContentItem['id'], collapsing: HTMLElement | null) => void;
  readonly onOpenDetails: (item: ContentItem, trigger: HTMLElement) => void;
  readonly renderExpandedRow: (item: ContentItem) => ReactNode;
}

/** An item's name, which opens its details like a file name opens a file. */
function ItemNameButton({
  onOpen,
  children,
}: {
  readonly onOpen: (trigger: HTMLElement) => void;
  readonly children: ReactNode;
}) {
  const pressedAt = useRef<{ readonly x: number; readonly y: number }>(undefined);
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-haspopup="dialog"
      className="block min-h-6 max-w-full cursor-pointer rounded-sm text-left underline-offset-3 select-text hover:text-content-hover hover:underline"
      onPointerDown={({ clientX, clientY }) => {
        pressedAt.current = { x: clientX, y: clientY };
      }}
      onClick={(event) => {
        const pressed = pressedAt.current;
        pressedAt.current = undefined;
        // Dragging over the name selects its text; a hand may shake a click by a few pixels.
        const drag = pressed ? Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) : 0;
        if (event.detail > 0 && drag > 4) return;
        onOpen(event.currentTarget);
      }}
    >
      {children}
    </button>
  );
}

/**
 * Whether a row would render the same. The table makes new row objects as items are filtered or
 * sorted, and new column lists on every render, so their contents are compared.
 */
function sameBodyRow(left: ContentTableBodyRowProps, right: ContentTableBodyRowProps): boolean {
  return (
    left.row.original === right.row.original &&
    left.columns.length === right.columns.length &&
    left.columns.every((column, index) => column === right.columns[index]) &&
    left.reference === right.reference &&
    left.canExpand === right.canExpand &&
    left.expanded === right.expanded &&
    left.stickyCount === right.stickyCount &&
    left.toggleExpanded === right.toggleExpanded &&
    left.onOpenDetails === right.onOpenDetails &&
    // Only an expanded row shows its related tables.
    (!right.expanded || left.renderExpandedRow === right.renderExpandedRow)
  );
}

const ContentTableBodyRow = memo(function ContentTableBodyRow({
  row,
  columns,
  reference,
  canExpand,
  expanded,
  stickyCount,
  toggleExpanded,
  onOpenDetails,
  renderExpandedRow,
}: ContentTableBodyRowProps) {
  const cells = row.getAllCellsByColumnId();
  return (
    <Fragment>
      {/* Expanded, the row sticks over the table's header while its related tables scroll by, so it
          stacks above the header and its cells are opaque. */}
      <TableRow
        {...gridRowAttribute}
        className={`group hover:bg-transparent ${expanded ? 'sticky-to-window sticky z-8' : ''}`}
      >
        {columns.map((column, index) => {
          const cell = cells[column.id]!;
          const placement = pinnedCellPlacement(index, stickyCount);
          return (
            <TableCell
              key={cell.id}
              className={cn(
                gridCellFocus,
                'h-10 max-w-[520px] border-b border-divider-subtle px-3 py-1 align-middle whitespace-nowrap group-hover:bg-surface-hover',
                column.columnDef.meta?.lead ? 'font-medium' : 'text-foreground/80',
                column.columnDef.meta?.numeric && 'text-right tabular-nums',
                index < stickyCount && 'z-3 bg-panel',
                expanded && 'bg-surface-header',
                column.id === actionsColumnId && 'px-2',
                placement.className,
              )}
              style={placement.style}
            >
              {column.id === actionsColumnId ? (
                <ContentItemActions
                  item={row.original}
                  reference={reference}
                  canExpand={canExpand}
                  expanded={expanded}
                  onToggleExpanded={(trigger) =>
                    toggleExpanded(row.original.id, expanded ? trigger.closest('tr') : null)
                  }
                  onOpenDetails={onOpenDetails}
                />
              ) : column.columnDef.meta?.lead && !isBlankValue(cell.getValue()) ? (
                <ItemNameButton onOpen={(trigger) => onOpenDetails(row.original, trigger)}>
                  <FlexRender cell={cell} />
                </ItemNameButton>
              ) : (
                <FlexRender cell={cell} />
              )}
            </TableCell>
          );
        })}
      </TableRow>
      {expanded ? (
        <TableRow className="hover:bg-transparent">
          <TableCell
            className="h-auto bg-surface-recessed p-0 hover:bg-surface-recessed"
            colSpan={columns.length}
          >
            {/* Pinned to the scroller's visible width, so scrolling it never moves related tables. */}
            <div className="sticky left-0 z-6 w-[100cqw] bg-surface-recessed">
              {renderExpandedRow(row.original)}
            </div>
          </TableCell>
        </TableRow>
      ) : null}
    </Fragment>
  );
}, sameBodyRow);

// More rows than a window shows at once.
const firstRowCount = 30;
// Every collapsed row's height, in pixels.
const rowHeight = 40;
const noRows: readonly ContentTableRowModel[] = [];

/**
 * A page of rows in two steps: the first ones at once, the rest right after they are on screen, so
 * sorting, searching, and paging answer sooner. Rows on the page before stay, with their state.
 * `completeRows` renders the rest now, for a key or a press that may need the whole page.
 */
function useRowsInSteps(rows: readonly ContentTableRowModel[]) {
  const settledRows = useDeferredValue(rows, noRows);
  const [completedRows, setCompletedRows] = useState(noRows);
  const steps = useMemo(() => {
    if (settledRows === rows || completedRows === rows) return { shownRows: rows, missingRows: 0 };
    const kept = new Set(settledRows.map((row) => row.original.id));
    const shownRows = rows.filter(
      (row, index) => index < firstRowCount || kept.has(row.original.id),
    );
    return { shownRows, missingRows: rows.length - shownRows.length };
  }, [completedRows, rows, settledRows]);
  const completeRows = () => {
    if (steps.missingRows > 0) flushSync(() => setCompletedRows(rows));
  };
  return { ...steps, completeRows };
}

export function ContentTableGrid({
  table,
  columns,
  label,
  reference,
  canExpand,
  freeText,
  filterContext,
  namesOffer,
  onOpenDetails,
  renderExpandedRow,
  emptyContent,
  itemCount,
  stickyPagination = false,
}: ContentTableGridProps) {
  const dock = use(ScrollDockContext);
  if (!dock) throw new Error('Table grids render inside a ScrollDockProvider.');
  const scroller = useRef<HTMLDivElement>(null);
  const { startAtTop, keepRow, reveal } = useReadingPlace(scroller, dock);
  const navigation = useGridNavigation(scroller, reveal);
  const { copied, onCopy } = useCellCopy();
  const fitToContent = (header: HTMLTableCellElement, columnId: string) => {
    const width = fittingColumnWidth(header);
    table.setColumnSizing((sizing) => ({ ...sizing, [columnId]: width }));
  };
  const hintId = useId();
  // Set once the user pages or sorts, so only the table they used announces its rows.
  const [announced, setAnnounced] = useState<'page' | 'sort'>();
  const showRowsAfter = (kind: 'page' | 'sort', change: () => void, fromHeader?: number) => {
    startAtTop(fromHeader);
    setAnnounced(kind);
    change();
  };
  const columnFilterEditor = (columnId: string, headerIndex: number) => {
    const field = columnFilterField(filterContext.fields, columnId);
    if (!field) return undefined;
    return (onDone: () => void) => (
      <FilterListEditor
        {...filterContext}
        field={field}
        onChange={(filters) => {
          startAtTop(headerIndex);
          filterContext.onChange(filters);
        }}
        onDone={onDone}
      />
    );
  };
  const [expanded, setExpanded] = useState<ReadonlySet<ContentItem['id']>>(new Set());
  const toggleExpanded = useCallback(
    (itemId: ContentItem['id'], collapsing: HTMLElement | null) => {
      if (collapsing) keepRow(collapsing);
      setExpanded((current) => {
        const next = new Set(current);
        if (next.has(itemId)) next.delete(itemId);
        else next.add(itemId);
        return next;
      });
    },
    [keepRow],
  );
  // Unknown until the first layout, when every pinned column sticks.
  const [scrollerWidth, setScrollerWidth] = useState<number>();
  // Stable, so the scroller registers once rather than on every render.
  const scrollerRef = useCallback(
    (element: HTMLDivElement | null) => {
      scroller.current = element;
      const frame = element?.parentElement;
      if (!element || !frame) return;
      const updateEdges = edgeStateUpdater(element, frame);
      const resized = () => {
        updateEdges();
        setScrollerWidth(element.clientWidth || undefined);
      };
      resized();
      element.addEventListener('scroll', updateEdges, { passive: true });
      const unregister = dock.register(element, label, resized);
      return () => {
        element.removeEventListener('scroll', updateEdges);
        unregister();
      };
    },
    [dock, label],
  );
  // Pinning moves the actions and pinned columns ahead of the rest, as headers and cells render.
  const pinnedColumns = table.getStartVisibleLeafColumns();
  const visibleColumns = [...pinnedColumns, ...table.getCenterVisibleLeafColumns()];
  const visibleColumnCount = visibleColumns.length;
  const allHidden = visibleColumns.every((column) => column.id === actionsColumnId);
  const { rows } = table.getRowModel();
  const { shownRows, missingRows, completeRows } = useRowsInSteps(rows);
  const foundWords = useMemo(() => {
    const phrases = searchPhrases(freeText);
    return phrases.length > 0 ? termsPattern(phrases) : undefined;
  }, [freeText]);
  useTextHighlight(scroller, searchableCells, foundWords);
  const pinnedWidths = pinnedColumns.map((column) => column.getSize());
  const stickyCount = stickyColumnCount(pinnedWidths, scrollerWidth);
  const stickyWidth = pinnedWidths.slice(0, stickyCount).reduce((sum, width) => sum + width, 0);
  const pinnedOffsets = Object.fromEntries(
    pinnedColumns.map((column, index) => [
      `--pinned-start-${index}`,
      `${column.getStart('start')}px`,
    ]),
  );

  return (
    <>
      <div className="relative isolate w-full min-w-0">
        <div
          ref={scrollerRef}
          className="@container w-full min-w-0 overflow-x-auto has-[>table:focus-visible]:outline-2 has-[>table:focus-visible]:-outline-offset-2 has-[>table:focus-visible]:outline-ring/60"
          // Keeps a focused cell or header from scrolling into view underneath the sticky columns.
          style={{ scrollPaddingInlineStart: stickyWidth }}
        >
          <Table
            aria-label={label}
            aria-describedby={hintId}
            role="grid"
            tabIndex={-1}
            {...navigation}
            onKeyDownCapture={completeRows}
            onPointerDownCapture={completeRows}
            onCopy={onCopy}
            className="border-separate border-spacing-0 text-xs outline-none"
            style={{
              width: `max(100%, ${table.getTotalSize()}px)`,
              tableLayout: 'fixed',
              ...pinnedOffsets,
            }}
          >
            <colgroup>
              {visibleColumns.map((column, index) => (
                <col
                  key={column.id}
                  style={
                    index === visibleColumns.length - 1 ? undefined : { width: column.getSize() }
                  }
                />
              ))}
            </colgroup>
            {/* Above body rows, pinned actions, and nested tables while it sticks over them. Without
              an inset, `sticky` never moves it, but unlike `relative` WebKit honors it on a thead. */}
            <TableHeader className="sticky-to-window sticky z-7">
              {table.getHeaderGroups().map((group) => (
                <TableRow className="hover:bg-transparent" key={group.id} {...gridRowAttribute}>
                  {group.headers.map((header, index) => {
                    const placement = pinnedCellPlacement(index, stickyCount);
                    return (
                      <TableHead
                        key={header.id}
                        aria-sort={ariaSort(header.column.getIsSorted())}
                        className={`${gridCellFocus} group/head h-9 max-w-[520px] border-b border-divider-subtle bg-surface-header px-3 py-2 text-left align-middle text-[11px] font-bold tracking-[0.045em] whitespace-nowrap text-foreground/75 uppercase ${
                          index < stickyCount ? `z-4 ${placement.className}` : 'relative'
                        }`}
                        style={placement.style}
                      >
                        {header.isPlaceholder ? null : header.column.id === actionsColumnId ? (
                          <span className="sr-only">
                            <table.FlexRender header={header} />
                          </span>
                        ) : (
                          <ColumnMenuHeader
                            header={{
                              label: <table.FlexRender header={header} />,
                              numeric: header.column.columnDef.meta?.numeric ?? false,
                              canSort: header.column.getCanSort(),
                              sorted: header.column.getIsSorted(),
                              sort: (direction) =>
                                showRowsAfter(
                                  'sort',
                                  () => header.column.toggleSorting(direction === 'desc'),
                                  index,
                                ),
                              filterEditor: columnFilterEditor(header.column.id, index),
                              namesOffer: namesOffer(header.column.id),
                              fitToContent: (cell) => fitToContent(cell, header.column.id),
                              hide: () => header.column.toggleVisibility(false),
                              pinned: header.column.getIsPinned() === 'start',
                              hasRoomToStick: header.column.getIsPinned()
                                ? index < stickyCount
                                : stickyColumnCount(
                                    [...pinnedWidths, header.column.getSize()],
                                    scrollerWidth,
                                  ) > pinnedWidths.length,
                              setPinned: (pinned) => header.column.pin(pinned ? 'start' : false),
                            }}
                          />
                        )}
                        {header.column.getCanResize() ? (
                          <span
                            data-slot="column-resize-handle"
                            aria-hidden="true"
                            className="absolute inset-y-1.5 -right-0.5 w-1.5 cursor-col-resize rounded-full hover:bg-accent/50"
                            onMouseDown={header.getResizeHandler()}
                            onTouchStart={header.getResizeHandler()}
                            onDoubleClick={(event) => {
                              const cell = event.currentTarget.closest('th');
                              if (cell) fitToContent(cell, header.column.id);
                            }}
                          />
                        ) : null}
                      </TableHead>
                    );
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody className="[&_tr:last-child_td]:border-b-0">
              {/* Headers stay while nothing matches, so a filtered header still shows its filter. */}
              {allHidden || rows.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={visibleColumnCount} className="p-0">
                    <div className="sticky left-0 w-[100cqw]">
                      {allHidden ? (
                        <AllColumnsHidden onReset={() => showDefaultColumns(table, columns)} />
                      ) : (
                        emptyContent
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ) : null}
              {(allHidden ? [] : shownRows).map((row) => (
                <ContentTableBodyRow
                  key={row.original.id}
                  row={row}
                  columns={visibleColumns}
                  reference={reference}
                  canExpand={canExpand}
                  expanded={expanded.has(row.original.id)}
                  stickyCount={stickyCount}
                  toggleExpanded={toggleExpanded}
                  onOpenDetails={onOpenDetails}
                  renderExpandedRow={renderExpandedRow}
                />
              ))}
              {missingRows > 0 && !allHidden ? (
                <tr aria-hidden="true" style={{ height: missingRows * rowHeight }} />
              ) : null}
            </TableBody>
          </Table>
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 z-5 w-14 bg-linear-to-l from-black/70 via-black/30 to-transparent transition-opacity duration-150"
          style={{ opacity: 'var(--grid-more-right, 0)' }}
        />
      </div>
      <span id={hintId} hidden>
        Use arrow keys to move between cells and actions. The copy shortcut copies a cell. Tab
        leaves this grid.
      </span>
      <span className="sr-only" role="status">
        {announced ? rowsAnnouncement(table, label, itemCount, announced) : ''}
      </span>
      <span className="sr-only" role="status">
        {copied ? 'Copied' : ''}
      </span>
      <ContentTablePagination
        table={table}
        itemCount={itemCount}
        label={label}
        sticky={stickyPagination}
        onChange={(change) => showRowsAfter('page', change)}
      />
    </>
  );
}

function AllColumnsHidden({ onReset }: { readonly onReset: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 p-7 text-center text-sm">
      <p className="m-0 font-medium">All columns are hidden.</p>
      <Button
        variant="outline"
        size="sm"
        onClick={(event) => {
          event.currentTarget
            .closest('section')
            ?.querySelector<HTMLButtonElement>(`[${columnsMenuAttribute}]`)
            ?.focus();
          onReset();
        }}
      >
        Reset columns
      </Button>
    </div>
  );
}

interface ContentItemActionsProps {
  readonly item: ContentItem;
  readonly reference: CollectionReference;
  readonly canExpand: boolean;
  readonly expanded: boolean;
  readonly onToggleExpanded: (trigger: HTMLElement) => void;
  readonly onOpenDetails: (item: ContentItem, trigger: HTMLElement) => void;
}

export function ContentItemActions({
  item,
  reference,
  canExpand,
  expanded,
  onToggleExpanded,
  onOpenDetails,
}: ContentItemActionsProps) {
  const itemLabel = itemDisplayLabel(item);
  const managerUrl = managerItemUrl(reference, item.id);

  return (
    <div className="flex w-max items-center gap-1" role="group" aria-label="Item actions">
      {canExpand ? (
        <TooltipTrigger
          text={expanded ? 'Hide related items' : 'Show related items'}
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              tabIndex={-1}
              aria-label={`${expanded ? 'Collapse' : 'Expand'} relationships for ${item.id}`}
              aria-expanded={expanded}
              onClick={(event) => onToggleExpanded(event.currentTarget)}
            />
          }
        >
          {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </TooltipTrigger>
      ) : null}
      <TooltipTrigger
        text="Open item details"
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            tabIndex={-1}
            aria-label={`Open details for ${itemLabel}`}
            onClick={(event) => onOpenDetails(item, event.currentTarget)}
          />
        }
      >
        <Eye size={15} />
      </TooltipTrigger>
      {managerUrl ? (
        <TooltipTrigger
          text="Open in Zesty Manager in a new tab"
          render={
            <a
              className={buttonVariants({ variant: 'ghost', size: 'icon-xs' })}
              tabIndex={-1}
              aria-label={`Open ${itemLabel} in Zesty Manager`}
              href={managerUrl}
              target="_blank"
              rel="noreferrer"
            />
          }
        >
          <ExternalLink size={15} />
        </TooltipTrigger>
      ) : null}
    </div>
  );
}

/**
 * " · sorted by Modified ↓" when the table is sorted by a hidden column, like the default
 * Modified, which otherwise gives the order no visible reason. Nothing otherwise.
 */
export function HiddenSortNote({
  table,
  columns,
}: {
  readonly table: ContentTableInstance;
  readonly columns: readonly ContentItemColumn[];
}) {
  const sort = table.state.sorting[0];
  const column = sort ? table.getColumn(sort.id) : undefined;
  // A single row has no order worth explaining.
  if (!sort || !column || column.getIsVisible() || table.getRowModel().rows.length < 2) {
    return null;
  }
  const label = columns.find((candidate) => candidate.id === sort.id)?.label ?? sort.id;
  return (
    <>
      {' · sorted by '}
      {label} <span aria-hidden="true">{sort.desc ? '↓' : '↑'}</span>
      <span className="sr-only">{sort.desc ? 'descending' : 'ascending'}</span>
    </>
  );
}

function ariaSort(sorted: false | 'asc' | 'desc'): 'ascending' | 'descending' | undefined {
  if (!sorted) return undefined;
  return sorted === 'asc' ? 'ascending' : 'descending';
}

const pageSizes = [25, 50, 100] as const;

/** "101–200 of 1,460": the rows on the table's page. */
function shownRange(table: ContentTableInstance, itemCount: number): string {
  const { pageIndex, pageSize } = table.state.pagination;
  const first = pageIndex * pageSize + 1;
  const last = Math.min(first + pageSize - 1, itemCount);
  return `${formatCount(first)}–${formatCount(last)} of ${formatCount(itemCount)}`;
}

function rowsAnnouncement(
  table: ContentTableInstance,
  label: string,
  itemCount: number,
  change: 'page' | 'sort',
): string {
  const items = itemCount === 0 ? 'no items' : `items ${shownRange(table, itemCount)}`;
  const sort = table.state.sorting[0];
  const header = sort && table.getColumn(sort.id)?.columnDef.header;
  if (change === 'page' || !sort || typeof header !== 'string') return `${label}, ${items}`;
  return `${label}, sorted by ${header} ${sort.desc ? 'descending' : 'ascending'}, ${items}`;
}

interface ContentTablePaginationProps {
  readonly table: ContentTableInstance;
  readonly itemCount: number;
  readonly label: string;
  readonly sticky: boolean;
  /** Runs a change of page or page size. */
  readonly onChange: (change: () => void) => void;
}

function ContentTablePagination({
  table,
  itemCount,
  label,
  sticky,
  onChange,
}: ContentTablePaginationProps) {
  if (!hasPagination(itemCount)) return null;
  return (
    <div
      role="group"
      aria-label={`${label} pages`}
      className={cn(
        'flex items-center justify-end gap-2 border-t border-border px-3 text-xs text-muted-foreground',
        // The footer sits in the space that focus scrolls clear of, so its own controls opt out.
        sticky &&
          'sticky bottom-0 z-10 rounded-b-xl bg-panel **:[button]:scroll-mb-[calc(-1*var(--covered-bottom))]',
      )}
      style={{ height: paginationHeight }}
    >
      <span className="text-foreground/80 tabular-nums">{shownRange(table, itemCount)}</span>
      {table.getPageCount() > 1 ? (
        <div className="flex gap-1">
          <TooltipTrigger
            text="Previous page"
            render={
              <Button
                variant="outline"
                size="icon-xs"
                aria-label="Previous page"
                disabled={!table.getCanPreviousPage()}
                focusableWhenDisabled
                onClick={() => onChange(() => table.previousPage())}
              />
            }
          >
            <ChevronLeft size={14} />
          </TooltipTrigger>
          <TooltipTrigger
            text="Next page"
            render={
              <Button
                variant="outline"
                size="icon-xs"
                aria-label="Next page"
                disabled={!table.getCanNextPage()}
                focusableWhenDisabled
                onClick={() => onChange(() => table.nextPage())}
              />
            }
          >
            <ChevronRight size={14} />
          </TooltipTrigger>
        </div>
      ) : null}
      <label className="ml-2 flex items-center gap-2">
        Items per page
        <Select
          items={pageSizes.map((size) => ({ label: String(size), value: String(size) }))}
          value={String(table.state.pagination.pageSize)}
          onValueChange={(size) => {
            if (size !== null) onChange(() => table.setPageSize(Number(size)));
          }}
        >
          <SelectTrigger className="h-7 min-w-16" size="sm" aria-label="Items per page">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {pageSizes.map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
    </div>
  );
}
