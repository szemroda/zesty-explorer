import {
  CircleAlert,
  CircleCheck,
  Columns3,
  FileSpreadsheet,
  Info,
  LoaderCircle,
  Search,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { CollectionCatalog, CollectionCatalogEntry, ModelZuid } from '../../domain';
import {
  fileLines,
  canBePathPart,
  describeFileProblem,
  findingsBesideRows,
  isHeaderLine,
  mapColumn,
  matchesLineQuery,
  needsAttention,
  parseCsv,
  parseLineQuery,
  summarize,
  takesAnyLine,
  type Finding,
  type FindingGroup,
  type ImportCheck as Check,
  type ImportMapping,
} from '../../import-check';
import type { CollectionApi } from '../../zesty-api';
import { toneDot } from '../import-check-tones';
import { useImportCheck, type CsvSource, type ImportCheckState } from '../hooks/useImportCheck';
import { cn, plural } from '../lib/utils';
import { CollectionPicker } from './CollectionPicker';
import { ImportCheckDetails } from './ImportCheckDetails';
import { ImportCheckExport } from './ImportCheckExport';
import { ImportCheckGrid } from './ImportCheckGrid';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';

/**
 * The Import check tab: predicts how many items Zesty's Import CSV would create from a file, and
 * why the others would not. The file is read locally and nothing is written to Zesty.
 */
export function ImportCheck({
  api,
  credentials,
  catalog,
  initialModelZuid,
  onModelZuidChange,
  onAuthenticationFailure,
}: {
  readonly api: CollectionApi;
  readonly credentials: { readonly revision: string; readonly sessionToken: string };
  readonly catalog: CollectionCatalog | undefined;
  readonly initialModelZuid: ModelZuid | undefined;
  /** Reports the chosen collection, so a copied link can restore it. */
  readonly onModelZuidChange: (modelZuid: ModelZuid | undefined) => void;
  readonly onAuthenticationFailure: () => void;
}) {
  const collections = useMemo(
    () => (catalog?.collections ?? []).filter((entry) => entry.group !== 'other'),
    [catalog],
  );
  const [modelZuid, setModelZuid] = useState(initialModelZuid);
  const collection = collections.find((entry) => entry.reference.modelZuid === modelZuid);
  const [source, setSource] = useState<CsvSource>();
  // The user's column mapping; a new file or collection starts from a suggested one.
  const [mapping, setMapping] = useState<ImportMapping>();
  const [changing, setChanging] = useState(false);
  // Change returns to this form; focus starts in the collection picker it came to change.
  const pickerInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (changing) pickerInput.current?.focus();
  }, [changing]);
  const { state, reload, authenticationFailed } = useImportCheck({
    api,
    credentials,
    collection,
    source,
    mapping,
  });

  useEffect(() => onModelZuidChange(modelZuid), [modelZuid, onModelZuidChange]);

  useEffect(() => {
    if (authenticationFailed) onAuthenticationFailure();
  }, [authenticationFailed, onAuthenticationFailure]);

  // Zesty's importer also reads the file as UTF-8. Each file is checked against fresh Zesty data.
  async function chooseFile(file: File) {
    const text = await file.text();
    reload();
    setSource({ fileName: file.name, parsed: parseCsv(text) });
    setMapping(undefined);
    setChanging(false);
  }

  if (state.status === 'ready' && !changing && collection) {
    return (
      <Workspace
        check={state.check}
        collection={collection}
        onChange={() => setChanging(true)}
        onMappingChange={setMapping}
      />
    );
  }
  return (
    <div className="grid min-h-[calc(100vh-72px)] place-items-center p-6">
      <section className="grid w-full max-w-md gap-5" aria-labelledby="import-check-title">
        <div className="grid gap-1.5">
          <h2 id="import-check-title" className="text-xl font-semibold">
            Check a CSV before you import it
          </h2>
          <p className="text-muted-foreground text-sm">
            See how many rows Zesty will import, and why the others won’t.
          </p>
        </div>
        <CollectionPicker
          label="Collection to import into"
          inputRef={pickerInput}
          collections={collections}
          value={collection?.reference.modelZuid}
          onChange={(entry: CollectionCatalogEntry | undefined) => {
            setModelZuid(entry?.reference.modelZuid);
            setMapping(undefined);
          }}
        />
        <CsvFileButton source={source} onFile={(file) => void chooseFile(file)} />
        <SetupStatus state={state} onShowResults={() => setChanging(false)} />
        <div className="grid gap-1.5">
          <p className="text-muted-foreground flex items-center gap-2 text-xs">
            <ShieldCheck size={14} className="shrink-0 text-emerald-500" aria-hidden="true" />
            The file stays in your browser. Nothing is written to Zesty.
          </p>
          <PredictionNote />
        </div>
      </section>
    </div>
  );
}

