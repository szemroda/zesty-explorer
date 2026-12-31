// Code history: previews and compares saved versions of a code file, laid out like item history.
import { ExternalLink, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CodeFileZuid, InstanceReference } from '../../domain';
import type { CodeFileApi, ItemVersionApi } from '../../zesty-api';
import {
  formattedText,
  versionSource,
  type CodeVersionOption,
  type VersionContext,
  type VersionSource,
} from '../code-file-history';
import { managerCodeFileUrl, type ToneLookup } from '../code-presentation';
import type { VersionPreviewResource } from '../hooks/useItemVersionPreview';
import { useCodeFileHistory, type CodeCredentials } from '../hooks/useCodeFiles';
import {
  countChangedLines,
  diffTextSideBySide,
  resolveVersionPair,
  type SideBySideRow,
  type VersionNumberPair,
} from '../item-version-comparison';
import { authorLabel, savedDescription, searchVersionOptions } from '../item-version-preview';
import type { SourcePresentation } from './CodeSourceView';
import { HistoryNotices, NoVersionsFound } from './HistoryNotices';
import { SourceLines } from './SourceLines';
import { CopyButton } from './CopyButton';
import { SideBySideComparison } from './ItemVersionComparison';
import {
  HistoryPaneBody,
  HistoryPaneHeader,
  ModeToggle,
  VersionBadges,
  VersionCardList,
  SavedVersionsSidebar,
  VersionPairSelect,
  type HistoryMode,
} from './SavedVersions';
import { Button } from './ui/button';
import { buttonVariants } from './ui/button-variants';
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle } from './ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

interface CodeFileHistoryProps {
  readonly api: CodeFileApi & Pick<ItemVersionApi, 'loadInstanceUsers'>;
  readonly instance: InstanceReference;
  readonly credentials: CodeCredentials;
  readonly file: { readonly id: CodeFileZuid; readonly fileName: string };
  /** Colors saved sources the way the Code tab does. */
  readonly context: VersionContext;
  readonly toneFor: ToneLookup;
  /** The version open in the Code tab, previewed first. */
  readonly shownVersion: number | undefined;
  readonly publishedVersion: number | undefined;
  readonly publicationStatus: VersionPreviewResource;
  readonly initialPresentation: SourcePresentation;
  /** Versions to open on, compared. */
  readonly initialPair: VersionNumberPair | undefined;
  readonly onClose: () => void;
  readonly onAuthenticationFailure: () => void;
}

function isPresentation(value: unknown): value is SourcePresentation {
  return value === 'formatted' || value === 'saved';
}

function describeDiff(rows: readonly SideBySideRow[]): string {
  const { removed, added } = countChangedLines(rows);
  if (removed + added === 0) return 'No line differences';
  return `${removed} ${removed === 1 ? 'line' : 'lines'} removed · ${added} ${added === 1 ? 'line' : 'lines'} added`;
}

