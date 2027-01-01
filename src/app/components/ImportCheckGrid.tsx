import { CornerDownLeft, FileWarning } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { FieldZuid } from '../../domain';
import {
  blankLineText,
  describeLine,
  isDropped,
  isHeaderLine,
  issueKey,
  issueWithAdvice,
  type ColumnCheck,
  type FileLine,
  type ImportCheck,
  type RowIssue,
  type RowOutcome,
  unreadLineText,
} from '../../import-check';
import { listKeys } from '../lib/list-keys';
import { cn, formatCount, plural } from '../lib/utils';
import { Button } from './ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { TooltipTrigger } from './ui/tooltip';

const outcomeStripe: Readonly<Record<RowOutcome, string>> = {
  created: 'bg-emerald-500/70',
  'at-risk': 'bg-amber-400',
  rejected: 'bg-destructive',
};

const linesPerPage = 200;

type KeptColumn = Extract<ColumnCheck, { readonly status: 'kept' }>;

/** What the chosen finding is about. */
interface GridFocus {
  /** Header indexes. */
  readonly columns: ReadonlySet<number>;
  /** The problem its cells have, from `issueKey`. */
  readonly issueKey: string | undefined;
}

const gutterWidth = 64;
/** Lines scrolled to stay clear of the sticky header. */
const headerMargin = 'scroll-mt-[4.625rem] scroll-mb-4';

/** Scrolls sideways to the middle of a cell that the gutter or an edge of the table hides. */
function revealSideways(scroller: HTMLElement, cell: Element) {
  const frame = scroller.getBoundingClientRect();
  const { left, right, width } = cell.getBoundingClientRect();
  const start = frame.left + gutterWidth;
  const end = frame.left + scroller.clientWidth;
  if (left >= start && right <= end) return;
  const middle = Math.max(0, (end - start - width) / 2);
  scroller.scrollBy({ left: left - start - middle });
}