function CsvFileButton({
  source,
  onFile,
}: {
  readonly source: CsvSource | undefined;
  readonly onFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        className="sr-only"
        // The visible button opens it; one keyboard stop is enough.
        tabIndex={-1}
        aria-label="CSV file to check"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onFile(file);
          event.target.value = '';
        }}
      />
      <Button type="button" className="w-full" onClick={() => input.current?.click()}>
        {source ? <FileSpreadsheet size={15} /> : <Upload size={15} />}
        {source ? source.fileName : 'Choose CSV file'}
      </Button>
    </>
  );
}

function SetupStatus({
  state,
  onShowResults,
}: {
  readonly state: ImportCheckState;
  readonly onShowResults: () => void;
}) {
  if (state.status === 'loading') {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
        <LoaderCircle className="animate-spin" size={15} aria-hidden="true" /> {state.step}…
      </p>
    );
  }
  if (state.status === 'failed') {
    return (
      <p className="text-destructive text-sm" role="alert">
        {state.message}
      </p>
    );
  }
  if (state.status === 'ready') {
    return (
      <Button variant="outline" onClick={onShowResults}>
        Show results
      </Button>
    );
  }
  return null;
}

function Workspace({
  check,
  collection,
  onChange,
  onMappingChange,
}: {
  readonly check: Check;
  readonly collection: CollectionCatalogEntry;
  readonly onChange: () => void;
  readonly onMappingChange: (mapping: ImportMapping) => void;
}) {
  const groups = useMemo(() => summarize(check), [check]);
  const lines = useMemo(() => fileLines(check), [check]);
  const [findingId, setFindingId] = useState<string>();
  const [showAll, setShowAll] = useState(() => !lines.some(needsAttention));
  const [search, setSearch] = useState('');
  const [selectedLine, setSelectedLine] = useState<number>();
  // Where Go to row came from, so Back can restore that line and its filter.
  const [returnTo, setReturnTo] = useState<{
    readonly line: number;
    readonly findingId: string | undefined;
    readonly search: string;
    readonly showAll: boolean;
  }>();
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
        return finding !== undefined || showAll || needsAttention(line);
      }),
    [finding, lines, query, showAll],
  );
  // A filter can hide the chosen line; its details close with it.
  const selected = visible.find((line) => line.line === selectedLine);
  const openLine = selected?.line;
  const attentionCount = useMemo(() => lines.filter(needsAttention).length, [lines]);

  useEffect(() => {
    if (selectedLine === undefined) return;
    contents.current
      ?.querySelector(`[data-line="${selectedLine}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selectedLine]);

  // A column finding scrolls to its column; anything else starts at the left.
  useEffect(() => {
    const focused = contents.current?.querySelector('[data-focused]');
    if (focused) {
      focused.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
      return;
    }
    contents.current?.querySelector('[role="region"]')?.scrollTo({ left: 0, behavior: 'smooth' });
  }, [findingId]);

  function pick(id: string) {
    setFindingId((current) => (current === id ? undefined : id));
    setSearch('');
    setSelectedLine(undefined);
    setReturnTo(undefined);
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
    setSelectedLine(line);
    focusRow(line);
  }

  function goBack() {
    if (!returnTo) return;
    setFindingId(returnTo.findingId);
    setSearch(returnTo.search);
    setShowAll(returnTo.showAll);
    setSelectedLine(returnTo.line);
    setReturnTo(undefined);
    focusRow(returnTo.line);
  }

  // Leaves a reason's lines and puts focus back on that reason in the summary.
  function clearFinding() {
    const id = findingId;
    setFindingId(undefined);
    requestAnimationFrame(() =>
      summary.current?.querySelector<HTMLElement>(`[data-finding="${id}"]`)?.focus(),
    );
  }

  // Focus on a row's gutter button, e.g. after Go to row or closing its details.
  function focusRow(line: number) {
    requestAnimationFrame(() =>
      contents.current?.querySelector<HTMLElement>(`tr[data-line="${line}"] button`)?.focus(),
    );
  }

  // What the table says when no line is shown; the heading already counts the matches.
  const emptyNote = (text: string) => (
    <p className="text-muted-foreground p-8 text-center text-sm">{text}</p>
  );
  const headerProblem = check.fileProblems.find(({ line }) => isHeaderLine(check.parsed, line));
  const gridEmpty =
    query.kind === 'none' && headerProblem ? (
      emptyNote(`${describeFileProblem(headerProblem)} That line is the header.`)
    ) : query.kind === 'line' && isHeaderLine(check.parsed, query.line) ? (
      emptyNote(`Line ${query.line} is the header, above.`)
    ) : lines.length === 0 ? (
      emptyNote(`${emptyFileText(check)} Choose another file with Change.`)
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
          setSelectedLine(undefined);
          setReturnTo(undefined);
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
          <span className="truncate font-medium">{check.fileName}</span>
          <span className="text-muted-foreground" aria-label="into">
            →
          </span>
          <span className="truncate font-medium">{collection.label}</span>
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/45 rounded-sm text-xs underline-offset-2 outline-none hover:underline focus-visible:ring-2"
            onClick={onChange}
          >
            Change
          </button>
        </p>
        {collection.type === 'pageset' ? (
          <PathPartSelect check={check} onMappingChange={onMappingChange} />
        ) : null}
        <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
          <label className="relative flex flex-1 items-center sm:w-80 sm:flex-none">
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
              placeholder="Find a value, “line 12” or “row 12”"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setFindingId(undefined);
                setSelectedLine(undefined);
                setReturnTo(undefined);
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
      <div
        className={cn(
          // The summary keeps a column at every width, so the lines stay in view at 960px.
          'grid min-h-0 flex-1 grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[20rem_minmax(0,1fr)]',
          selected && 'xl:grid-cols-[20rem_minmax(0,1fr)_19rem]',
        )}
      >
        <nav
          ref={summary}
          className="border-border min-h-0 overflow-y-auto border-r pb-4"
          aria-label="Summary"
        >
          <Headline check={check} />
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
          className={cn(
            'flex min-h-0 min-w-0 flex-col',
            // Below xl the details cover the bottom half, so the chosen line stays above them.
            selected && 'max-xl:[&_table]:mb-[50vh] max-xl:[&_tr]:scroll-mb-[52vh]',
          )}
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
            onSelect={(line) => {
              setSelectedLine((current) => (current === line ? undefined : line));
              setReturnTo(undefined);
            }}
            onMap={(header, field) => onMappingChange(mapColumn(check.mapping, header, field))}
            {...(query.kind === 'text' ? { highlight: query.text } : {})}
            {...(finding?.column !== undefined ? { focusColumn: finding.column } : {})}
            {...(gridEmpty ? { empty: gridEmpty } : {})}
          />
        </section>
        {selected ? (
          <ImportCheckDetails
            entry={selected}
            check={check}
            onClose={() => {
              if (openLine !== undefined) focusRow(openLine);
              setSelectedLine(undefined);
              setReturnTo(undefined);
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
        <SelectTrigger size="sm" className="h-7 min-w-28 font-mono" aria-label="Path part column">
          <SelectValue />
        </SelectTrigger>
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

function Headline({ check }: { readonly check: Check }) {
  const { funnel } = check;
  return (
    <div className="border-border border-b px-4 py-4">
      <p className="flex items-baseline gap-2">
        <span
          className={cn(
            'text-4xl font-semibold tabular-nums',
            // A file without rows has nothing to lose.
            (check.fileRejected || (funnel.created === 0 && check.rows.length > 0)) &&
              'text-destructive',
          )}
        >
          {funnel.created}
        </span>{' '}
        <span className="text-muted-foreground text-sm">
          {funnel.created === 1 ? 'item' : 'items'} expected
        </span>
      </p>
      <p className="text-muted-foreground mt-1 text-xs">
        from {plural(funnel.dataLines, 'line', 'lines')} after the header
      </p>
      <PredictionNote className="mt-3" />
      {/* The check suggests column mappings, while Zesty's Import CSV starts every column at None. */}
      <p className="text-muted-foreground mt-2 flex items-start gap-2 text-xs">
        <Columns3 size={14} className="mt-px shrink-0" aria-hidden="true" />
        Mappings are suggested. Zesty’s Import CSV starts every column at None, so choose the same
        there.
      </p>
    </div>
  );
}

/** The check re-implements only the Zesty rules it knows, so it can miss problems. */
function PredictionNote({ className }: { readonly className?: string }) {
  return (
    <p className={cn('text-muted-foreground flex items-start gap-2 text-xs', className)}>
      <Info size={14} className="mt-px shrink-0" aria-hidden="true" />A prediction, not a guarantee.
      Zesty may apply rules this check doesn’t know, so some problems can go unnoticed.
    </p>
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
        {totalLines === 1 ? 'Show the line' : `Show all ${totalLines} lines`}
      </Button>
    </div>
  );
}

function GroupList({
  group,
  selectedId,
  onPick,
}: {
  readonly group: FindingGroup;
  readonly selectedId: string | undefined;
  readonly onPick: (id: string) => void;
}) {
  const titleId = `import-check-group-${group.id}`;
  return (
    <section className="px-2 pt-4" aria-labelledby={titleId}>
      <h3
        id={titleId}
        className="text-muted-foreground flex justify-between px-2 pb-1 text-xs font-medium"
      >
        {group.title}
        {group.deducted ? <span className="tabular-nums">−{group.deducted}</span> : null}
      </h3>
      <ul>
        {group.findings.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-pressed={item.id === selectedId}
              data-finding={item.id}
              onClick={() => onPick(item.id)}
              className={cn(
                'focus-visible:ring-ring/45 flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2',
                item.id === selectedId ? 'bg-primary/15' : 'hover:bg-surface-menu-hover',
              )}
            >
              <span
                className={cn('size-2 shrink-0 rounded-full', toneDot[item.tone])}
                aria-hidden="true"
              />
              <span
                className={cn(
                  'line-clamp-2 min-w-0 flex-1 break-words',
                  item.column !== undefined && 'font-mono text-xs',
                )}
              >
                {item.label}
              </span>
              {item.count !== undefined ? (
                <span className="text-muted-foreground tabular-nums">{item.count}</span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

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
        <span className="text-muted-foreground">
          {shown === 1 ? '1 match' : `${shown} matches`} for “{search}”
        </span>
      </div>
    );
  }
  if (finding) {
    return (
      <div className={base} role="status">
        <p className="min-w-0 flex-1">
          <span className="font-medium">{finding.label}</span>
          <span className="text-muted-foreground">
            {finding.countedElsewhere
              ? ` · ${finding.countedElsewhere + (finding.count ?? 0)} rows, ${finding.countedElsewhere} counted under another finding`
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
      <div className="bg-muted inline-flex rounded-md p-0.5" role="group" aria-label="Lines shown">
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
            <span className="text-muted-foreground tabular-nums">{option.count}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Why a file shows no lines at all. */
function emptyFileText(check: Check): string {
  return check.parsed.header.length === 0
    ? 'The file is empty.'
    : 'The file has a header but no lines under it.';
}
