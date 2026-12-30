import { Copy, ExternalLink, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import type { ContentItem, ContentItemReference } from '../../domain';
import type { ItemVersionApi } from '../../zesty-api';
import { itemDisplayLabel, managerItemUrl } from '../content-item-presentation';
import { copyText } from '../copy-text';
import { useItemVersionPreview } from '../hooks/useItemVersionPreview';
import {
  compareContentItems,
  describeComparison,
  resolveVersionPair,
  type VersionNumberPair,
} from '../item-version-comparison';
import {
  authorLabel,
  formattedDate,
  matchesVersionPreviewOption,
  savedDescription,
} from '../item-version-preview';
import { FieldsComparison, RawJsonComparison } from './ItemVersionComparison';
import {
  ModeToggle,
  ResourceNotice,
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
import { RichText, richTextBlockClassName } from './RichText';
import { cn } from '../lib/utils';
import { parseRichText } from '../rich-text';

interface ItemDetailsProps {
  readonly api: ItemVersionApi;
  readonly reference: ContentItemReference | undefined;
  readonly sessionToken: string;
  readonly credentialRevision: string;
  readonly item: ContentItem | undefined;
  readonly onClose: () => void;
  readonly onAuthenticationFailure: () => void;
  readonly finalFocus: ComponentProps<typeof DialogContent>['finalFocus'];
}

function formatted(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2) ?? '';
}

function isDetailFormat(value: unknown): value is 'fields' | 'raw' {
  return value === 'fields' || value === 'raw';
}

function CopyValue({ value, name }: { readonly value: unknown; readonly name: string }) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className="absolute top-2.5 right-2.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 pointer-coarse:opacity-100"
      aria-label={`Copy ${name}`}
      onClick={() => void copyText(formatted(value), `${name} copied`)}
    >
      <Copy size={13} />
    </Button>
  );
}

const htmlTag = /<\/?[a-z][^>]*>/i;

/**
 * One value as it reads best: HTML formatted like the table's rich text preview, text with its
 * line breaks, structures as indented JSON, and empty values named. Copy still copies the source.
 */
function FieldValue({ value }: { readonly value: unknown }) {
  if (value === null || value === undefined) {
    return <span className="text-muted-foreground italic">null</span>;
  }
  if (value === '') return <span className="text-muted-foreground italic">empty text</span>;
  if (typeof value === 'string') {
    const body = htmlTag.test(value) ? parseRichText(value) : undefined;
    if (body) {
      return (
        <div className={cn(richTextBlockClassName, 'text-xs leading-5')}>
          <RichText body={body} layout="block" />
        </div>
      );
    }
    return <span className="whitespace-pre-wrap">{value}</span>;
  }
  if (typeof value === 'object') {
    return (
      <pre className="m-0 font-mono text-xs leading-5 whitespace-pre-wrap text-code-content">
        {formatted(value)}
      </pre>
    );
  }
  return formatted(value);
}

function ValuesList({ values }: { readonly values: Readonly<Record<string, unknown>> }) {
  return (
    <dl className="m-0 divide-y divide-border border-y border-border">
      {Object.entries(values).map(([name, value]) => (
        <div className="group relative grid grid-cols-[150px_1fr] gap-4 px-3 py-3 pr-10" key={name}>
          <dt className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{name}</dt>
          <dd className="m-0 min-w-0 text-xs leading-5 text-foreground [overflow-wrap:anywhere]">
            <FieldValue value={value} />
          </dd>
          <CopyValue name={name} value={value} />
        </div>
      ))}
    </dl>
  );
}

