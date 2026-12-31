// The Code tab: every `/web/views` file of the instance and the selected file's explained source.
import { ArrowLeft, ExternalLink, FileCode2, FileQuestion, History, Search } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import type {
  CodeFile,
  CodeFileZuid,
  CodeState,
  CollectionCatalog,
  ExplorerError,
  InstanceReference,
  ModelZuid,
} from '../../domain';
import {
  analyzeParsley,
  formattedLines,
  parseParsley,
  savedLines,
  sourceModeFor,
  type CodeCollection,
  type CodeFileSummary,
} from '../../parsley';
import type { CodeFileApi, CollectionApi, ItemVersionApi } from '../../zesty-api';
import {
  catalogTones,
  codeFileMatches,
  codeStateLabels,
  fileFormatLabel,
  fileTypeLabel,
  managerCodeFileUrl,
  type ToneLookup,
} from '../code-presentation';
import type { CodeSelection } from '../../domain';
import { isEndpoint } from '../endpoint-address';
import {
  clearCodeCacheOutsideRevision,
  useCodeFiles,
  useCodeSchemas,
  useWebEngineBaseUrls,
  type CodeCredentials,
  type WebEngineBaseUrlsResult,
} from '../hooks/useCodeFiles';
import { useCutFileName } from '../hooks/useCutFileName';
import { listKeys } from '../lib/list-keys';
import { cn } from '../lib/utils';
import { CodeFileHistory } from './CodeFileHistory';
import { CodeSourceView, type CallSite, type SourcePresentation } from './CodeSourceView';
import { EndpointRequest } from './EndpointRequest';
import { FileName } from './FileName';
import { ErrorTechnicalDetails } from './ErrorTechnicalDetails';
import { RetryButton } from './IncompleteViewNotice';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { buttonVariants } from './ui/button-variants';
import { TooltipTrigger } from './ui/tooltip';
import { Card, CardContent, CardFooter, CardHeader } from './ui/card';
import { Input } from './ui/input';
import { Skeleton } from './ui/skeleton';

interface CodeWorkspaceProps {
  readonly api: CodeFileApi &
    Pick<CollectionApi, 'loadCollectionSchema'> &
    Pick<ItemVersionApi, 'loadInstanceUsers'>;
  readonly instance: InstanceReference;
  readonly credentials: CodeCredentials;
  readonly catalog: CollectionCatalog | undefined;
  readonly selection: CodeSelection;
  readonly onSelectionChange: (selection: CodeSelection) => void;
  readonly fileFilter: string;
  readonly onFileFilterChange: (fileFilter: string) => void;
  readonly onOpenCollection: (modelZuid: ModelZuid) => void;
  readonly onAuthenticationFailure: () => void;
}

