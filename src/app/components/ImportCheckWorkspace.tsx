import { CircleAlert, CircleCheck, Columns3, FileSpreadsheet, Search, X } from 'lucide-react';
import {
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import type { CollectionCatalogEntry } from '../../domain';
import {
  fileLines,
  canBePathPart,
  describeFileProblem,
  findingColumns,
  findingsBesideRows,
  isHeaderLine,
  mapColumn,
  matchesLineQuery,
  needsAttention,
  parseLineQuery,
  summarize,
  takesAnyLine,
  type Finding,
  type ImportCheck as Check,
  type ImportMapping,
} from '../../import-check';
import { cn, formatCount, listText, plural } from '../lib/utils';
import { ImportFileName } from './ImportFileName';
import { ImportCheckDetails } from './ImportCheckDetails';
import { ImportCheckExport } from './ImportCheckExport';
import { ImportCheckGrid } from './ImportCheckGrid';
import { GroupList, Headline } from './ImportCheckSummary';
import { MissingDataNotice, RetryButton } from './IncompleteViewNotice';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { TooltipTrigger } from './ui/tooltip';

/** The results of a check: a summary, the lines of the file, and the details of one line. */
export function ImportCheckWorkspace({
  check,
  collection,
  focusOnOpen,
  openedFrom,
  onReplaceFile,
  onChange,
  onMappingChange,
  onRetry,
}: {
  readonly check: Check;
  readonly collection: CollectionCatalogEntry;
  /** What takes focus when the results open, unless it is elsewhere by then. */
  readonly focusOnOpen: 'headline' | 'change';
  /** What had focus when the file was chosen, e.g. the tab before a drop. */
  readonly openedFrom: Element | null;
  readonly onReplaceFile: () => void;
  /** Chooses another collection. */
  readonly onChange: () => void;
  readonly onMappingChange: (mapping: ImportMapping) => void;
  /** Reads the related collections that couldn't be read. */
  readonly onRetry: () => Promise<void>;
}) {
  const groups = useMemo(() => summarize(check), [check]);
  const lines = useMemo(() => fileLines(check), [check]);
  const [findingId, setFindingId] = useState<string>();
  const [showAll, setShowAll] = useState(
    () => !lines.some((line) => needsAttention(line, check.fileRejected)),
  );
  const [search, setSearch] = useState('');
  // The line whose details are open; opened from the keyboard, they take focus.
  const [opened, setOpened] = useState<{ readonly line: number; readonly byKeyboard: boolean }>();
  // Where Go to row came from, so Back can restore that line and its filter.
  const [returnTo, setReturnTo] = useState<{
    readonly line: number;
    readonly findingId: string | undefined;
    readonly search: string;
    readonly showAll: boolean;
  }>();
  const headline = useRef<HTMLHeadingElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const opensFocus = useEffectEvent(() => {
    if (![document.body, openedFrom].includes(document.activeElement)) return;
    (focusOnOpen === 'change' ? changeButton : headline).current?.focus();
  });
  useEffect(() => opensFocus(), []);
  const contents = useRef<HTMLElement>(null);
  const summary = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  const finding = groups.flatMap((group) => group.findings).find((item) => item.id === findingId);
  // Typing stays quick in a file of any length; the lines follow.
  const shownSearch = useDeferredValue(search);
  const query = useMemo(() => parseLineQuery(shownSearch), [shownSearch]);
  const visible = useMemo(
    () =>
      lines.filter((line) => {
        if (query.kind !== 'none') return matchesLineQuery(line, query);
        if (finding?.lines) return takesAnyLine(line, finding.lines);
        return finding !== undefined || showAll || needsAttention(line, check.fileRejected);
      }),
    [check, finding, lines, query, showAll],
  );
  // A filter can hide the chosen line; its details close with it.
  const selected = opened && visible.find((line) => line.line === opened.line);
  const openLine = selected?.line;
  const focus = useMemo(
    () => finding && { columns: findingColumns(check, finding), issueKey: finding.issueKey },
    [check, finding],
  );
  const attentionCount = useMemo(
    () => lines.filter((line) => needsAttention(line, check.fileRejected)).length,
    [check, lines],
  );

  function closeLine() {
    setOpened(undefined);
    setReturnTo(undefined);
  }

  function pick(id: string) {
    setFindingId((current) => (current === id ? undefined : id));
    setSearch('');
    closeLine();
  }

  // Focus on a row's gutter button, e.g. after Go to row or closing its details.
  function focusRow(line: number) {
    requestAnimationFrame(() =>
      contents.current?.querySelector<HTMLElement>(`tr[data-line="${line}"] button`)?.focus(),
    );
  }

  function selectLine(line: number, byKeyboard: boolean) {
    setOpened(openLine === line ? undefined : { line, byKeyboard });
    setReturnTo(undefined);
    if (!byKeyboard || openLine === line) focusRow(line);
  }

  function jumpToRow(row: number) {
    const target = check.rows[row - 1];
    if (!target || openLine === undefined) return;
    const line = target.record.line;
    setReturnTo({ line: openLine, findingId, search, showAll });
    if (!visible.some((candidate) => candidate.line === line)) {
      setFindingId(undefined);
      setSearch('');
      setShowAll(true);
    }
    setOpened({ line, byKeyboard: false });
    focusRow(line);
  }

  function goBack() {
    if (!returnTo) return;
    setFindingId(returnTo.findingId);
    setSearch(returnTo.search);
    setShowAll(returnTo.showAll);
    setOpened({ line: returnTo.line, byKeyboard: false });
    setReturnTo(undefined);
    focusRow(returnTo.line);
  }

  // Leaves a reason's lines and puts focus back on that reason in the summary.
  function clearFinding() {
    const id = findingId;
    setFindingId(undefined);
    requestAnimationFrame(() =>
      [...(summary.current?.querySelectorAll<HTMLElement>('[data-finding]') ?? [])]
        .find(({ dataset }) => dataset.finding === id)
        ?.focus(),
    );
  }

  // Goes to the lines' Tab stop.
  function focusFirstLine() {
    contents.current?.querySelector<HTMLElement>('tr[data-line] button[tabindex="0"]')?.focus();
  }

  // What the table says when no line is shown; the heading already counts the matches.
  const emptyNote = (text: string) => (
    <p className="text-muted-foreground p-8 text-center text-sm">{text}</p>
  );
  const unread = check.unchecked
    .filter(({ because }) => because === 'failed')
    .map(({ label }) => label);
  const headerProblem = check.fileProblems.find(({ line }) => isHeaderLine(check.parsed, line));
  const gridEmpty =
    query.kind === 'none' && headerProblem ? (
      emptyNote(`${describeFileProblem(headerProblem)} That line is the header.`)
    ) : query.kind === 'line' && isHeaderLine(check.parsed, query.line) ? (
      emptyNote(`Line ${query.line} is the header, above.`)
    ) : lines.length === 0 ? (
      emptyNote(`${emptyFileText(check)} Choose another file with Replace file.`)
    ) : query.kind === 'text' ? (
      emptyNote('Search looks in cell text. Type “line 12” or “row 12” to go to a line.')
    ) : query.kind === 'line' ? (
      emptyNote(`The file has no line ${query.line}.`)
    ) : query.kind === 'row' ? (
      emptyNote(`The file has no row ${query.row}.`)
    ) : !finding && !showAll ? (
      <NothingNeedsAttention
        otherFindings={findingsBesideRows(check, groups).length}
        totalLines={check.funnel.dataLines}
        onShowAll={() => setShowAll(true)}
      />
    ) : undefined;

  return (
    <div
      className="flex h-[calc(100vh-72px)] flex-col"
      // Escape closes line details, then leaves a reason's lines, unless a menu or list takes it.
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        if ((event.target as HTMLElement).closest('[role="listbox"], [role="menu"]')) return;
        if (openLine !== undefined) {
          closeLine();
          focusRow(openLine);
          return;
        }
        if (findingId !== undefined) clearFinding();
      }}
    >
      <header className="border-border flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2.5">
        <p className="flex min-w-0 items-center gap-2 text-sm">
          <FileSpreadsheet
            size={16}
            className="text-muted-foreground shrink-0"
            aria-hidden="true"
          />
          <span className="flex min-w-0 font-medium">
            <ImportFileName name={check.fileName} />
          </span>
          <HeaderLink onClick={onReplaceFile}>Replace file</HeaderLink>
          <span className="text-muted-foreground" aria-label="into">
            →
          </span>
          <span className="truncate font-medium">{collection.label}</span>
          <HeaderLink ref={changeButton} aria-label="Change collection" onClick={onChange}>
            Change
          </HeaderLink>
        </p>
        {collection.type === 'pageset' ? (
          <PathPartSelect check={check} onMappingChange={onMappingChange} />
        ) : null}
        <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
          <label className="relative flex flex-1 items-center sm:w-56 sm:flex-none xl:w-80">
            <Search
              className="text-muted-foreground absolute left-3"
              size={15}
              aria-hidden="true"
            />
            <Input
              ref={searchInput}
              type="search"
              className="pr-9 pl-9 [&::-webkit-search-cancel-button]:hidden"
              aria-label="Search the file"
              placeholder="Find a value or “line 12”"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setFindingId(undefined);
                closeLine();
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' && search === shownSearch) {
                  event.preventDefault();
                  focusFirstLine();
                }
                if (event.key !== 'Enter') return;
                // Reads what is typed now; the lines may still be catching up.
                const typed = parseLineQuery(search);
                const first =
                  typed.kind === 'none'
                    ? undefined
                    : lines.find((line) => matchesLineQuery(line, typed));
                if (first) setOpened({ line: first.line, byKeyboard: true });
              }}
            />
            {search ? (
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/45 absolute right-2.5 grid size-5 place-items-center rounded outline-none focus-visible:ring-2"
                aria-label="Clear search"
                onClick={() => {
                  setSearch('');
                  searchInput.current?.focus();
                }}
              >
                <X size={14} />
              </button>
            ) : null}
          </label>
          <ImportCheckExport check={check} groups={groups} collectionLabel={collection.label} />
        </div>
      </header>
      {unread.length > 0 ? (
        <MissingDataNotice>
          <p className="m-0">
            <strong>{listText(unread)} couldn’t be read.</strong>{' '}
            {unread.length === 1 ? 'Its' : 'Their'} ZUIDs weren’t checked.
          </p>
          <RetryButton onRetry={onRetry} finalFocus={searchInput} />
        </MissingDataNotice>
      ) : null}
      <div
        className={cn(
          // The summary keeps a column at every width, so the lines stay in view at 960px.
          'grid min-h-0 flex-1 grid-cols-[15rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] xl:grid-cols-[20rem_minmax(0,1fr)]',
          selected && 'xl:grid-cols-[20rem_minmax(0,1fr)_19rem]',
        )}
      >
        <nav
          ref={summary}
          className="border-border min-h-0 overflow-y-auto border-r pb-4"
          aria-label="Summary"
        >
          <Headline check={check} titleRef={headline} />
          {visible.length > 0 ? (
            <Button
              variant="outline"
              size="sm"
              className="sr-only focus-visible:not-sr-only focus-visible:mx-4 focus-visible:mt-3 focus-visible:h-7 focus-visible:px-2.5"
              onClick={focusFirstLine}
            >
              Skip to lines
            </Button>
          ) : null}
          {lines.length === 0 && !check.fileRejected ? (
            <p className="text-muted-foreground px-4 pt-4 text-sm">{emptyFileText(check)}</p>
          ) : groups.length === 0 ? (
            <p className="text-muted-foreground px-4 pt-4 text-sm">
              No problems found. Zesty should import every row.
            </p>
          ) : (
            groups.map((group) => (
              <GroupList key={group.id} group={group} selectedId={findingId} onPick={pick} />
            ))
          )}
        </nav>
        <section
          ref={contents}
          className="flex min-h-0 min-w-0 flex-col"
          aria-label="File contents"
        >
          <GridHeading
            finding={finding}
            search={query.kind === 'none' ? undefined : shownSearch.trim()}
            shown={visible.length}
            showAll={showAll}
            attentionCount={attentionCount}
            totalLines={check.funnel.dataLines}
            onShowAll={setShowAll}
            onClear={clearFinding}
          />
          <ImportCheckGrid
            filter={`${findingId ?? ''}:${showAll}:${shownSearch}`}
            check={check}
            lines={visible}
            selectedLine={openLine}
            onSelect={selectLine}
            onStep={(line) => {
              setOpened({ line, byKeyboard: false });
              focusRow(line);
            }}
            onClose={closeLine}
            onMap={(header, field) => onMappingChange(mapColumn(check.mapping, header, field))}
            {...(query.kind === 'text' ? { highlight: query.text } : {})}
            focus={focus}
            {...(gridEmpty ? { empty: gridEmpty } : {})}
          />
        </section>
        {selected ? (
          <ImportCheckDetails
            entry={selected}
            check={check}
            lines={visible}
            takesFocus={opened?.byKeyboard ?? false}
            onStep={(line) => setOpened({ line, byKeyboard: false })}
            onClose={() => {
              if (openLine !== undefined) focusRow(openLine);
              closeLine();
            }}
            onJump={jumpToRow}
            {...(returnTo && returnTo.line !== openLine
              ? { back: { line: returnTo.line, onBack: goBack } }
              : {})}
          />
        ) : null}
      </div>
    </div>
  );
}