/** The file as a table: one row per record, blank line or unreadable line, marked by outcome. */
export function ImportCheckGrid({
  check,
  filter,
  lines,
  selectedLine,
  onSelect,
  onStep,
  onClose,
  highlight,
  focus,
  onMap,
  empty,
}: {
  readonly check: ImportCheck;
  /** Identifies what chose the lines; another filter starts at its first page. */
  readonly filter: string;
  readonly lines: readonly FileLine[];
  readonly selectedLine: number | undefined;
  /** Opens or closes a line's details. */
  readonly onSelect: (line: number, byKeyboard: boolean) => void;
  /** Moves the open details, and focus, to another line. */
  readonly onStep: (line: number) => void;
  /** Closes the details of a line that is no longer on the page. */
  readonly onClose: () => void;
  /** Maps a column header to a field, or to none. */
  readonly onMap: (header: string, field: FieldZuid | undefined) => void;
  /** Text to mark in cells. */
  readonly highlight?: string;
  /** The columns and cells to emphasise and scroll to. */
  readonly focus: GridFocus | undefined;
  /** Shown instead of “Nothing matches.” when no line is shown. */
  readonly empty?: ReactNode;
}) {
  // The lines are one Tab stop: the open line, else the last focused one, else the first.
  // Arrow keys, Home and End move between lines.
  const [focusedLine, setFocusedLine] = useState<number>();
  const keysHint = useId();
  const pageOf = (line: number | undefined) => {
    const index = lines.findIndex((entry) => entry.line === line);
    return index < 0 ? undefined : Math.floor(index / linesPerPage);
  };
  const [page, setPage] = useState(() => pageOf(selectedLine) ?? 0);
  // Selecting a line on another page, e.g. with Go to row, opens that page.
  const [pagedTo, setPagedTo] = useState(selectedLine);
  if (pagedTo !== selectedLine) {
    setPagedTo(selectedLine);
    setPage(pageOf(selectedLine) ?? page);
  }
  const headerProblem = check.fileProblems.some(({ line }) => isHeaderLine(check.parsed, line));
  const [shownFilter, setShownFilter] = useState(filter);
  if (shownFilter !== filter) {
    setShownFilter(filter);
    setFocusedLine(undefined);
    setPage(pageOf(selectedLine) ?? 0);
  }
  const scroller = useRef<HTMLDivElement>(null);
  // Other lines start at the top, at the first cell that made them match; the left edge otherwise.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    element.scrollTo({ top: 0 });
    const target = element.querySelector('[data-found], mark, th[data-focused]');
    if (target) revealSideways(element, target);
    else element.scrollTo({ left: 0 });
  }, [filter]);
  useLayoutEffect(() => {
    const element = scroller.current;
    const row = element?.querySelector(`tr[data-line="${selectedLine}"]`);
    if (!element || !row) return;
    row.scrollIntoView({ block: 'nearest' });
    const target =
      row.querySelector('mark') ??
      row.querySelector('[data-found]') ??
      row.querySelector('[data-primary]');
    if (target) revealSideways(element, target);
  }, [selectedLine]);
  const pageCount = Math.max(1, Math.ceil(lines.length / linesPerPage));
  const pageIndex = Math.min(page, pageCount - 1);
  const pageLines = lines.slice(pageIndex * linesPerPage, (pageIndex + 1) * linesPerPage);
  const openPage = (next: number) => {
    setPage(next);
    onClose();
    scroller.current?.scrollTo({ top: 0 });
  };
  const shown = (line: number | undefined) =>
    line !== undefined && pageLines.some((entry) => entry.line === line);
  const tabStop = shown(selectedLine)
    ? selectedLine
    : shown(focusedLine)
      ? focusedLine
      : pageLines[0]?.line;
  return (
    <>
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-auto"
        role="region"
        aria-label={`Lines of ${check.fileName}`}
        tabIndex={0}
      >
        <span id={keysHint} hidden>
          Arrow keys move between lines; Enter opens a line’s details.
        </span>
        <table className="w-max min-w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr>
              <th
                scope="col"
                className={cn(
                  'border-border bg-surface-header text-muted-foreground sticky top-0 left-0 z-30 w-16 border-r border-b px-3 py-2 text-right font-mono font-normal',
                  headerProblem &&
                    'text-destructive shadow-[inset_3px_0_0_var(--color-destructive)]',
                )}
              >
                <span className="sr-only">Line </span>
                {check.parsed.headerLine}
                <span className="sr-only">, the header</span>
              </th>
              {check.columns.map((column) => (
                <ColumnHeader
                  key={column.index}
                  column={column}
                  check={check}
                  focused={focus?.columns.has(column.index) ?? false}
                  onMap={onMap}
                />
              ))}
            </tr>
          </thead>
          <tbody
            onFocus={(event) => {
              const line = (event.target as HTMLElement).closest<HTMLElement>('tr[data-line]');
              if (line) setFocusedLine(Number(line.dataset.line));
            }}
            onKeyDown={(event) => {
              const move = listKeys[event.key];
              if (!move) return;
              // Open details follow the arrow keys, onto other pages too.
              if (selectedLine !== undefined) {
                const from = lines.findIndex((entry) => entry.line === focusedLine);
                const next = lines[move(from, lines.length)];
                event.preventDefault();
                if (next) onStep(next.line);
                return;
              }
              const buttons = [
                ...event.currentTarget.querySelectorAll<HTMLElement>('tr[data-line] > th button'),
              ];
              const index = buttons.indexOf(event.target as HTMLElement);
              if (index < 0) return;
              event.preventDefault();
              buttons[move(index, buttons.length)]?.focus();
            }}
          >
            {pageLines.map((entry) => (
              <GridRow
                key={entry.line}
                entry={entry}
                check={check}
                tabbable={entry.line === tabStop}
                keysHint={keysHint}
                selected={entry.line === selectedLine}
                onSelect={onSelect}
                highlight={highlight}
                focus={focus}
              />
            ))}
          </tbody>
        </table>
        {lines.length === 0
          ? (empty ?? (
              <p className="text-muted-foreground p-8 text-center text-sm">Nothing matches.</p>
            ))
          : null}
      </div>
      {pageCount > 1 ? (
        <nav
          className="border-border text-muted-foreground flex min-h-12 items-center justify-end gap-2 border-t px-3 py-2 text-xs"
          aria-label="Pages of lines"
        >
          <Button
            variant="outline"
            disabled={pageIndex === 0}
            focusableWhenDisabled
            onClick={() => openPage(pageIndex - 1)}
          >
            Previous
          </Button>
          <span className="text-foreground/80">
            Page {formatCount(pageIndex + 1)} of {formatCount(pageCount)}
          </span>
          <Button
            variant="outline"
            disabled={pageIndex === pageCount - 1}
            focusableWhenDisabled
            onClick={() => openPage(pageIndex + 1)}
          >
            Next
          </Button>
        </nav>
      ) : null}
    </>
  );
}