function ItemDetailsPanel({
  api,
  reference,
  sessionToken,
  credentialRevision,
  item,
  onClose,
  onAuthenticationFailure,
  finalFocus,
}: Omit<ItemDetailsProps, 'item' | 'reference'> & {
  readonly item: ContentItem;
  readonly reference: ContentItemReference;
}) {
  const [format, setFormat] = useState<'fields' | 'raw'>('fields');
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<HistoryMode>('view');
  const [chosenPair, setChosenPair] = useState<VersionNumberPair>();
  // Focus starts in the version search, not on the Manager link, where Enter would leave the app.
  const searchInput = useRef<HTMLInputElement>(null);
  const preview = useItemVersionPreview({
    api,
    reference,
    currentItem: item,
    sessionToken,
    credentialRevision,
  });
  const authenticationFailed = [preview.history, preview.publishings, preview.authors].some(
    (resource) => resource.error?.kind === 'authentication',
  );
  useEffect(() => {
    if (authenticationFailed) onAuthenticationFailure();
  }, [authenticationFailed, onAuthenticationFailure]);
  const visibleOptions = useMemo(
    () =>
      preview.history.isLoading
        ? []
        : preview.options.filter((option) => matchesVersionPreviewOption(option, search)),
    [preview.history.isLoading, preview.options, search],
  );
  const selected = preview.selectedOption;
  const historyLoaded = !preview.history.isLoading && !preview.history.error;
  const pair =
    mode === 'compare' && historyLoaded
      ? resolveVersionPair(preview.options, selected?.number, chosenPair)
      : undefined;
  const comparison = pair ? compareContentItems(pair.before.item, pair.after.item) : undefined;
  const comparisonUnavailable = preview.history.isLoading
    ? 'Loading saved versions…'
    : preview.history.error
      ? 'Saved versions could not load.'
      : 'This item has only one saved version.';
  const managerUrl = managerItemUrl(reference, item.id);
  function selectMode(next: HistoryMode) {
    setMode(next);
    setChosenPair(undefined);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="grid h-[min(820px,calc(100vh-32px))] w-[min(1120px,calc(100vw-32px))] grid-rows-[65px_minmax(0,1fr)] gap-0 overflow-hidden p-0"
        aria-labelledby="details-title"
        initialFocus={searchInput}
        finalFocus={finalFocus}
        showCloseButton={false}
      >
        <DialogHeader className="flex grid-cols-none flex-row items-center justify-between border-b border-border px-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="shrink-0 text-[10px] font-bold tracking-[.12em] text-primary uppercase">
              Item history
            </span>
            <span className="h-4 w-px bg-border" aria-hidden="true" />
            <DialogTitle id="details-title" className="truncate text-base">
              {itemDisplayLabel(item)}
            </DialogTitle>
            <span className="shrink-0 font-mono text-xs text-muted-foreground">{item.id}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {managerUrl ? (
              <a
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
                href={managerUrl}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={14} aria-hidden="true" />
                Open in Zesty Manager
              </a>
            ) : null}
            <DialogClose
              render={<Button variant="ghost" size="icon-sm" />}
              aria-label="Close item history"
            >
              <X size={18} />
            </DialogClose>
          </div>
        </DialogHeader>

        <div className="grid min-h-0 grid-cols-[285px_minmax(0,1fr)]">
          <SavedVersionsSidebar
            isLoading={preview.history.isLoading}
            total={preview.history.error ? undefined : preview.options.length}
            searchRef={searchInput}
            search={mode === 'view' ? search : undefined}
            onSearchChange={setSearch}
          >
            {preview.history.error ? (
              <ResourceNotice
                label="Saved versions could not load."
                error={preview.history.error}
                retry={preview.history.retry}
              />
            ) : null}
            {preview.publishings.error ? (
              <ResourceNotice
                label="Publishing statuses could not load."
                error={preview.publishings.error}
                retry={preview.publishings.retry}
              />
            ) : null}
            {preview.authors.error ? (
              <ResourceNotice
                label="Authors could not load."
                error={preview.authors.error}
                retry={preview.authors.retry}
              />
            ) : null}
            {mode === 'compare' ? (
              pair ? (
                <VersionPairSelect options={preview.options} pair={pair} onChange={setChosenPair} />
              ) : historyLoaded ? (
                <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                  {comparisonUnavailable}
                </p>
              ) : null
            ) : (
              <>
                <VersionCardList
                  options={visibleOptions}
                  selectedNumber={selected?.number}
                  onSelect={preview.selectVersion}
                />
                {!preview.history.isLoading && visibleOptions.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                    No saved versions match this search.
                  </p>
                ) : null}
              </>
            )}
          </SavedVersionsSidebar>

          <section
            className="min-h-0 overflow-y-auto p-5 md:p-6"
            aria-label={mode === 'compare' ? 'Version comparison' : 'Version preview'}
          >
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
              {mode === 'compare' ? (
                <div>
                  <h2 className="text-2xl font-bold">
                    {pair
                      ? `Version ${pair.before.number} → ${pair.after.number}`
                      : 'Compare versions'}
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {comparison ? describeComparison(comparison) : comparisonUnavailable}
                  </p>
                </div>
              ) : (
                <>
                  <div>
                    <h2 className="text-2xl font-bold">Version {selected?.number ?? '—'}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {savedDescription(selected?.savedAt)} ·{' '}
                      {/* Until history loads, the item in view has no author to name yet. */}
                      {preview.history.isLoading
                        ? 'Loading author…'
                        : selected
                          ? authorLabel(selected)
                          : 'Author unavailable'}
                      {selected?.scheduledAt ? (
                        <span className="text-amber-300">
                          {' '}
                          · Publishes {formattedDate(selected.scheduledAt)}
                        </span>
                      ) : null}
                    </p>
                    {/* A row of their own, so moving between versions never shifts them. */}
                    {/* Kept one badge tall when empty, so stepping through versions never shifts the
                        fields below. */}
                    <div className="mt-2 min-h-5.5">
                      {selected ? <VersionBadges option={selected} /> : null}
                    </div>
                  </div>
                </>
              )}
            </div>

            <Tabs
              value={format}
              onValueChange={(value) => {
                if (!isDetailFormat(value)) return;
                setFormat(value);
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <TabsList aria-label="Item detail format">
                  <TabsTrigger value="fields">Fields</TabsTrigger>
                  <TabsTrigger value="raw">Raw JSON</TabsTrigger>
                </TabsList>
                <ModeToggle
                  label="Item history mode"
                  mode={mode}
                  onChange={selectMode}
                  compareDisabled={!historyLoaded || preview.options.length < 2}
                />
              </div>
              <TabsContent value="raw">
                {mode === 'view' ? (
                  <div className="grid gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="justify-self-end"
                      onClick={() =>
                        void copyText(
                          JSON.stringify(preview.selectedItem.raw, null, 2),
                          'Raw JSON copied',
                        )
                      }
                    >
                      <Copy size={13} aria-hidden="true" /> Copy JSON
                    </Button>
                    <pre className="overflow-auto rounded-lg border border-border bg-background p-4 font-mono text-xs leading-6 whitespace-pre text-code-content">
                      {JSON.stringify(preview.selectedItem.raw, null, 2)}
                    </pre>
                  </div>
                ) : pair ? (
                  <RawJsonComparison
                    key={`${pair.before.number}-${pair.after.number}`}
                    pair={pair}
                  />
                ) : null}
              </TabsContent>
              <TabsContent value="fields">
                {mode === 'view' ? (
                  <>
                    <h3 className="mt-3 mb-2 text-xs font-bold tracking-wide text-muted-foreground uppercase">
                      Content fields
                    </h3>
                    <ValuesList values={preview.selectedItem.fields} />
                    <h3 className="mt-6 mb-2 text-xs font-bold tracking-wide text-muted-foreground uppercase">
                      Technical metadata
                    </h3>
                    <ValuesList values={preview.selectedItem.metadata} />
                  </>
                ) : pair && comparison ? (
                  <FieldsComparison
                    key={`${pair.before.number}-${pair.after.number}`}
                    comparison={comparison}
                    pair={pair}
                  />
                ) : null}
              </TabsContent>
            </Tabs>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ItemDetails(props: ItemDetailsProps) {
  if (!props.item || !props.reference) return null;
  return <ItemDetailsPanel {...props} item={props.item} reference={props.reference} />;
}