export function CodeWorkspace({
  api,
  instance,
  credentials,
  catalog,
  selection,
  onSelectionChange,
  fileFilter,
  onFileFilterChange,
  onOpenCollection,
  onAuthenticationFailure,
}: CodeWorkspaceProps) {
  const [presentation, setPresentation] = useState<SourcePresentation>('formatted');
  // Include navigation history; the top entry is where "Back" returns to.
  const [callSites, setCallSites] = useState<
    readonly (CallSite & { readonly fileId: CodeFileZuid; readonly fileName: string })[]
  >([]);
  const [returnTo, setReturnTo] = useState<CallSite>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const { state, fileId } = selection;
  const queryClient = useQueryClient();
  // A call site belongs to the version the user came from, so switching code states drops it.
  const [shownState, setShownState] = useState(state);
  if (state !== shownState) {
    setShownState(state);
    setCallSites([]);
    setReturnTo(undefined);
  }

  useEffect(
    () => clearCodeCacheOutsideRevision(queryClient, credentials.revision),
    [credentials.revision, queryClient],
  );

  // The file list always comes from the latest saved files, which include unpublished ones.
  const latest = useCodeFiles({ api, instance, state: 'latest', credentials, enabled: true });
  const selectedInLatest = latest.list?.files.find((file) => file.id === fileId);
  const published = useCodeFiles({
    api,
    instance,
    state: 'published',
    credentials,
    // Code history marks the published version.
    enabled:
      state === 'published' || historyOpen || Boolean(latest.list && fileId && !selectedInLatest),
  });
  const stateQuery = state === 'latest' ? latest : published;
  const otherQuery = state === 'latest' ? published : latest;
  const selected = stateQuery.list?.files.find((file) => file.id === fileId);
  const otherState: CodeState = state === 'latest' ? 'published' : 'latest';
  const inOtherState = otherQuery.list?.files.find((file) => file.id === fileId);
  // Names the file even when the selected code state has no version of it.
  const named = selected ?? inOtherState;
  const format = named && fileFormatLabel(named.fileName);
  const hosts = useWebEngineBaseUrls({
    api,
    instance,
    state,
    credentials,
    enabled: selected !== undefined && isEndpoint(selected),
  });
  const authenticationFailed = [
    latest.error,
    published.error,
    hosts.error,
    hosts.previewLockError,
  ].some((error) => error?.kind === 'authentication');

  useEffect(() => {
    if (authenticationFailed) onAuthenticationFailure();
  }, [authenticationFailed, onAuthenticationFailure]);

  const select = (next: CodeSelection) => {
    setReturnTo(undefined);
    onSelectionChange(next);
  };
  const openFromList = (id: CodeFileZuid) => {
    setCallSites([]);
    select({ state, fileId: id });
  };
  const openSnippet = (snippetId: CodeFileZuid, callSite: CallSite) => {
    if (!fileId || !selected) return;
    setCallSites((current) => [...current, { ...callSite, fileId, fileName: selected.fileName }]);
    select({ state, fileId: snippetId });
  };
  const returnToCallSite = () => {
    const callSite = callSites.at(-1);
    if (!callSite) return;
    setCallSites((current) => current.slice(0, -1));
    onSelectionChange({ state, fileId: callSite.fileId });
    setReturnTo(callSite);
  };

  const files = useMemo(
    () =>
      [...(latest.list?.files ?? [])].sort((left, right) =>
        left.fileName.localeCompare(right.fileName, 'en', { numeric: true, sensitivity: 'base' }),
      ),
    [latest.list],
  );
  const collections = useMemo(
    () =>
      (catalog?.collections ?? []).map((entry): CodeCollection => ({
        modelZuid: entry.reference.modelZuid,
        name: entry.name,
        label: entry.label,
      })),
    [catalog],
  );
  const toneFor = useMemo(
    () => catalogTones(collections.map((collection) => collection.modelZuid)),
    [collections],
  );
  const listedFiles = useMemo(
    () => files.filter((file) => codeFileMatches(file, fileFilter)),
    [fileFilter, files],
  );
  const fileList = useRef<HTMLUListElement>(null);
  const fileFilterInput = useRef<HTMLInputElement>(null);
  const fileArea = useRef<HTMLElement>(null);
  // A failed refresh leaves the files loaded before it; only a first load has nothing to show.
  const shownQueries = state === 'latest' ? [latest] : [stateQuery, latest];
  const outdated = shownQueries.filter(({ error, list }) => error && list);
  const unloaded = fileId ? stateQuery : (shownQueries.find(({ error }) => error) ?? latest);
  const loadError = unloaded.list ? undefined : unloaded.error;

  return (
    <div className="grid h-[calc(100vh-72px)] min-h-0 grid-cols-[16rem_minmax(0,1fr)]">
      <nav className="border-border bg-card flex min-h-0 flex-col border-r" aria-label="Code files">
        <div className="grid gap-2 p-3 pb-2">
          <p className="text-muted-foreground flex items-center gap-2 px-2 text-xs font-semibold tracking-wider uppercase">
            <FileCode2 size={15} aria-hidden="true" /> Files
            {latest.list ? (
              <span className="text-muted-foreground/70">
                {listedFiles.length === files.length
                  ? files.length
                  : `${listedFiles.length} of ${files.length}`}
              </span>
            ) : null}
          </p>
          <label className="relative flex items-center">
            <Search
              className="text-muted-foreground absolute left-2.5"
              size={14}
              aria-hidden="true"
            />
            <Input
              ref={fileFilterInput}
              className="h-8 pl-8 text-xs"
              type="search"
              aria-label="Filter code files"
              placeholder="Filter by name or URL"
              value={fileFilter}
              onChange={(event) => onFileFilterChange(event.target.value)}
              // ArrowDown moves from the filter into the files it left; Enter opens the first.
              onKeyDown={(event) => {
                const first = listedFiles[0];
                if (event.key === 'Enter' && first) {
                  event.preventDefault();
                  openFromList(first.id);
                  return;
                }
                if (event.key !== 'ArrowDown') return;
                const target = fileList.current?.querySelector<HTMLElement>('button');
                if (!target) return;
                event.preventDefault();
                target.focus();
              }}
            />
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-3 pb-3">
          {latest.isLoading ? (
            <div className="grid gap-2 px-2" aria-label="Loading code files">
              {Array.from({ length: 8 }, (_, index) => (
                <Skeleton key={index} className="h-5" />
              ))}
            </div>
          ) : null}
          {latest.error && !latest.list ? (
            <div className="text-muted-foreground grid gap-2 px-2 text-xs">
              <p>Files couldn’t load.</p>
              {/* Otherwise the error beside the list says why and offers Retry. */}
              {loadError === latest.error ? null : (
                <Button variant="outline" size="sm" onClick={() => void latest.refresh()}>
                  Retry
                </Button>
              )}
            </div>
          ) : null}
          {latest.list?.warning ? (
            <p className="text-muted-foreground mb-2 px-2 text-xs" role="status">
              {latest.list.warning.message}
            </p>
          ) : null}
          {latest.list && files.length === 0 ? (
            <p className="text-muted-foreground px-2 text-xs">
              This instance returned no code files.
            </p>
          ) : null}
          {files.length > 0 && listedFiles.length === 0 ? (
            <p className="text-muted-foreground px-2 text-xs" role="status">
              No files match this filter.
            </p>
          ) : null}
          <CodeFileList
            ref={fileList}
            files={listedFiles}
            openId={fileId}
            filtered={listedFiles.length < files.length}
            onOpen={openFromList}
            onLeaveTop={() => fileFilterInput.current?.focus()}
          />
        </div>
      </nav>

      <section
        ref={fileArea}
        tabIndex={-1}
        className="flex min-h-0 min-w-0 flex-col gap-3 p-4 outline-none lg:px-6"
      >
        {outdated.length > 0 ? (
          <div
            className="flex items-center justify-between gap-4 rounded-md border border-warning-border bg-warning px-3 py-1.5 text-xs text-warning-foreground"
            role="status"
          >
            <span>
              <strong>Couldn’t refresh the code files.</strong> Showing the ones loaded earlier.
            </span>
            <RetryButton
              onRetry={async () => {
                await Promise.all(outdated.map(({ refresh }) => refresh()));
              }}
              finalFocus={fileArea}
            />
          </div>
        ) : null}
        {named ? (
          <div className="flex items-start gap-3">
            <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
              <FileHeading name={named.fileName} />
              <Badge variant="secondary">{fileTypeLabel(named)}</Badge>
              {format ? <Badge variant="outline">{format}</Badge> : null}
              {selected ? (
                <span className="text-muted-foreground text-xs">
                  {codeStateLabels[state]} · version {selected.version}
                </span>
              ) : null}
            </div>
            <Button variant="outline" size="sm" onClick={() => setHistoryOpen(true)}>
              <History size={14} aria-hidden="true" />
              History
            </Button>
            {/* Below xl the label hides so the file header stays on one row. */}
            <TooltipTrigger
              text="Open in Zesty Manager"
              render={
                <a
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                  href={managerCodeFileUrl(instance, named.id)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open in Zesty Manager"
                />
              }
            >
              <ExternalLink size={14} aria-hidden="true" />
              <span className="max-xl:hidden">Open in Zesty Manager</span>
            </TooltipTrigger>
          </div>
        ) : null}
        {historyOpen && named ? (
          <CodeFileHistory
            key={named.id}
            api={api}
            instance={instance}
            credentials={credentials}
            file={named}
            context={{
              collections,
              files,
              ...(named.contentModelZuid ? { boundModelZuid: named.contentModelZuid } : {}),
            }}
            toneFor={toneFor}
            shownVersion={selected?.version}
            publishedVersion={published.list?.files.find((file) => file.id === named.id)?.version}
            initialPresentation={presentation}
            onClose={() => setHistoryOpen(false)}
            onAuthenticationFailure={onAuthenticationFailure}
          />
        ) : null}

        {callSites.length ? (
          <div className="border-border bg-muted/40 flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs">
            <span className="text-muted-foreground">
              Opened from an include in{' '}
              <code className="text-foreground">{callSites.at(-1)!.fileName}</code>. Its analysis
              does not include this snippet.
            </span>
            {/* Remounts for a snippet opened from a snippet, to take focus again. */}
            <Button
              key={callSites.length}
              variant="ghost"
              size="sm"
              className="ml-auto h-7"
              autoFocus={!returnTo}
              onClick={returnToCallSite}
            >
              <ArrowLeft size={14} aria-hidden="true" /> Back to call site
            </Button>
          </div>
        ) : null}

        <div className="min-h-0 flex-1">
          {loadError ? (
            <CodeError error={loadError} onRetry={() => void unloaded.refresh()} />
          ) : !fileId ? (
            latest.isLoading ? (
              <Skeleton className="h-full min-h-64" />
            ) : files.length === 0 ? (
              <Empty
                title="No code files"
                description="Zesty returned no templates, snippets, or endpoints for this instance."
              />
            ) : listedFiles.length === 0 ? (
              <Empty
                title="No files match"
                description={`None of the ${files.length} files matches “${fileFilter.trim()}”.`}
                action={
                  <Button
                    variant="outline"
                    onClick={() => {
                      onFileFilterChange('');
                      fileFilterInput.current?.focus();
                    }}
                  >
                    Clear filter
                  </Button>
                }
              />
            ) : (
              <Empty
                title="Choose a file"
                description="Select a file on the left to see its source, what it uses, and how it works."
              />
            )
          ) : selected ? (
            <ExplainedFile
              // The depth sets a snippet that includes itself apart from the file it opened from.
              key={`${selected.id}:${state}:${callSites.length}`}
              api={api}
              instance={instance}
              credentials={credentials}
              state={state}
              file={selected}
              files={files}
              stateFiles={stateQuery.list?.files ?? []}
              hosts={hosts}
              collections={collections}
              toneFor={toneFor}
              presentation={presentation}
              onPresentationChange={setPresentation}
              {...(returnTo ? { returnTo } : {})}
              onOpenSnippet={openSnippet}
              onOpenCollection={onOpenCollection}
            />
          ) : stateQuery.isLoading || otherQuery.isLoading ? (
            <Skeleton className="h-full min-h-64" />
          ) : inOtherState ? (
            <Empty
              title={`No ${codeStateLabels[state].toLowerCase()} version`}
              description={`${inOtherState.fileName} has only a ${codeStateLabels[otherState].toLowerCase()} version.`}
              action={
                <Button variant="outline" onClick={() => select({ state: otherState, fileId })}>
                  View {codeStateLabels[otherState].toLowerCase()}
                </Button>
              }
            />
          ) : (
            <Empty
              icon
              title="File not found"
              description={`No file with ZUID ${fileId} was returned for this instance. It may have been deleted, or your session may not be able to read it. Choose a file from the list.`}
            />
          )}
        </div>
      </section>
    </div>
  );
}

interface ExplainedFileProps {
  readonly api: Pick<CollectionApi, 'loadCollectionSchema'>;
  readonly instance: InstanceReference;
  readonly credentials: CodeCredentials;
  readonly state: CodeState;
  readonly file: CodeFile;
  /** Every file by its latest saved name, for resolving includes in the explanation. */
  readonly files: readonly CodeFileSummary[];
  /** The files of the selected code state, for an endpoint's request form. */
  readonly stateFiles: readonly CodeFile[];
  readonly hosts: WebEngineBaseUrlsResult;
  readonly collections: readonly CodeCollection[];
  readonly toneFor: ToneLookup;
  readonly presentation: SourcePresentation;
  readonly onPresentationChange: (presentation: SourcePresentation) => void;
  readonly returnTo?: CallSite;
  readonly onOpenSnippet: (fileId: CodeFileZuid, callSite: CallSite) => void;
  readonly onOpenCollection: (modelZuid: ModelZuid) => void;
}

/**
 * The listed files as one Tab stop: the last focused file, else the open one, else the first.
 * Arrow keys, Home and End move between files; a real instance lists hundreds.
 */
function CodeFileList({
  ref,
  files,
  openId,
  filtered,
  onOpen,
  onLeaveTop,
}: {
  readonly ref: RefObject<HTMLUListElement | null>;
  /** Whether a filter leaves out files, which keeps the list at its first matches. */
  readonly filtered: boolean;
  /** ArrowUp on the first file, e.g. back to the filter above. */
  readonly onLeaveTop: () => void;
  readonly files: readonly Pick<CodeFile, 'id' | 'type' | 'fileName'>[];
  readonly openId: CodeFileZuid | undefined;
  readonly onOpen: (id: CodeFileZuid) => void;
}) {
  // A focused file is the Tab stop only until another file opens; then the open one is.
  const [focus, setFocus] = useState<{
    readonly id: CodeFileZuid;
    readonly openId: CodeFileZuid | undefined;
  }>();
  const focusedId = focus && focus.openId === openId ? focus.id : undefined;
  const keysHint = useId();
  // A file opened from a snippet or a link, or listed again after a filter, may be far down.
  const showsFiles = files.length > 0;
  useEffect(() => {
    if (filtered || !showsFiles) return;
    ref.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [ref, openId, filtered, showsFiles]);
  const listed = (id: CodeFileZuid | undefined) =>
    id !== undefined && files.some((file) => file.id === id);
  const tabStop = listed(focusedId) ? focusedId : listed(openId) ? openId : files[0]?.id;
  return (
    <>
      <span id={keysHint} hidden>
        Arrow keys move between files.
      </span>
      <ul
        ref={ref}
        className="grid grid-cols-1 gap-0.5"
        onKeyDown={(event) => {
          const move = listKeys[event.key];
          if (!move) return;
          const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('button')];
          const index = buttons.indexOf(event.target as HTMLElement);
          if (index < 0) return;
          event.preventDefault();
          if (index === 0 && event.key === 'ArrowUp') onLeaveTop();
          else buttons[move(index, buttons.length)]?.focus();
        }}
      >
        {files.map((file) => (
          <li key={file.id}>
            <FileButton
              file={file}
              open={file.id === openId}
              tabIndex={file.id === tabStop ? 0 : -1}
              onFocus={() => setFocus({ id: file.id, openId })}
              aria-describedby={keysHint}
              onClick={() => onOpen(file.id)}
            />
          </li>
        ))}
      </ul>
    </>
  );
}

function FileButton({
  file,
  open,
  onFocus,
  ...props
}: Omit<ComponentProps<'button'>, 'ref'> & {
  readonly file: Pick<CodeFile, 'type' | 'fileName'>;
  readonly open: boolean;
}) {
  const { cut, measure } = useCutFileName();
  return (
    <TooltipTrigger
      text={cut ? file.fileName : undefined}
      render={<button type="button" {...props} />}
      onPointerEnter={measure}
      onFocus={(event) => {
        measure(event);
        onFocus?.(event);
      }}
      aria-current={open ? 'true' : undefined}
      className={cn(
        'hover:bg-surface-menu-hover focus-visible:ring-ring/45 grid w-full grid-cols-1 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2',
        open && 'bg-surface-menu-hover ring-primary/40 ring-1 ring-inset',
      )}
    >
      <span className="font-mono text-xs">
        <FileName name={file.fileName} />
      </span>
      <span className="text-muted-foreground text-[11px]">{fileTypeLabel(file)}</span>
    </TooltipTrigger>
  );
}

function FileHeading({ name }: { readonly name: string }) {
  const { cut, measure } = useCutFileName();
  return (
    <TooltipTrigger
      text={cut ? name : undefined}
      render={<h2 />}
      onPointerEnter={measure}
      className="max-w-full min-w-0 font-mono text-base font-semibold"
    >
      <FileName name={name} />
    </TooltipTrigger>
  );
}

// Parses once per file; re-analyzes as field schemas arrive, since each schema can reveal a
// relationship whose related collection needs its own schema.
function ExplainedFile({
  api,
  instance,
  credentials,
  state,
  file,
  files,
  stateFiles,
  hosts,
  collections,
  toneFor,
  presentation,
  onPresentationChange,
  returnTo,
  onOpenSnippet,
  onOpenCollection,
}: ExplainedFileProps) {
  const [requested, setRequested] = useState<readonly ModelZuid[]>([]);
  const { schemas, isLoading, failed, retryFailed } = useCodeSchemas({
    api,
    instance,
    modelZuids: requested,
    credentials,
  });
  const document = useMemo(() => parseParsley(file.code), [file.code]);
  const analysis = useMemo(
    () =>
      analyzeParsley(document, {
        collections,
        schemas,
        files,
        ...(file.contentModelZuid ? { boundModelZuid: file.contentModelZuid } : {}),
      }),
    [collections, document, file.contentModelZuid, files, schemas],
  );
  const missing = analysis.wantedModels.filter((modelZuid) => !requested.includes(modelZuid));
  if (missing.length) setRequested([...requested, ...missing]);

  const mode = sourceModeFor(file.fileName, document);
  const saved = useMemo(
    () => savedLines(document, analysis.annotations, mode),
    [analysis.annotations, document, mode],
  );
  const formatted = useMemo(
    () => formattedLines(document, analysis.annotations, mode),
    [analysis.annotations, document, mode],
  );

  const source = !file.code.trim() ? (
    <Empty title="This file is empty" description={`Version ${file.version} has no code.`} />
  ) : (
    <CodeSourceView
      analysis={analysis}
      code={file.code}
      saved={saved}
      formatted={formatted}
      presentation={presentation}
      onPresentationChange={onPresentationChange}
      {...(returnTo ? { returnTo } : {})}
      fieldsLoading={isLoading || missing.length > 0}
      {...(failed ? { onRetryFields: retryFailed } : {})}
      toneFor={toneFor}
      onOpenSnippet={onOpenSnippet}
      onOpenCollection={onOpenCollection}
    />
  );
  if (!isEndpoint(file)) return source;
  return (
    <EndpointRequest instance={instance} state={state} file={file} files={stateFiles} hosts={hosts}>
      {source}
    </EndpointRequest>
  );
}

function Empty({
  icon,
  title,
  description,
  action,
}: {
  readonly icon?: boolean;
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
}) {
  return (
    <div
      className="border-border text-muted-foreground mx-auto mt-[8vh] grid max-w-md justify-items-center gap-2 rounded-xl border border-dashed p-8 text-center text-sm"
      role="status"
    >
      {icon ? <FileQuestion size={20} aria-hidden="true" /> : null}
      <h3 className="text-foreground text-base font-semibold">{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

function CodeError({
  error,
  onRetry,
}: {
  readonly error: ExplorerError;
  readonly onRetry: () => void;
}) {
  return (
    <Card
      className="border-destructive/40 bg-destructive/10 mx-auto my-[8vh] max-w-2xl"
      role="alert"
    >
      <CardHeader>
        <h3 className="text-lg font-semibold">Code files could not load</h3>
        <p className="text-muted-foreground text-sm">{error.message}</p>
      </CardHeader>
      <CardContent>
        <ErrorTechnicalDetails error={error} />
      </CardContent>
      <CardFooter>
        <Button variant="outline" onClick={onRetry}>
          Retry
        </Button>
      </CardFooter>
    </Card>
  );
}