export function CodeFileHistory({
  api,
  instance,
  credentials,
  file,
  context,
  toneFor,
  shownVersion,
  publishedVersion,
  publicationStatus,
  initialPresentation,
  initialPair,
  onClose,
  onAuthenticationFailure,
}: CodeFileHistoryProps) {
  const [presentation, setPresentation] = useState(initialPresentation);
  const [search, setSearch] = useState('');
  // Focus starts in the version search, as in item details, or on the compared versions.
  const searchInput = useRef<HTMLInputElement>(null);
  const beforeSelect = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<HistoryMode>(initialPair ? 'compare' : 'view');
  const [selectedNumber, setSelectedNumber] = useState(shownVersion);
  const [chosenPair, setChosenPair] = useState(initialPair);
  const history = useCodeFileHistory({
    api,
    instance,
    fileId: file.id,
    publishedVersion,
    credentials,
  });
  const authenticationFailed = [history.versions, history.authors].some(
    (resource) => resource.error?.kind === 'authentication',
  );
  useEffect(() => {
    if (authenticationFailed) onAuthenticationFailure();
  }, [authenticationFailed, onAuthenticationFailure]);

  const { options } = history;
  const visibleOptions = useMemo(() => searchVersionOptions(options, search), [options, search]);
  const selected = options.find((option) => option.number === selectedNumber) ?? options[0];
  const historyLoaded = history.versions.isLoaded;
  const pair = useMemo(
    () =>
      mode === 'compare' && historyLoaded
        ? resolveVersionPair(options, selected?.number, chosenPair)
        : undefined,
    [chosenPair, historyLoaded, mode, options, selected?.number],
  );
  // The dialog holds focus until the versions to choose from arrive.
  const pairShown = pair !== undefined;
  useEffect(() => {
    if (pairShown && document.activeElement === popup.current) beforeSelect.current?.focus();
  }, [pairShown]);
  const selectedSource = useMemo(
    () => (selected ? versionSource(file.fileName, selected.code, context) : undefined),
    [context, file.fileName, selected],
  );
  const shownText = useCallback(
    (option: CodeVersionOption) =>
      presentation === 'saved' ? option.code : formattedText(file.fileName, option.code),
    [file.fileName, presentation],
  );
  const rows = useMemo(() => {
    if (!pair) return undefined;
    return diffTextSideBySide(shownText(pair.before), shownText(pair.after));
  }, [pair, shownText]);
  const content =
    mode === 'view' ? (
      selectedSource ? (
        <VersionSourceLines source={selectedSource} presentation={presentation} toneFor={toneFor} />
      ) : null
    ) : pair && rows ? (
      <SideBySideComparison
        key={`${pair.before.number}-${pair.after.number}-${presentation}`}
        label="Source comparison"
        rows={rows}
        pair={pair}
        identicalMessage={
          pair.before.code === pair.after.code
            ? 'The sources of these versions are identical.'
            : 'These versions differ only in whitespace outside strings. Switch to As saved to see it.'
        }
      />
    ) : null;
  const missingVersion =
    historyLoaded && chosenPair
      ? [chosenPair.before, chosenPair.after].find(
          (number) => !options.some((option) => option.number === number),
        )
      : undefined;
  const comparisonUnavailable = history.versions.isLoading
    ? 'Saved versions are loading…'
    : !historyLoaded
      ? 'Saved versions couldn’t load.'
      : options.length < 2
        ? 'This file has only one saved version.'
        : undefined;
  function previewVersion(number: number) {
    setSelectedNumber(number);
    // As in item details, a chosen pair holds until another version is previewed.
    if (number !== selected?.number) setChosenPair(undefined);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="grid h-[min(820px,calc(100vh-32px))] w-[min(1120px,calc(100vw-32px))] grid-rows-[65px_minmax(0,1fr)] gap-0 overflow-hidden p-0"
        aria-labelledby="code-history-title"
        data-over-notices
        ref={popup}
        initialFocus={() =>
          [searchInput.current, beforeSelect.current].find(
            (control) => control?.disabled === false,
          ) ?? popup.current
        }
        showCloseButton={false}
      >
        <DialogHeader className="flex grid-cols-none flex-row items-center justify-between border-b border-border px-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="shrink-0 text-[10px] font-bold tracking-[.12em] text-primary uppercase">
              Code history
            </span>
            <span className="h-4 w-px bg-border" aria-hidden="true" />
            <DialogTitle
              id="code-history-title"
              className="truncate font-mono text-base"
              // Previewed whole when cut off.
              data-cell-text
            >
              {file.fileName}
            </DialogTitle>
            <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
              <span className="font-mono text-xs">{file.id}</span>
              <CopyButton
                iconOnly
                variant="ghost"
                size="icon-xs"
                text={file.id}
                name="File ZUID"
                label="Copy file ZUID"
              />
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <a
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
              href={managerCodeFileUrl(instance, file.id)}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={14} aria-hidden="true" />
              Open in Zesty Manager
            </a>
            <DialogClose
              render={<Button variant="ghost" size="icon-sm" />}
              aria-label="Close code history"
            >
              <X size={18} />
            </DialogClose>
          </div>
        </DialogHeader>

        <div className="grid min-h-0 grid-cols-[285px_minmax(0,1fr)]">
          <SavedVersionsSidebar
            isLoading={history.versions.isLoading}
            total={historyLoaded ? (search ? options.length : history.total) : undefined}
            found={visibleOptions.length}
            search={mode === 'view' ? search : undefined}
            onSearchChange={setSearch}
            searchRef={searchInput}
          >
            <HistoryNotices
              sources={[
                {
                  name: 'Saved versions',
                  resource: history.versions,
                  essential: true,
                  failure: history.versions.error?.message,
                  recovery:
                    history.versions.error?.kind === 'missing-resource'
                      ? 'Refresh the Code tab to update its file list.'
                      : undefined,
                },
                {
                  name: 'Publication status',
                  resource: publicationStatus,
                },
                { name: 'Authors', resource: history.authors },
              ]}
            />
            {history.total > options.length ? (
              <p className="px-2 text-xs text-muted-foreground" role="status">
                Zesty returned only the newest {options.length} of {history.total} saved versions.
                Older versions are not listed.
              </p>
            ) : null}
            {mode === 'compare' && missingVersion !== undefined ? (
              <p className="px-2 text-xs text-muted-foreground" role="status">
                Zesty did not return version {missingVersion}, so other versions are compared.
              </p>
            ) : null}
            {mode === 'compare' ? (
              pair ? (
                <VersionPairSelect
                  options={options}
                  pair={pair}
                  onChange={setChosenPair}
                  beforeRef={beforeSelect}
                />
              ) : null
            ) : (
              <>
                <VersionCardList
                  options={visibleOptions}
                  selectedNumber={selected?.number}
                  onSelect={previewVersion}
                />
                {options.length > 0 && visibleOptions.length === 0 ? (
                  <NoVersionsFound
                    historyLoaded
                    sources={[
                      ['publication status', publicationStatus],
                      ['authors', history.authors],
                    ]}
                  />
                ) : null}
              </>
            )}
          </SavedVersionsSidebar>

          <section
            className="min-h-0"
            aria-label={mode === 'compare' ? 'Version comparison' : 'Version preview'}
          >
            {historyLoaded && options.length === 0 ? (
              <p
                className="mx-auto mt-[8vh] max-w-md text-center text-sm text-muted-foreground"
                role="status"
              >
                Zesty returned no saved versions of this file.
              </p>
            ) : selected ? (
              <Tabs
                className="grid h-full grid-rows-[auto_minmax(0,1fr)] gap-0"
                value={presentation}
                onValueChange={(value) => {
                  if (isPresentation(value)) setPresentation(value);
                }}
              >
                <HistoryPaneHeader
                  title={
                    mode === 'view'
                      ? `Version ${selected.number}`
                      : pair
                        ? `Version ${pair.before.number} → ${pair.after.number}`
                        : 'Compare versions'
                  }
                  badges={mode === 'view' ? <VersionBadges option={selected} /> : undefined}
                  description={
                    mode === 'view'
                      ? `${savedDescription(selected.savedAt)} · ${authorLabel(selected)}`
                      : rows
                        ? describeDiff(rows)
                        : comparisonUnavailable
                  }
                  toggle={
                    <ModeToggle
                      label="Code history mode"
                      mode={mode}
                      onChange={setMode}
                      compareUnavailable={comparisonUnavailable}
                    />
                  }
                  tabs={
                    <TabsList aria-label="Source presentation">
                      <TabsTrigger value="formatted">Formatted</TabsTrigger>
                      <TabsTrigger value="saved">As saved</TabsTrigger>
                    </TabsList>
                  }
                  action={
                    mode === 'view' ? (
                      <CopyButton
                        variant="outline"
                        size="sm"
                        text={selected.code}
                        name={`Source of version ${selected.number}`}
                        label={presentation === 'formatted' ? 'Copy as saved' : 'Copy'}
                      />
                    ) : undefined
                  }
                />
                <HistoryPaneBody mode={mode} presentation={presentation} pair={pair}>
                  {/* Only the active panel mounts, so both render the chosen presentation. */}
                  <TabsContent value="formatted">{content}</TabsContent>
                  <TabsContent value="saved">{content}</TabsContent>
                </HistoryPaneBody>
              </Tabs>
            ) : history.versions.isLoading ? null : (
              <p className="mx-auto mt-[8vh] max-w-md text-center text-sm text-muted-foreground">
                Saved versions couldn’t load.
              </p>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function VersionSourceLines({
  source,
  presentation,
  toneFor,
}: {
  readonly source: VersionSource;
  readonly presentation: SourcePresentation;
  readonly toneFor: ToneLookup;
}) {
  const saved = presentation === 'saved';
  return (
    <div className="mt-3 overflow-auto rounded-lg border border-border bg-surface-recessed py-2 font-mono text-[12px] leading-6 [tab-size:2]">
      <SourceLines
        lines={saved ? source.saved : source.formatted}
        saved={saved}
        toneFor={toneFor}
      />
    </div>
  );
}
