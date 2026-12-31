import { Download, LoaderCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { CollectionNode, ContentItem, ItemZuid } from '../../domain';
import { nodePath } from '../../explorer-core';
import type { ContentItemColumn, ContentValueColumn } from '../content-item-presentation';
import {
  collectionsRead,
  nothingRead,
  publicationsRead,
  withoutPublications,
  type FilterReads,
} from '../collections-read';
import {
  excelCellLimit,
  exportBaseName,
  exportFile,
  saveFile,
  type ExportFormat,
} from '../export-file';
import { loadedItemsById, loadedSnapshot, nodesByLoadState } from '../load-view';
import { formatCount, listNames, listText, plural } from '../lib/utils';
import {
  exportableColumns,
  exportHeaders,
  exportTable,
  inTableOrder,
  rowsUnderEveryParent,
  unnamedColumns,
  type ExportRequest,
  type ExportView,
  type RelatedSummary,
} from '../table-export';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';
import { TooltipTrigger } from './ui/tooltip';

interface ColumnsShown {
  /** Every column the table has, shown or not. */
  readonly columns: readonly ContentItemColumn[];
  /** The table's column visibility; a column missing from it is shown. */
  readonly columnVisibility: Readonly<Record<string, boolean>>;
  /** Columns the table pins ahead of the rest, in order. */
  readonly pinnedColumns: readonly string[];
}

interface RootTableExportProps extends ColumnsShown {
  readonly title: string;
  /** What is still loading that a file needs; no file can be made until then. */
  readonly waitingFor: string | undefined;
  readonly view: ExportView;
  readonly node: CollectionNode;
  /** Root items that match the view's search and filters, in table order. */
  readonly filteredItems: readonly ContentItem[];
  /** The collections the view's search and filters read to choose `filteredItems`. */
  readonly filterReads: FilterReads;
  /** Every root item, in table order. */
  readonly allItemIds: readonly ItemZuid[];
}

/** Exports the root table: one row per item, with child collections summed up in columns. */
export function RootTableExport({ waitingFor, ...props }: RootTableExportProps) {
  return (
    <ExportPopover label={`Export ${props.title}`} waitingFor={waitingFor}>
      {(close) => <RootExportPanel {...props} onExported={close} />}
    </ExportPopover>
  );
}

interface NestedTableExportProps extends ColumnsShown {
  readonly view: ExportView;
  readonly root: CollectionNode;
  readonly node: CollectionNode;
  readonly parentNode: CollectionNode;
  /** The item this table lists related items for; undefined if it is no longer loaded. */
  readonly parentItem: ContentItem | undefined;
  /** The items this table shows below its parent item. */
  readonly items: readonly ContentItem[];
  /** Root items that match the view's search and filters, in table order. */
  readonly rootItems: readonly ContentItem[];
  /** The collections the view's search and filters read to choose `rootItems`. */
  readonly rootFilterReads: FilterReads;
}

/**
 * Exports a nested table, for its parent item or across every parent in the view. Each row starts
 * with its parent's ZUID and name, so files join on ZUIDs.
 */
export function NestedTableExport(props: NestedTableExportProps) {
  return (
    <ExportPopover label={`Export ${props.node.name}`}>
      {(close) => <NestedExportPanel {...props} onExported={close} />}
    </ExportPopover>
  );
}

function ExportPopover({
  label,
  waitingFor,
  children,
}: {
  readonly label: string;
  readonly waitingFor?: string | undefined;
  /** The panel, given what closes it. */
  readonly children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const reason = waitingFor && `Export waits for the ${waitingFor} to load.`;
  if (open && reason) setOpen(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <TooltipTrigger
            text={reason}
            render={
              <Button
                variant="outline"
                size="sm"
                // Hovering it still says why it is disabled.
                className="data-disabled:pointer-events-auto data-disabled:cursor-not-allowed"
                aria-label={label}
                aria-description={reason}
                disabled={Boolean(reason)}
                focusableWhenDisabled
              />
            }
          />
        }
      >
        <Download size={14} aria-hidden="true" /> Export
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex max-h-(--available-height) w-[22rem] flex-col overflow-hidden"
        aria-label={label}
      >
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

/** Why a related collection would sum up as nothing at all, if it would. */
function unavailable(view: ExportView, child: CollectionNode): string | undefined {
  if (!loadedSnapshot(child, view.loadedView, view.scope)) return 'Not loaded';
  const tested = publicationsRead(child, child.presentation.filters);
  return withoutPublications(tested, view.graph).length > 0
    ? 'Publication status unavailable'
    : undefined;
}

interface PanelProps {
  readonly onExported: () => void;
}

function RootExportPanel({
  title,
  view,
  node,
  filteredItems,
  filterReads,
  allItemIds,
  columns,
  columnVisibility,
  pinnedColumns,
  onExported,
}: Omit<RootTableExportProps, 'waitingFor'> & PanelProps) {
  const [rows, setRows] = useState<'filtered' | 'all'>('filtered');
  const [columnChoice, setColumnChoice] = useState<'visible' | 'all'>('visible');
  const [format, setFormat] = useState<ExportFormat>('csv');
  const [summaries, setSummaries] = useState<Readonly<Partial<Record<string, RelatedSummary>>>>({});
  const allColumns = inTableOrder(exportableColumns(columns), pinnedColumns);
  const visibleColumns = allColumns.filter((column) => columnVisibility[column.id] !== false);
  const related = node.children.flatMap((child) => {
    const summary = summaries[child.id];
    return summary && !unavailable(view, child) ? [{ node: child, summary }] : [];
  });
  const filtered = rows === 'filtered' || filteredItems.length === allItemIds.length;
  const loaded = loadedItemsById(view.loadedView);
  const items = filtered ? filteredItems : allItemIds.flatMap((id) => loaded.get(id) ?? []);
  const request: ExportRequest = {
    rows: items.map((item) => ({ item })),
    columns: columnChoice === 'visible' ? visibleColumns : allColumns,
    related,
  };

  return (
    <>
      <div className="grid min-h-0 gap-1.5 overflow-y-auto p-3.5">
        <p className="m-0 text-sm font-semibold">Export {title}</p>
        {filteredItems.length !== allItemIds.length ? (
          <Choice
            label="Rows"
            value={rows}
            options={[
              { value: 'filtered', label: `Filtered ${filteredItems.length}` },
              { value: 'all', label: `All ${allItemIds.length}` },
            ]}
            onChange={setRows}
          />
        ) : null}
        <Choice
          label="Columns"
          value={columnChoice}
          options={[
            { value: 'visible', label: `Visible ${visibleColumns.length}` },
            { value: 'all', label: `All ${allColumns.length}` },
          ]}
          onChange={setColumnChoice}
        />
        <FormatChoice value={format} onChange={setFormat} />
        {node.children.length > 0 ? (
          <fieldset className="m-0 mt-2 grid gap-1 border-0 border-t border-border p-0 pt-3">
            <legend className="float-left m-0 p-0 text-xs font-semibold">
              Add related collections as columns
            </legend>
            <p className="m-0 mb-1 text-xs text-muted-foreground">
              Still one row per item. Related items share a cell and follow their table’s search and
              filters.
            </p>
            {node.children.map((child) => {
              const problem = unavailable(view, child);
              const summary = problem ? undefined : summaries[child.id];
              return (
                <div key={child.id} className="flex min-h-8 items-center gap-2">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-xs has-disabled:cursor-default has-disabled:text-muted-foreground">
                    <Checkbox
                      disabled={problem !== undefined}
                      checked={summary !== undefined}
                      onCheckedChange={(checked) =>
                        setSummaries({ ...summaries, [child.id]: checked ? 'names' : undefined })
                      }
                    />
                    <span className="truncate">{child.name}</span>
                    {problem ? <span className="shrink-0">{problem}</span> : null}
                  </label>
                  {summary ? (
                    <SummarySelect
                      label={`${child.name} value`}
                      value={summary}
                      onChange={(next) => setSummaries({ ...summaries, [child.id]: next })}
                    />
                  ) : null}
                </div>
              );
            })}
          </fieldset>
        ) : null}
        <UnnamedColumnsNote view={view} root={node} node={node} columns={request.columns} />
        <StatusNote columnVisibility={columnVisibility} />
      </div>
      <ExportFooter
        subject={title}
        warning={
          <IncompleteNote
            view={view}
            root={node}
            nodes={[node, ...related.map((column) => column.node)]}
            filterReads={filtered ? filterReads : nothingRead}
          />
        }
        view={view}
        format={format}
        request={request}
        onExported={onExported}
      />
    </>
  );
}

function NestedExportPanel({
  view,
  root,
  node,
  parentNode,
  parentItem,
  items,
  rootItems,
  rootFilterReads,
  columns,
  columnVisibility,
  pinnedColumns,
  onExported,
}: NestedTableExportProps & PanelProps) {
  const [format, setFormat] = useState<ExportFormat>('csv');
  // An item with nothing related has nothing of its own to export.
  const [scope, setScope] = useState<'item' | 'all'>(items.length > 0 ? 'item' : 'all');
  const path = nodePath(root, node.id);
  // Walking every parent can be large, so it waits until someone picks it.
  const rows =
    scope === 'item'
      ? items.map((item) => ({ item, parent: parentItem }))
      : rowsUnderEveryParent(view, path, rootItems);
  const columnsShown = inTableOrder(exportableColumns(columns), pinnedColumns).filter(
    (column) => columnVisibility[column.id] !== false,
  );
  const request: ExportRequest = { rows, columns: columnsShown, parentNode };
  const everyParent = loadedSnapshot(root, view.loadedView, view.scope)?.items.length;
  const parentsText =
    rootItems.length < (everyParent ?? 0)
      ? plural(rootItems.length, 'matching item', 'matching items')
      : rootItems.length === 1
        ? 'the only item'
        : `all ${plural(rootItems.length, 'item', 'items')}`;

  return (
    <>
      <div className="grid min-h-0 gap-1.5 overflow-y-auto p-3.5">
        <p className="m-0 text-sm font-semibold">Export {node.name}</p>
        <Choice
          label="Rows"
          value={scope}
          options={[
            { value: 'item', label: `This parent ${items.length}` },
            { value: 'all', label: 'All parents' },
          ]}
          onChange={setScope}
        />
        <FormatChoice value={format} onChange={setFormat} />
        {scope === 'all' ? (
          <Note>
            {node.name} related to {parentsText} in {root.name}.
          </Note>
        ) : null}
        <UnnamedColumnsNote view={view} root={root} node={node} columns={request.columns} />
        <StatusNote columnVisibility={columnVisibility} />
      </div>
      <ExportFooter
        subject={node.name}
        warning={
          <IncompleteNote
            view={view}
            root={root}
            nodes={scope === 'item' ? [node] : path}
            filterReads={scope === 'item' ? nothingRead : rootFilterReads}
          />
        }
        view={view}
        format={format}
        request={request}
        onExported={onExported}
      />
    </>
  );
}

const formats: readonly { readonly value: ExportFormat; readonly label: string }[] = [
  { value: 'csv', label: 'CSV' },
  { value: 'xlsx', label: 'Excel' },
  { value: 'json', label: 'JSON' },
];

function FormatChoice({
  value,
  onChange,
}: {
  readonly value: ExportFormat;
  readonly onChange: (format: ExportFormat) => void;
}) {
  return <Choice label="Format" value={value} options={formats} onChange={onChange} />;
}

/** A labelled row of mutually exclusive options. */
function Choice<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: Value;
  readonly options: readonly { readonly value: Value; readonly label: string }[];
  readonly onChange: (value: Value) => void;
}) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <ToggleGroup
        aria-label={label}
        value={[value]}
        onValueChange={([next]) => {
          if (next) onChange(next);
        }}
      >
        {options.map((option) => (
          <ToggleGroupItem key={option.value} value={option.value}>
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

const summaryOptions: readonly { readonly value: RelatedSummary; readonly label: string }[] = [
  { value: 'names', label: 'Names' },
  { value: 'count', label: 'Count' },
];

function SummarySelect({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: RelatedSummary;
  readonly onChange: (value: RelatedSummary) => void;
}) {
  return (
    <Select
      items={summaryOptions}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {summaryOptions.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// Status is loaded per item as cells come into view, so a file cannot hold it for every row.
function StatusNote({ columnVisibility }: Pick<ColumnsShown, 'columnVisibility'>) {
  if (columnVisibility.$status === false) return null;
  return <Note>Publication status is not exported.</Note>;
}

/** Says that the file may lack rows, or hold wrong ones, because collections it needs are missing. */
function IncompleteNote({
  view,
  root,
  nodes,
  filterReads,
}: {
  readonly view: ExportView;
  readonly root: CollectionNode;
  /** The collections whose items the file holds. */
  readonly nodes: readonly CollectionNode[];
  /** The collections read by the view's filters, if they choose the file's rows. */
  readonly filterReads: FilterReads;
}) {
  const { schemas } = view.loadedView;
  // Tables below the root have a search and filters of their own.
  const tableReads = nodes
    .filter((node) => node !== root)
    .flatMap((node) =>
      collectionsRead(
        { node, root, schemas },
        node.presentation.filters,
        node.presentation.freeText,
      ),
    );
  const needed = [...new Set([...nodes, ...filterReads.collections, ...tableReads])];
  const tested = nodes
    .filter((node) => node !== root)
    .flatMap((node) => publicationsRead(node, node.presentation.filters));
  const unknown = withoutPublications(
    [...new Set([...filterReads.publications, ...tested])],
    view.graph,
  );
  const { loading, failed, partial } = nodesByLoadState(needed, view.loadedView, view.scope);
  const problems = [
    ...(loading.length > 0 ? [`${listNames(loading)} still loading.`] : []),
    ...(failed.length > 0 ? [`${listNames(failed)} couldn’t load.`] : []),
    ...(partial.length > 0 ? [`${listNames(partial)} loaded only in part.`] : []),
    ...(unknown.length > 0
      ? [`The publication status of ${listNames(unknown)} couldn’t load.`]
      : []),
  ];
  if (problems.length === 0) return null;
  return (
    <p
      className="m-0 rounded-md border border-warning-border bg-warning px-2.5 py-1.5 text-xs leading-relaxed text-warning-foreground"
      role="status"
    >
      {problems.join(' ')} The file may miss items or include ones that don’t match.
    </p>
  );
}

function UnnamedColumnsNote({
  view,
  root,
  node,
  columns,
}: {
  readonly view: ExportView;
  readonly root: CollectionNode;
  readonly node: CollectionNode;
  readonly columns: readonly ContentValueColumn[];
}) {
  const { loading, failed, partial } = unnamedColumns(view, root, node, columns);
  return (
    <>
      {loading.length > 0 ? (
        <Note>Names for {listText(loading)} are still loading, so the file would hold ZUIDs.</Note>
      ) : null}
      {failed.length > 0 ? (
        <Note>Names for {listText(failed)} couldn’t load, so the file would hold ZUIDs.</Note>
      ) : null}
      {partial.length > 0 ? (
        <Note>Some {listText(partial)} names are unavailable. Those values use ZUIDs.</Note>
      ) : null}
    </>
  );
}

function Note({ children }: { readonly children: ReactNode }) {
  return (
    <p className="m-0 rounded-md border border-border bg-surface-control px-2.5 py-1.5 text-xs leading-relaxed text-muted-foreground">
      {children}
    </p>
  );
}

/** Settles once the browser has painted what React just rendered. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

function cutCellsNote(count: number): readonly string[] {
  if (count === 0) return [];
  const cells = count === 1 ? '1 cell was' : `${formatCount(count)} cells were`;
  return [
    `${cells} cut to Excel’s ${formatCount(excelCellLimit)}-character limit. CSV and JSON keep the full text.`,
  ];
}

function ExportFooter({
  subject,
  warning,
  view,
  format,
  request,
  onExported,
}: {
  readonly subject: string;
  /** Stays beside the download button while the options scroll. */
  readonly warning: ReactNode;
  readonly view: ExportView;
  readonly format: ExportFormat;
  readonly request: ExportRequest;
} & PanelProps) {
  const baseName = exportBaseName(subject, view.scope, new Date());
  const rowCount = request.rows.length;
  const columnCount = exportHeaders(request).length;
  const formatLabel = formats.find((option) => option.value === format)?.label;
  const [preparing, setPreparing] = useState(false);
  const [problem, setProblem] = useState<string>();
  const summary = `${plural(rowCount, 'row', 'rows')}, ${plural(columnCount, 'column', 'columns')}`;

  // The file is built here, on download, because a large one takes a while. Building it holds the
  // page, so the button says so first.
  async function download() {
    if (preparing) return;
    setPreparing(true);
    setProblem(undefined);
    await nextPaint();
    try {
      const file = exportFile(exportTable(view, request), format, subject, baseName);
      saveFile(file);
      toast.success(`Downloaded ${file.name}`, {
        description: [summary, ...cutCellsNote(file.cutCells)].join('. '),
      });
      onExported();
    } catch (error) {
      setProblem(
        `The file could not be created: ${error instanceof Error ? error.message : String(error)}. Try fewer rows or columns, or CSV.`,
      );
    }
    setPreparing(false);
  }

  return (
    <div className="grid shrink-0 gap-2 border-t border-border bg-surface-subtle p-3.5">
      {warning}
      <p className="m-0 text-xs text-muted-foreground tabular-nums">
        {rowCount === 0
          ? 'No rows to export.'
          : columnCount === 0
            ? 'No columns to export.'
            : summary}
      </p>
      <p className="m-0 truncate font-mono text-[11px] text-content-subtle">
        {baseName}.{format}
      </p>
      <Button
        disabled={rowCount === 0 || columnCount === 0}
        aria-disabled={preparing}
        onClick={() => void download()}
      >
        {preparing ? (
          <LoaderCircle size={15} className="motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <Download size={15} aria-hidden="true" />
        )}{' '}
        {preparing ? `Preparing ${formatLabel}…` : `Download ${formatLabel}`}
      </Button>
      {problem ? (
        <p className="m-0 text-xs text-destructive" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