function HeaderLink(props: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/45 shrink-0 rounded-sm text-xs underline-offset-2 outline-none hover:underline focus-visible:ring-2"
      {...props}
    />
  );
}

/** The column Zesty turns into each page's URL, chosen like “Path Part” in Zesty's import screen. */
function PathPartSelect({
  check,
  onMappingChange,
}: {
  readonly check: Check;
  readonly onMappingChange: (mapping: ImportMapping) => void;
}) {
  const headers = [...new Set(check.parsed.header)].filter(canBePathPart);
  return (
    <label className="text-muted-foreground flex items-center gap-2 text-xs">
      Path part
      <Select
        items={[
          { value: null, label: 'None' },
          ...headers.map((header) => ({ value: header, label: header })),
        ]}
        value={check.mapping.pathPart ?? null}
        onValueChange={(next) => onMappingChange({ ...check.mapping, pathPart: next ?? undefined })}
      >
        {/* A long name is cut off, so the tooltip shows it whole. */}
        <TooltipTrigger
          text={check.mapping.pathPart}
          render={
            <SelectTrigger
              size="sm"
              className="h-7 max-w-48 min-w-28 font-mono"
              aria-label="Path part column"
            />
          }
        >
          <SelectValue />
        </TooltipTrigger>
        <SelectContent align="start" alignItemWithTrigger={false}>
          <SelectItem value={null}>None</SelectItem>
          {headers.map((header) => (
            <SelectItem key={header} value={header} className="font-mono">
              {header}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

function NothingNeedsAttention({
  otherFindings,
  totalLines,
  onShowAll,
}: {
  /** Findings that no row shows, e.g. a column that isn't imported. */
  readonly otherFindings: number;
  readonly totalLines: number;
  readonly onShowAll: () => void;
}) {
  return (
    <div className="grid justify-items-center gap-2 p-10 text-center text-sm" role="status">
      {otherFindings === 0 ? (
        <>
          <CircleCheck size={22} className="text-emerald-500" aria-hidden="true" />
          <p className="font-medium">Nothing needs attention</p>
          <p className="text-muted-foreground">Zesty should import every row in the file.</p>
        </>
      ) : (
        <>
          <CircleAlert size={22} className="text-amber-400" aria-hidden="true" />
          <p className="font-medium">No row problems found</p>
          <p className="text-muted-foreground">
            Review the {otherFindings === 1 ? 'other finding' : `${otherFindings} other findings`}{' '}
            on the left before you import.
          </p>
        </>
      )}
      <Button variant="outline" size="sm" className="mt-2" onClick={onShowAll}>
        {totalLines === 1 ? 'Show the line' : `Show all ${formatCount(totalLines)} lines`}
      </Button>
    </div>
  );
}

const mappingNote = 'Zesty starts every column at None. Match these mappings there.';

function GridHeading({
  finding,
  search,
  shown,
  showAll,
  attentionCount,
  totalLines,
  onShowAll,
  onClear,
}: {
  readonly finding: Finding | undefined;
  readonly search: string | undefined;
  readonly shown: number;
  readonly showAll: boolean;
  readonly attentionCount: number;
  readonly totalLines: number;
  readonly onShowAll: (showAll: boolean) => void;
  readonly onClear: () => void;
}) {
  const base = 'border-border flex min-h-12 items-center gap-3 border-b px-4 py-2 text-sm';
  if (search !== undefined) {
    return (
      <div className={base} role="status">
        <span className="text-muted-foreground truncate">
          {plural(shown, 'match', 'matches')} for “{search}”
        </span>
      </div>
    );
  }
  if (finding) {
    return (
      <div className={base} role="status">
        <p className="min-w-0 flex-1 wrap-anywhere">
          <span className="font-medium">{finding.label}</span>
          <span className="text-muted-foreground">
            {finding.countedElsewhere
              ? ` · ${formatCount(finding.countedElsewhere + (finding.count ?? 0))} rows, ${formatCount(finding.countedElsewhere)} counted under another finding`
              : ''}{' '}
            · {finding.fix}
          </span>
        </p>
        <Button variant="ghost" size="icon-xs" aria-label="Back to the overview" onClick={onClear}>
          <X />
        </Button>
      </div>
    );
  }
  return (
    <div className={base}>
      <div
        className="bg-muted inline-flex shrink-0 rounded-md p-0.5 whitespace-nowrap"
        role="group"
        aria-label="Lines shown"
      >
        {[
          { all: false, label: 'Needs attention', count: attentionCount },
          { all: true, label: 'All lines', count: totalLines },
        ].map((option) => (
          <button
            key={option.label}
            type="button"
            aria-pressed={showAll === option.all}
            onClick={() => onShowAll(option.all)}
            className={cn(
              'focus-visible:ring-ring/45 rounded px-2.5 py-1 text-xs outline-none focus-visible:ring-2',
              showAll === option.all
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {option.label}{' '}
            <span className="text-muted-foreground tabular-nums">{formatCount(option.count)}</span>
          </button>
        ))}
      </div>
      {/* The check suggests the fields; Zesty doesn't. */}
      <p className="text-muted-foreground ml-auto flex min-w-0 items-center gap-2 text-xs">
        <Columns3 size={14} className="shrink-0" aria-hidden="true" />
        <TooltipTrigger text={mappingNote} render={<span className="truncate" />}>
          {mappingNote}
        </TooltipTrigger>
      </p>
    </div>
  );
}

/** Why a file shows no lines at all. */
function emptyFileText(check: Check): string {
  return check.parsed.header.length === 0
    ? 'The file is empty.'
    : 'The file has a header but no lines under it.';
}
