// The Code tab: every `/web/views` file of the instance and the selected file's explained source.
import { ArrowLeft, ExternalLink, FileCode2, FileQuestion, History, Search } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useDeferredValue,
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
  matchingLines,
  parseParsley,
  savedLines,
  sourceModeFor,
  textTarget,
  type CodeCollection,
  type CodeFileSummary,
} from '../../parsley';
import type { CodeFileApi, CollectionApi, ItemVersionApi } from '../../zesty-api';
import {
  catalogTones,
  codeHits,
  codeFileMatches,
  codeStateLabels,
  fileFormatLabel,
  fileTypeLabel,
  managerCodeFileUrl,
  type CodeHit,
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
import type { VersionNumberPair } from '../item-version-comparison';
import { useCutFileName } from '../hooks/useCutFileName';
import { useSlashKey } from '../hooks/useSlashKey';
import { listKeys } from '../lib/list-keys';
import { cn, plural } from '../lib/utils';
import { CodeFileHistory } from './CodeFileHistory';
import {
  CodeSourceView,
  type CallSite,
  type FoundText,
  type SourcePresentation,
} from './CodeSourceView';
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
import { Kbd } from './ui/kbd';
import { Skeleton } from './ui/skeleton';

function byFileName(left: CodeFile, right: CodeFile): number {
  return left.fileName.localeCompare(right.fileName, 'en', { numeric: true, sensitivity: 'base' });
}

/** The code matches in files the list doesn't already show by name, in its order. */
function hitsBeyond(listed: readonly CodeFile[], hits: readonly CodeHit[]): readonly CodeHit[] {
  const ids = new Set(listed.map(({ id }) => id));
  return hits
    .filter(({ file }) => !ids.has(file.id))
    .sort((left, right) => byFileName(left.file, right.file));
}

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
  readonly onFileFilterChange: (fileFilter: string, inLink: boolean) => void;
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
    readonly (CallSite &
      Pick<CodeFile, 'fileName' | 'version'> & { readonly fileId: CodeFileZuid })[]
  >([]);
  const [returnTo, setReturnTo] = useState<CallSite>();
  // Whether the file Back returned to changed since, which may have moved its include.
  const [callerChanged, setCallerChanged] = useState(false);
  // The filter text to mark in a file opened from its code matches; a new object marks it again.
  const [find, setFind] = useState<FoundText>();
  // Code history opens on the shown version, or on a comparison.
  const [history, setHistory] = useState<{ readonly compare?: VersionNumberPair }>();
  const { state, fileId } = selection;
  const fileList = useRef<HTMLDivElement>(null);
  const fileFilterInput = useRef<HTMLInputElement>(null);
  const fileArea = useRef<HTMLElement>(null);
  const queryClient = useQueryClient();
  // A call site belongs to the version the user came from, so switching code states drops it.
  const [shownState, setShownState] = useState(state);
  if (state !== shownState) {
    setShownState(state);
    setCallSites([]);
    setReturnTo(undefined);
    setCallerChanged(false);
    setFind(undefined);
  }

  useEffect(
    () => clearCodeCacheOutsideRevision(queryClient, credentials.revision),
    [credentials.revision, queryClient],
  );

  // The file list always comes from the latest saved files, which include unpublished ones.
  const latest = useCodeFiles({ api, instance, state: 'latest', credentials, enabled: true });
  const published = useCodeFiles({
    api,
    instance,
    state: 'published',
    credentials,
    // The file header says which version is published.
    enabled: state === 'published' || Boolean(latest.list && fileId),
  });
  const stateQuery = state === 'latest' ? latest : published;
  const otherQuery = state === 'latest' ? published : latest;
  const stateFiles = stateQuery.list?.files;
  const selected = stateFiles?.find((file) => file.id === fileId);
  const otherState: CodeState = state === 'latest' ? 'published' : 'latest';
  const inOtherState = otherQuery.list?.files.find((file) => file.id === fileId);
  // After a failed refresh another version may be published by now.
  const publishedFiles = published.error ? undefined : published.list?.files;
  const publishedFile = publishedFiles?.find((file) => file.id === fileId);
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
    setCallerChanged(false);
    setFind(undefined);
    onSelectionChange(next);
  };
  // The button that asked for it goes away, so focus moves to what it opened.
  const viewState = (next: CodeState, id: CodeFileZuid) => {
    select({ state: next, fileId: id });
    fileArea.current?.focus({ preventScroll: true });
  };
  const openFromList = (id: CodeFileZuid) => {
    setCallSites([]);
    select({ state, fileId: id });
  };
  // Opens a listed file, at the first match when the filter's text is in its code.
  const openListed = (id: CodeFileZuid) => {
    openFromList(id);
    const file = stateQuery.list?.files.find((candidate) => candidate.id === id);
    if (!file || codeHits([file], fileFilter).length === 0) return;
    const text = fileFilter.trim();
    setFind({ text });
    // Formatting may split the text over lines; the saved source always has it on one.
    const document = parseParsley(file.code);
    const formatted = formattedLines(document, [], sourceModeFor(file.fileName, document));
    if (!matchingLines(formatted, textTarget(text)).size) setPresentation('saved');
  };
  const openSnippet = (snippetId: CodeFileZuid, callSite: CallSite) => {
    if (!fileId || !selected) return;
    const { fileName, version } = selected;
    setCallSites((current) => [...current, { ...callSite, fileId, fileName, version }]);
    select({ state, fileId: snippetId });
  };
  const returnToCallSite = () => {
    const callSite = callSites.at(-1);
    if (!callSite) return;
    setCallSites((current) => current.slice(0, -1));
    onSelectionChange({ state, fileId: callSite.fileId });
    setFind(undefined);
    const caller = stateFiles?.find((file) => file.id === callSite.fileId);
    const changed = caller !== undefined && caller.version !== callSite.version;
    setCallerChanged(changed);
    setReturnTo(changed ? { openedFrom: 'source' } : callSite);
  };

  const files = useMemo(() => [...(latest.list?.files ?? [])].sort(byFileName), [latest.list]);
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
  const searchedText = useDeferredValue(fileFilter);
  const allCodeHits = useMemo(
    () => codeHits(stateFiles ?? [], searchedText),
    [searchedText, stateFiles],
  );
  const listedCodeHits = useMemo(
    () => hitsBeyond(listedFiles, allCodeHits),
    [allCodeHits, listedFiles],
  );
  const listedCount = listedFiles.length + listedCodeHits.length;
  // A link keeps only text that names a file; anything else may be code.
  const changeFileFilter = (text: string) => {
    setFind(undefined);
    onFileFilterChange(text, !text || files.some((file) => codeFileMatches(file, text)));
  };
  // A failed refresh leaves the files loaded before it; only a first load has nothing to show.
  const shownQueries = state === 'latest' ? [latest] : [stateQuery, latest];
  const outdated = shownQueries.filter(({ error, list }) => error && list);
  const unloaded = fileId ? stateQuery : (shownQueries.find(({ error }) => error) ?? latest);
  const loadError = unloaded.list ? undefined : unloaded.error;

  // The error and its button go away while this loads. The file area holds focus meanwhile, and
  // hands it on unless the user has moved.
  const retryFirstLoad = async () => {
    const area = fileArea.current;
    area?.focus({ preventScroll: true });
    const loaded = await unloaded.refresh();
    if (document.activeElement !== area) return;
    requestAnimationFrame(() => {
      if (!loaded) area?.querySelector<HTMLElement>('[data-retry]')?.focus();
      else if (!fileId) fileFilterInput.current?.focus();
    });
  };

  useSlashKey(fileFilterInput, true, () => fileFilterInput.current?.select());

  return (
    <div className="grid h-[calc(100vh-72px)] min-h-0 grid-cols-[16rem_minmax(0,1fr)]">
      <nav className="border-border bg-card flex min-h-0 flex-col border-r" aria-label="Code files">
        <div className="grid gap-2 p-3 pb-2">
          <p className="text-muted-foreground flex items-center gap-2 px-2 text-xs font-semibold tracking-wider uppercase">
            <FileCode2 size={15} aria-hidden="true" /> Files
            {latest.list ? (
              <span className="text-muted-foreground/70">
                {listedCount >= files.length ? files.length : `${listedCount} of ${files.length}`}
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
              className="peer h-8 pr-8 pl-8 text-xs"
              type="search"
              aria-label="Filter code files"
              aria-keyshortcuts="/"
              placeholder="Filter by name, URL, or code"
              value={fileFilter}
              onChange={(event) => changeFileFilter(event.target.value)}
              // ArrowDown moves from the filter into the files it left; Enter opens the first.
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  // Right after typing, the listed matches may still be those of the text before.
                  const first =
                    listedFiles[0] ??
                    hitsBeyond(listedFiles, codeHits(stateFiles ?? [], fileFilter))[0]?.file;
                  if (!first) return;
                  event.preventDefault();
                  openListed(first.id);
                  return;
                }
                if (event.key !== 'ArrowDown') return;
                const target = fileList.current?.querySelector<HTMLElement>('button');
                if (!target) return;
                event.preventDefault();
                target.focus();
              }}
            />
            <Kbd className="pointer-events-none absolute right-2.5 hidden peer-placeholder-shown:not-peer-focus:block">
              /
            </Kbd>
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
          {files.length > 0 && listedCount === 0 ? (
            <p className="text-muted-foreground px-2 text-xs" role="status">
              No file name or code matches.
            </p>
          ) : null}
          <CodeFileList
            ref={fileList}
            files={listedFiles}
            openId={fileId}
            filtered={listedFiles.length < files.length}
            codeHits={listedCodeHits}
            hitCounts={new Map(allCodeHits.map(({ file, count }) => [file.id, count]))}
            codeHitsLabel={state === 'latest' ? 'In code' : 'In published code'}
            onOpen={openListed}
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
            <div className="@container flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
              <FileHeading name={named.fileName} />
              <Badge variant="secondary">{fileTypeLabel(named)}</Badge>
              {format ? <Badge variant="outline">{format}</Badge> : null}
              {selected ? (
                <span className="text-muted-foreground text-xs">
                  {codeStateLabels[state]} · version {selected.version}
                  {state === 'latest' && publishedFiles ? (
                    <PublishedNote
                      latest={selected.version}
                      published={publishedFile?.version}
                      onCompare={(compare) => setHistory({ compare })}
                    />
                  ) : null}
                </span>
              ) : null}
            </div>
            <Button variant="outline" size="sm" onClick={() => setHistory({})}>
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
        {history && named ? (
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
            publishedVersion={publishedFile?.version}
            publicationStatus={{
              isLoading: published.isLoading,
              isLoaded: publishedFiles !== undefined,
              error: published.error,
              retry: published.refresh,
            }}
            initialPresentation={presentation}
            initialPair={history.compare}
            onClose={() => setHistory(undefined)}
            onAuthenticationFailure={onAuthenticationFailure}
          />
        ) : null}

        {callerChanged ? (
          <p
            className="border-border bg-muted/40 text-muted-foreground rounded-md border px-3 py-1.5 text-xs"
            role="status"
          >
            This file changed since you left it, so the include you opened may have moved.
          </p>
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
            <CodeError error={loadError} onRetry={() => void retryFirstLoad()} />
          ) : !fileId ? (
            latest.isLoading ? (
              <Skeleton className="h-full min-h-64" />
            ) : files.length === 0 ? (
              <Empty
                title="No code files"
                description="Zesty returned no templates, snippets, or endpoints for this instance."
              />
            ) : listedCount === 0 ? (
              <Empty
                title="No files match"
                description={`None of the ${files.length} files matches “${fileFilter.trim()}”.`}
                action={
                  <Button
                    variant="outline"
                    onClick={() => {
                      changeFileFilter('');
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
              files={stateFiles ?? []}
              {...(state === 'published' ? { latestFiles: files } : {})}
              hosts={hosts}
              collections={collections}
              toneFor={toneFor}
              presentation={presentation}
              onPresentationChange={setPresentation}
              {...(returnTo ? { returnTo } : {})}
              {...(find ? { find } : {})}
              onOpenSnippet={openSnippet}
              onViewLatest={(id) => viewState('latest', id)}
              onOpenCollection={onOpenCollection}
            />
          ) : stateQuery.isLoading || otherQuery.isLoading ? (
            <Skeleton className="h-full min-h-64" />
          ) : inOtherState ? (
            <Empty
              title={`No ${codeStateLabels[state].toLowerCase()} version`}
              description={`${inOtherState.fileName} has only a ${codeStateLabels[otherState].toLowerCase()} version.`}
              action={
                <Button variant="outline" onClick={() => viewState(otherState, fileId)}>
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
  /** The files of the selected code state, which includes name. */
  readonly files: readonly CodeFile[];
  /** The latest saved files, when the selected code state is another one. */
  readonly latestFiles?: readonly CodeFileSummary[];
  readonly hosts: WebEngineBaseUrlsResult;
  readonly collections: readonly CodeCollection[];
  readonly toneFor: ToneLookup;
  readonly presentation: SourcePresentation;
  readonly onPresentationChange: (presentation: SourcePresentation) => void;
  readonly returnTo?: CallSite;
  readonly find?: FoundText;
  readonly onOpenSnippet: (fileId: CodeFileZuid, callSite: CallSite) => void;
  readonly onViewLatest: (fileId: CodeFileZuid) => void;
  readonly onOpenCollection: (modelZuid: ModelZuid) => void;
}

/**
 * The listed files, then the ones whose code matches, as one Tab stop: the last focused file, else the open one, else the first.
 * Arrow keys, Home and End move between files; a real instance lists hundreds.
 */
function CodeFileList({
  ref,
  files,
  openId,
  filtered,
  codeHits,
  hitCounts,
  codeHitsLabel,
  onOpen,
  onLeaveTop,
}: {
  readonly ref: RefObject<HTMLDivElement | null>;
  /** Whether a filter leaves out files, which keeps the list at its first matches. */
  readonly filtered: boolean;
  /** ArrowUp on the first file, e.g. back to the filter above. */
  readonly onLeaveTop: () => void;
  readonly files: readonly Pick<CodeFile, 'id' | 'type' | 'fileName'>[];
  readonly openId: CodeFileZuid | undefined;
  /** The other files whose code matches the filter. */
  readonly codeHits: readonly CodeHit[];
  /** How often the code of any file matches the filter. */
  readonly hitCounts: ReadonlyMap<CodeFileZuid, number>;
  readonly codeHitsLabel: string;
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
  const ids = [...files.map((file) => file.id), ...codeHits.map(({ file }) => file.id)];
  const tabStop = [focusedId, openId].find((id) => id && ids.includes(id)) ?? ids[0];
  const buttonProps = (file: Pick<CodeFile, 'id' | 'type' | 'fileName'>) => ({
    file,
    open: file.id === openId,
    tabIndex: file.id === tabStop ? 0 : -1,
    onFocus: () => setFocus({ id: file.id, openId }),
    onClick: () => onOpen(file.id),
    'aria-describedby': keysHint,
  });
  return (
    <>
      <span id={keysHint} hidden>
        Arrow keys move between files.
      </span>
      <div
        ref={ref}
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
        <ul className="grid grid-cols-1 gap-0.5">
          {files.map((file) => {
            const count = hitCounts.get(file.id);
            return (
              <li key={file.id}>
                <FileButton
                  {...buttonProps(file)}
                  note={
                    count
                      ? `${fileTypeLabel(file)} · ${plural(count, 'match', 'matches')} in code`
                      : fileTypeLabel(file)
                  }
                />
              </li>
            );
          })}
        </ul>
        {codeHits.length ? (
          <section aria-label={codeHitsLabel}>
            <h3 className="text-muted-foreground px-2 pt-3 pb-1 text-[11px] font-semibold">
              {codeHitsLabel} · {codeHits.length}
            </h3>
            <ul className="grid grid-cols-1 gap-0.5">
              {codeHits.map(({ file, count }) => (
                <li key={file.id}>
                  <FileButton {...buttonProps(file)} note={plural(count, 'match', 'matches')} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}

function FileButton({
  file,
  open,
  note,
  onFocus,
  ...props
}: Omit<ComponentProps<'button'>, 'ref'> & {
  readonly file: Pick<CodeFile, 'type' | 'fileName'>;
  readonly open: boolean;
  /** The second line, e.g. the file's type. */
  readonly note: string;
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
        'hover:bg-surface-menu-hover focus-visible:ring-ring/45 @container grid w-full grid-cols-1 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2',
        open && 'bg-surface-menu-hover ring-primary/40 ring-1 ring-inset',
      )}
    >
      <span className="font-mono text-xs">
        <FileName name={file.fileName} />
      </span>
      <span className="text-muted-foreground text-[11px]">{note}</span>
    </TooltipTrigger>
  );
}

// Says after the latest version what is published, which is what a site serves.
function PublishedNote({
  latest,
  published,
  onCompare,
}: {
  readonly latest: number;
  readonly published: number | undefined;
  readonly onCompare: (pair: VersionNumberPair) => void;
}) {
  if (published === undefined) return ' · not published';
  if (published === latest) return ' · published';
  return (
    <>
      {' · '}
      <TooltipTrigger
        text={`Compare published version ${published} with latest version ${latest}`}
        render={<button type="button" />}
        className="text-foreground/80 hover:text-foreground focus-visible:ring-ring/45 rounded-sm underline decoration-dotted underline-offset-4 outline-none focus-visible:ring-2"
        onClick={() => onCompare({ before: published, after: latest })}
      >
        published version {published}
      </TooltipTrigger>
    </>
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
  latestFiles,
  hosts,
  collections,
  toneFor,
  presentation,
  onPresentationChange,
  returnTo,
  find,
  onOpenSnippet,
  onViewLatest,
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
        ...(latestFiles ? { latestFiles } : {}),
        ...(file.contentModelZuid ? { boundModelZuid: file.contentModelZuid } : {}),
      }),
    [collections, document, file.contentModelZuid, files, latestFiles, schemas],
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
      {...(find ? { find } : {})}
      fieldsLoading={isLoading || missing.length > 0}
      {...(failed ? { onRetryFields: retryFailed } : {})}
      toneFor={toneFor}
      onOpenSnippet={onOpenSnippet}
      onViewLatest={onViewLatest}
      onOpenCollection={onOpenCollection}
    />
  );
  if (!isEndpoint(file)) return source;
  return (
    <EndpointRequest
      instance={instance}
      state={state}
      file={file}
      files={files}
      hosts={hosts}
      showSourceFor={find ?? returnTo}
    >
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
        <Button variant="outline" data-retry="" onClick={onRetry}>
          Retry
        </Button>
      </CardFooter>
    </Card>
  );
}
