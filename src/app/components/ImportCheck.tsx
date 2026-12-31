import { FileSpreadsheet, LoaderCircle, ShieldCheck, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { toast } from 'sonner';
import type {
  CollectionCatalog,
  CollectionCatalogEntry,
  ExplorerError,
  ModelZuid,
} from '../../domain';
import { parseCsv, type ImportMapping } from '../../import-check';
import type { CollectionApi } from '../../zesty-api';
import { useFileDrop } from '../hooks/useFileDrop';
import { useImportCheck, type CsvSource, type ImportCheckState } from '../hooks/useImportCheck';
import { describeExplorerError } from '../error-message';
import { readCsvFile } from '../read-csv-file';
import { CollectionPicker } from './CollectionPicker';
import { ImportFileName } from './ImportFileName';
import { PredictionNote } from './ImportCheckSummary';
import { ImportCheckWorkspace } from './ImportCheckWorkspace';
import { RetryButton } from './IncompleteViewNotice';
import { Button } from './ui/button';

const noCollections: CollectionCatalog['collections'] = [];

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
  // What Change came from, so Cancel can go back to it.
  const [before, setBefore] = useState<{
    readonly modelZuid: ModelZuid | undefined;
    readonly mapping: ImportMapping | undefined;
  }>();
  const [openedFrom, setOpenedFrom] = useState<Element | null>(null);
  const [canceled, setCanceled] = useState(false);
  const [fileProblem, setFileProblem] = useState<{
    readonly problem: string;
    readonly recovery?: string;
  }>();
  const fileInput = useRef<HTMLInputElement>(null);
  const fileButton = useRef<HTMLButtonElement>(null);
  const latestFile = useRef<File>(null);
  const area = useRef<HTMLDivElement>(null);
  // Change starts in the collection picker it came to change.
  const pickerInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (before) pickerInput.current?.select();
  }, [before]);
  const { state, reload, retry, authenticationFailed } = useImportCheck({
    api,
    credentials,
    collections: catalog?.collections ?? noCollections,
    collection,
    source,
    mapping,
  });

  useEffect(() => onModelZuidChange(modelZuid), [modelZuid, onModelZuidChange]);

  useEffect(() => {
    if (authenticationFailed) onAuthenticationFailure();
  }, [authenticationFailed, onAuthenticationFailure]);

  const showsResults = state.status === 'ready' && !before && collection !== undefined;

  // Each file is checked against fresh Zesty data. One that can't be read leaves the check as it is.
  async function chooseFiles(files: readonly File[]) {
    const [file] = files;
    if (!file) return;
    setOpenedFrom(document.activeElement);
    latestFile.current = file;
    const read =
      files.length > 1 ? { problem: 'Drop one CSV file at a time.' } : await readCsvFile(file);
    // A larger file chosen before this one may finish reading after it.
    if (latestFile.current !== file) return;
    if ('problem' in read) {
      if (showsResults) toast.error(read.problem, { description: read.recovery });
      else setFileProblem(read);
      return;
    }
    const parsed = parseCsv(read.text);
    // The same columns keep the fields chosen for them.
    if (!sameHeader(parsed.header, source?.parsed.header)) setMapping(undefined);
    reload();
    setSource({ fileName: file.name, parsed });
    setFileProblem(undefined);
    setCanceled(false);
    setBefore(undefined);
  }

  const dragging = useFileDrop(area, (files) => void chooseFiles(files));

  function cancelChange() {
    // A file still being read belongs to the change.
    latestFile.current = null;
    setModelZuid(before?.modelZuid);
    setMapping(before?.mapping);
    setFileProblem(undefined);
    setCanceled(true);
    setBefore(undefined);
  }

  return (
    <div ref={area} className="relative">
      <input
        ref={fileInput}
        type="file"
        accept=".csv,text/csv"
        className="sr-only"
        // Visible buttons open it; one keyboard stop is enough.
        tabIndex={-1}
        aria-label="CSV file to check"
        onChange={(event) => {
          void chooseFiles([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
      {showsResults ? (
        <ImportCheckWorkspace
          check={state.check}
          collection={collection}
          focusOnOpen={canceled ? 'change' : 'headline'}
          openedFrom={openedFrom}
          onReplaceFile={() => fileInput.current?.click()}
          onChange={() => setBefore({ modelZuid, mapping })}
          onMappingChange={setMapping}
          onRetry={retry}
        />
      ) : (
        <div className="grid min-h-[calc(100vh-72px)] place-items-center p-6">
          <section
            className="grid w-full max-w-md grid-cols-[minmax(0,1fr)] gap-5"
            aria-labelledby="import-check-title"
            // Escape closes the picker's list first. Its closed field would clear itself.
            onKeyDownCapture={(event) => {
              if (event.key !== 'Escape' || !before) return;
              if ((event.target as HTMLElement).ariaExpanded === 'true') return;
              event.stopPropagation();
              cancelChange();
            }}
          >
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
                // The collection that Change came from gets its fields back.
                const original = before && entry?.reference.modelZuid === before.modelZuid;
                setMapping(original ? before.mapping : undefined);
              }}
            />
            <div className="grid gap-2">
              <Button
                ref={fileButton}
                variant={source ? 'outline' : 'default'}
                className="w-full"
                onClick={() => fileInput.current?.click()}
              >
                {source ? <FileSpreadsheet size={15} /> : <Upload size={15} />}
                {source ? <ImportFileName name={source.fileName} /> : 'Choose CSV file'}
              </Button>
              {fileProblem ? (
                <p className="text-sm wrap-anywhere" role="alert">
                  <span className="text-destructive font-medium">{fileProblem.problem}</span>{' '}
                  <span className="text-muted-foreground">{fileProblem.recovery}</span>
                </p>
              ) : source ? null : (
                <p className="text-muted-foreground text-center text-xs">or drop it here</p>
              )}
            </div>
            <SetupStatus state={state} onRetry={retry} finalFocus={fileButton} />
            {before ? (
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={cancelChange}>
                  Cancel
                </Button>
                <Button
                  disabled={state.status !== 'ready'}
                  onClick={() => {
                    setCanceled(false);
                    setBefore(undefined);
                  }}
                >
                  Show results
                </Button>
              </div>
            ) : null}
            <div className="grid gap-1.5">
              <p className="text-muted-foreground flex items-center gap-2 text-xs">
                <ShieldCheck size={14} className="shrink-0 text-emerald-500" aria-hidden="true" />
                The file stays in your browser. Nothing is written to Zesty.
              </p>
              <PredictionNote />
            </div>
          </section>
        </div>
      )}
      {dragging ? (
        <div className="border-primary bg-background/90 pointer-events-none absolute inset-2 z-50 grid place-items-center rounded-xl border-2 border-dashed">
          <p className="text-lg font-semibold">
            {collection ? `Drop to check against ${collection.label}` : 'Drop to choose this file'}
          </p>
        </div>
      ) : null}
    </div>
  );
}

const sameHeader = (header: readonly string[], other: readonly string[] | undefined) =>
  header.length === other?.length && header.every((name, index) => name === other[index]);

/** Failures that reading again can't fix; a rejected token is asked for by the app. */
const lastingFailures: ReadonlySet<ExplorerError['kind'] | undefined> = new Set([
  'authentication',
  'blocked-host',
  'data-limit',
  'invalid-input',
  'missing-resource',
] as const);

function SetupStatus({
  state: current,
  onRetry,
  finalFocus,
}: {
  readonly state: ImportCheckState;
  readonly onRetry: () => Promise<void>;
  /** Takes the focus Retry held once it goes. */
  readonly finalFocus: RefObject<HTMLElement | null>;
}) {
  // A failure stays, with its Retry and the focus on it, while it is read again.
  const [retried, setRetried] = useState<ImportCheckState>();
  const state = retried ?? current;
  if (state.status === 'loading') {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
        <LoaderCircle className="animate-spin" size={15} aria-hidden="true" /> {state.step}…
      </p>
    );
  }
  if (state.status === 'failed') {
    const { subject, failure } = state;
    const reason = failure && describeExplorerError(failure, window.location.origin);
    return (
      <div className="flex items-start gap-4 text-sm" role="alert">
        <div className="mr-auto grid gap-1">
          <p className="text-destructive font-medium">Couldn’t read {subject}.</p>
          {reason ? (
            <p className="text-muted-foreground">
              {reason.message} {reason.recovery}
            </p>
          ) : null}
        </div>
        {lastingFailures.has(failure?.kind) ? null : (
          <RetryButton
            finalFocus={finalFocus}
            onRetry={async () => {
              setRetried(state);
              await onRetry();
              setRetried(undefined);
            }}
          />
        )}
      </div>
    );
  }
  return null;
}