function columnTooltip(column: ColumnCheck, check: ImportCheck): string {
  if (column.status === 'shadowed') {
    return 'A later column has the same name. Zesty keys cells by header, so this column is lost.';
  }
  const { field, pathPart } = column;
  if (!field && !pathPart) {
    return 'No field is chosen for this column, so Zesty drops it without a warning.';
  }
  const filled = `${formatCount(column.filled)} of ${plural(check.rows.length, 'row', 'rows')} filled`;
  if (!field) {
    return `Becomes each page’s URL: lowercased, “&” becomes “and”, every other character becomes “-”. ${filled}.`;
  }
  const type = (field.datatype ?? field.kind).replaceAll('_', ' ');
  const path = pathPart ? ' Also becomes each page’s URL.' : '';
  return `→ ${field.label} (${type}${field.required ? ', required' : ''}).${path} ${filled}.`;
}

function ColumnHeader({
  column,
  check,
  focused,
  onMap,
}: {
  readonly column: ColumnCheck;
  readonly check: ImportCheck;
  readonly focused: boolean;
  readonly onMap: (header: string, field: FieldZuid | undefined) => void;
}) {
  const dropped = isDropped(column);
  const hintId = `import-column-${column.index}-hint`;
  return (
    <th
      scope="col"
      data-focused={focused || undefined}
      className={cn(
        'border-border bg-surface-header sticky top-0 z-20 min-w-40 border-r border-b p-0 text-left align-top font-normal',
        // Laid over the opaque background, so rows don't show through while scrolling.
        focused &&
          'bg-linear-to-r from-primary/15 to-primary/15 shadow-[inset_0_-2px_0_var(--color-primary)]',
      )}
    >
      <div className="px-3 pt-2">
        {/* Only as wide as the name, so the tooltip appears over it, not over a wide column.
            Not a Tab stop: the field select below carries the same text as its description. */}
        <span id={hintId} className="sr-only">
          {columnTooltip(column, check)}
        </span>
        <TooltipTrigger
          text={columnTooltip(column, check)}
          render={<div className="inline-flex max-w-full items-center gap-1.5" />}
        >
          <span
            className={cn(
              'block truncate font-mono text-xs font-semibold',
              dropped ? 'text-muted-foreground line-through' : 'text-foreground',
            )}
          >
            {column.header}
          </span>
          {column.status === 'kept' && column.pathPart ? (
            <span className="bg-primary/15 text-primary shrink-0 rounded px-1 text-[10px]">
              URL
            </span>
          ) : null}
        </TooltipTrigger>
      </div>
      <div className="px-2 pt-1 pb-2">
        {column.status === 'shadowed' ? (
          <p className="text-muted-foreground px-1 py-1.5 text-xs italic">Duplicate header</p>
        ) : (
          <FieldSelect column={column} check={check} hintId={hintId} onMap={onMap} />
        )}
      </div>
    </th>
  );
}

