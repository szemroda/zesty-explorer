import { FileSpreadsheet, LoaderCircle, ShieldCheck, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CollectionCatalog, CollectionCatalogEntry, ModelZuid } from '../../domain';
import { parseCsv, type ImportMapping } from '../../import-check';
import type { CollectionApi } from '../../zesty-api';
import { useImportCheck, type CsvSource, type ImportCheckState } from '../hooks/useImportCheck';
import { CollectionPicker } from './CollectionPicker';
import { PredictionNote } from './ImportCheckSummary';
import { ImportCheckWorkspace } from './ImportCheckWorkspace';
import { Button } from './ui/button';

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
      <ImportCheckWorkspace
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