/** The field a column fills, chosen like in Zesty's import screen. */
function FieldSelect({
  column,
  check,
  hintId,
  onMap,
}: {
  readonly column: KeptColumn;
  readonly check: ImportCheck;
  /** The column's explanation, read with the select. */
  readonly hintId: string;
  readonly onMap: (header: string, field: FieldZuid | undefined) => void;
}) {
  const { fields } = check.schema;
  const mappedFrom = new Map(
    [...check.mapping.fields].map(([header, field]) => [field, header] as const),
  );
  return (
    <Select
      items={[
        { value: null, label: 'None' },
        ...fields.map((field) => ({ value: field.id, label: field.label })),
      ]}
      value={column.field?.id ?? null}
      onValueChange={(next) => onMap(column.header, next ?? undefined)}
    >
      <SelectTrigger
        size="sm"
        className={cn(
          // Clears the sticky gutter when focus scrolls to it.
          'h-7 w-full scroll-ml-18',
          isDropped(column) && 'text-muted-foreground',
        )}
        aria-label={`Field for column ${column.header}`}
        aria-describedby={hintId}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false}>
        <SelectItem value={null}>None</SelectItem>
        {fields.map((field) => {
          const from = mappedFrom.get(field.id);
          return (
            <SelectItem key={field.id} value={field.id}>
              {field.label}
              {field.required ? <span className="text-muted-foreground"> *</span> : null}
              {from !== undefined && from !== column.header ? (
                <span className="text-muted-foreground font-mono text-xs"> · from {from}</span>
              ) : null}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

function GridRow({
  entry,
  check,
  tabbable,
  keysHint,
  selected,
  onSelect,
  highlight,
  focus,
}: {
  readonly entry: FileLine;
  readonly check: ImportCheck;
  readonly tabbable: boolean;
  readonly keysHint: string;
  readonly selected: boolean;
  readonly onSelect: (line: number, byKeyboard: boolean) => void;
  readonly highlight: string | undefined;
  readonly focus: GridFocus | undefined;
}) {
  const rowClass = cn(
    'group cursor-pointer',
    headerMargin,
    selected ? 'bg-primary/10' : 'hover:bg-surface-hover',
  );
  // A click without a pointer comes from the keyboard.
  const select = (event: MouseEvent) => onSelect(entry.line, event.detail === 0);
  if (entry.kind !== 'record') {
    const blank = entry.kind === 'blank';
    const description = blank ? blankLineText : unreadLineText(entry.problem);
    return (
      <tr data-line={entry.line} className={rowClass} onClick={select}>
        <Gutter
          lines={[entry.line]}
          stripe={blank ? undefined : outcomeStripe.rejected}
          struck={blank}
          tabbable={tabbable}
          keysHint={keysHint}
          selected={selected}
          label={describeLine(entry)}
        />
        <td
          colSpan={check.columns.length}
          className={cn(
            'border-border/60 h-8 border-b p-0',
            blank
              ? 'bg-[repeating-linear-gradient(135deg,transparent_0_7px,color-mix(in_oklab,var(--color-border)_70%,transparent)_7px_8px)]'
              : 'bg-destructive/10',
          )}
        >
          <span
            className={cn(
              'sticky left-16 inline-flex items-center gap-1.5 px-3 text-[11px] italic',
              blank ? 'text-muted-foreground' : 'text-destructive',
            )}
          >
            {blank ? (
              <span className="bg-background/80 rounded px-1.5 py-0.5 not-italic">
                {description}
              </span>
            ) : (
              <>
                <FileWarning size={12} aria-hidden="true" />
                {description}
              </>
            )}
          </span>
        </td>
      </tr>
    );
  }

  const { row, problem } = entry;
  const lineNumbers = Array.from({ length: row.record.lineSpan }, (_, index) => entry.line + index);
  const { primary } = row;
  // Of a cell's problems, the one the chosen finding is about.
  const issueIn = (column: ColumnCheck) => {
    if (column.status === 'shadowed') return undefined;
    const issues = row.issues.filter((issue) => issue.column === column.header);
    return issues.find((issue) => issueKey(issue) === focus?.issueKey) ?? issues[0];
  };
  return (
    <tr data-line={entry.line} className={rowClass} onClick={select}>
      <Gutter
        lines={lineNumbers}
        stripe={problem ? outcomeStripe.rejected : outcomeStripe[row.outcome]}
        tabbable={tabbable}
        keysHint={keysHint}
        selected={selected}
        label={describeLine(entry)}
      />
      {check.columns.map((column) => (
        <Cell
          key={column.index}
          column={column}
          value={row.record.cells[column.index] ?? ''}
          issue={issueIn(column)}
          primary={primary !== undefined && issueIn(column) === primary}
          fileProblem={problem !== undefined}
          highlight={highlight}
          focused={focus?.columns.has(column.index) ?? false}
          found={focus?.issueKey !== undefined && hasKey(issueIn(column), focus.issueKey)}
        />
      ))}
    </tr>
  );
}

const hasKey = (issue: RowIssue | undefined, key: string) =>
  issue !== undefined && issueKey(issue) === key;

function Gutter({
  lines,
  stripe,
  struck = false,
  tabbable,
  keysHint,
  selected,
  label,
}: {
  readonly lines: readonly number[];
  readonly stripe: string | undefined;
  readonly struck?: boolean;
  readonly tabbable: boolean;
  /** The id of the text that explains the arrow keys. */
  readonly keysHint: string;
  readonly selected: boolean;
  readonly label: string;
}) {
  return (
    <th
      scope="row"
      className={cn(
        'border-border bg-card sticky left-0 z-10 border-r border-b p-0 text-right align-top font-mono font-normal',
        selected ? 'bg-linear-to-r from-primary/15 to-primary/15' : 'group-hover:bg-surface-hover',
      )}
    >
      <button
        type="button"
        aria-label={label}
        aria-pressed={selected}
        tabIndex={tabbable ? 0 : -1}
        aria-describedby={keysHint}
        className={cn(
          'focus-visible:ring-ring/45 relative block w-16 cursor-pointer px-3 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-inset',
          headerMargin,
        )}
      >
        {stripe ? (
          <span
            className={cn('absolute inset-y-0 left-0', selected ? 'w-1' : 'w-[3px]', stripe)}
            aria-hidden="true"
          />
        ) : null}
        {lines.map((line) => (
          <span
            key={line}
            className={cn(
              'block leading-5 tabular-nums',
              selected ? 'text-foreground' : 'text-muted-foreground',
              struck && 'line-through opacity-70',
            )}
          >
            {line}
          </span>
        ))}
      </button>
    </th>
  );
}

function Cell({
  column,
  value,
  issue,
  fileProblem,
  highlight,
  focused,
  primary,
  found,
}: {
  readonly column: ColumnCheck;
  readonly value: string;
  readonly issue: RowIssue | undefined;
  /** The issue decides the row's outcome. */
  readonly primary: boolean;
  /** The issue is the one the chosen finding is about. */
  readonly found: boolean;
  readonly fileProblem: boolean;
  readonly highlight: string | undefined;
  readonly focused: boolean;
}) {
  const parts = value.split('\n').map((part) => fromMatch(part, highlight));
  const content =
    value.trim() === '' && issue ? (
      <span className="text-destructive/80 italic">empty</span>
    ) : parts.length === 1 ? (
      // Most cells, so one element instead of the two that line breaks need.
      <span className="block truncate leading-5">
        <Highlighted text={parts[0]!} query={highlight} />
      </span>
    ) : (
      parts.map((part, index) => (
        <span key={index} className="flex items-center gap-1 leading-5">
          <span className="truncate">
            <Highlighted text={part} query={highlight} />
          </span>
          {index < parts.length - 1 ? (
            <CornerDownLeft size={11} className="text-primary shrink-0" aria-label="line break" />
          ) : null}
        </span>
      ))
    );
  const tone = issue ? (issue.certainty === 'possible' ? 'at-risk' : 'rejected') : undefined;
  return (
    <td
      data-primary={primary || undefined}
      data-found={found || undefined}
      className={cn(
        'border-border/60 relative max-w-64 border-r border-b p-0 align-top',
        isDropped(column) && 'text-muted-foreground/60',
        tone === 'rejected' && 'bg-destructive/25 text-rose-100',
        tone === 'at-risk' && 'bg-amber-500/20 text-amber-100',
        fileProblem && 'bg-destructive/10',
        focused && !tone && 'bg-primary/5',
      )}
    >
      {issue ? (
        <TooltipTrigger
          text={issueWithAdvice(issue)}
          render={<span className="block px-3 py-1.5 outline-none" tabIndex={-1} />}
        >
          <span
            className={cn(
              'absolute top-0 right-0 size-0 border-4 border-b-transparent border-l-transparent',
              tone === 'rejected'
                ? 'border-t-destructive border-r-destructive'
                : 'border-t-amber-400 border-r-amber-400',
            )}
            aria-hidden="true"
          />
          {content}
        </TooltipTrigger>
      ) : (
        <span className="block px-3 py-1.5">{content}</span>
      )}
    </td>
  );
}

/** Skips to a match that the end of the cell would cut off; the details show the whole value. */
function fromMatch(text: string, query: string | undefined): string {
  const needle = query?.trim().toLowerCase();
  const at = needle ? text.toLowerCase().indexOf(needle) : -1;
  return at > 24 ? `…${text.slice(at - 12)}` : text;
}

/** Marks every case-insensitive occurrence of `query` in `text`. */
function Highlighted({
  text,
  query,
}: {
  readonly text: string;
  readonly query: string | undefined;
}) {
  const needle = query?.trim().toLowerCase();
  if (!needle) return text;
  const parts: ReactNode[] = [];
  const haystack = text.toLowerCase();
  let from = 0;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, from)) {
    parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="bg-primary/35 text-foreground rounded-sm">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return parts;
}
