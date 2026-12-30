import { ExternalLink, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import type { CollectionSchema, ContentItem, ContentItemReference } from '../../domain';
import type { ItemVersionApi } from '../../zesty-api';
import {
  itemDisplayLabel,
  itemFieldPresentation,
  managerItemUrl,
  type ItemFieldPresentation,
} from '../content-item-presentation';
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
  savedDescription,
  searchVersionOptions,
} from '../item-version-preview';
import { CopyButton } from './CopyButton';
import { FieldName, ShownFieldValue } from './ItemField';
import { FieldsComparison, RawJsonComparison } from './ItemVersionComparison';
import {
  HistoryPaneHeader,
  ModeToggle,
  NoVersionsFound,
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
  /** The item's collection, which names and orders its fields. */
  readonly schema: CollectionSchema | undefined;
  /** Every item the view holds, to name related ones. */
  readonly loadedItems: () => ReadonlyMap<string, ContentItem>;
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

const htmlTag = /<\/?[a-z][^>]*>/i;

function isHtml(value: unknown): boolean {
  return typeof value === 'string' && htmlTag.test(value);
}

/**
 * One value as it reads best: HTML formatted like the table's rich text preview, text with its
 * line breaks, structures as indented JSON, and empty values named. `shown` replaces a value the
 * table shows otherwise, like a related item's name. Copy still copies the source.
 */
function FieldValue({
  value,
  shown,
}: {
  readonly value: unknown;
  readonly shown?: string | undefined;
}) {
  if (shown !== undefined) return <ShownFieldValue shown={shown} stored={value} />;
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

function ValuesList({
  values,
  fields,
}: {
  readonly values: Readonly<Record<string, unknown>>;
  /** Set for content fields; technical metadata has only names. */
  readonly fields?: ItemFieldPresentation;
}) {
  const entries = Object.entries(values);
  return (
    <dl className="m-0 divide-y divide-border border-y border-border">
      {(fields?.inOrder(entries, ([name]) => name) ?? entries).map(([name, value]) => (
        <div className="group relative grid grid-cols-[150px_1fr] gap-4 px-3 py-3 pr-10" key={name}>
          <dt className="min-w-0 text-xs leading-5 [overflow-wrap:anywhere]">
            <FieldName name={name} label={fields?.label(name)} />
          </dt>
          <dd className="m-0 min-w-0 text-xs leading-5 text-foreground [overflow-wrap:anywhere]">
            <FieldValue value={value} shown={fields?.text(name, value)} />
          </dd>
          <CopyButton
            iconOnly
            variant="ghost"
            size="icon-xs"
            className="absolute top-2.5 right-2.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 pointer-coarse:opacity-100"
            text={formatted(value)}
            name={fields?.label(name) ?? name}
            label={`Copy ${fields?.label(name) ?? name}${isHtml(value) ? ' as HTML' : ''}`}
          />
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
  schema,
  loadedItems,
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
  const fields = useMemo(() => itemFieldPresentation(schema, loadedItems), [schema, loadedItems]);
  const authenticationFailed = [preview.history, preview.publishings, preview.authors].some(
    (resource) => resource.error?.kind === 'authentication',
  );
  useEffect(() => {
    if (authenticationFailed) onAuthenticationFailure();
  }, [authenticationFailed, onAuthenticationFailure]);
  const visibleOptions = useMemo(
    () => (preview.history.isLoading ? [] : searchVersionOptions(preview.options, search)),
    [preview.history.isLoading, preview.options, search],
  );
  const selected = preview.selectedOption;
  const historyLoaded = preview.history.isLoaded;
  const pair =
    mode === 'compare' && historyLoaded
      ? resolveVersionPair(preview.options, selected?.number, chosenPair)
      : undefined;
  const comparison = pair ? compareContentItems(pair.before.item, pair.after.item) : undefined;
  const comparisonUnavailable = preview.history.isLoading
    ? 'Saved versions are loading…'
    : !historyLoaded
      ? 'Saved versions could not load.'
      : preview.options.length < 2
        ? 'This item has only one saved version.'
        : undefined;
  const rawJson = JSON.stringify(preview.selectedItem.raw, null, 2);
  const managerUrl = managerItemUrl(reference, item.id);
  function previewVersion(number: number) {
    preview.selectVersion(number);
    // Comparing starts from the previewed version; a chosen pair holds until another is previewed.
    if (number !== selected?.number) setChosenPair(undefined);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="grid h-[min(820px,calc(100vh-32px))] w-[min(1120px,calc(100vw-32px))] grid-rows-[65px_minmax(0,1fr)] gap-0 overflow-hidden p-0"
        aria-labelledby="details-title"
        data-over-notices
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
            <DialogTitle
              id="details-title"
              className="truncate text-base"
              // Previewed whole when cut off.
              data-cell-text
            >
              {itemDisplayLabel(item)}
            </DialogTitle>
            <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
              <span className="font-mono text-xs">{item.id}</span>
              <CopyButton
                iconOnly
                variant="ghost"
                size="icon-xs"
                text={item.id}
                name="Item ZUID"
                label="Copy item ZUID"
              />
            </span>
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
            total={historyLoaded ? preview.options.length : undefined}
            searchRef={searchInput}
            found={visibleOptions.length}
            search={mode === 'view' ? search : undefined}
            onSearchChange={setSearch}
            checking={
              historyLoaded && preview.publishings.isLoading
                ? 'Checking publication status…'
                : undefined
            }
          >
            <ResourceNotice
              resource={preview.history}
              label="Saved versions could not load."
              staleLabel="Couldn't refresh saved versions. Showing previously loaded versions."
            />
            <ResourceNotice
              resource={preview.publishings}
              label="Publication status could not load."
              staleLabel="Couldn't refresh publication status. Showing the one loaded before."
            />
            <ResourceNotice
              resource={preview.authors}
              label="Authors could not load."
              staleLabel="Couldn't refresh authors. Showing previously loaded names."
            />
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
                  onSelect={previewVersion}
                />
                {!preview.history.isLoading && visibleOptions.length === 0 ? (
                  <NoVersionsFound
                    sources={[
                      ['authors', preview.authors],
                      ['publication status', preview.publishings],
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
            <Tabs
              className="grid h-full grid-rows-[auto_minmax(0,1fr)] gap-0"
              value={format}
              onValueChange={(value) => {
                if (!isDetailFormat(value)) return;
                setFormat(value);
              }}
            >
              <HistoryPaneHeader
                title={
                  mode === 'view'
                    ? `Version ${selected?.number ?? '—'}`
                    : pair
                      ? `Version ${pair.before.number} → ${pair.after.number}`
                      : 'Compare versions'
                }
                badges={
                  mode === 'view' && selected ? <VersionBadges option={selected} /> : undefined
                }
                description={
                  mode === 'compare' ? (
                    comparison ? (
                      describeComparison(comparison)
                    ) : (
                      comparisonUnavailable
                    )
                  ) : (
                    <>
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
                    </>
                  )
                }
                toggle={
                  <ModeToggle
                    label="Item history mode"
                    mode={mode}
                    onChange={setMode}
                    compareUnavailable={comparisonUnavailable}
                  />
                }
                tabs={
                  <TabsList aria-label="Item detail format">
                    <TabsTrigger value="fields">Fields</TabsTrigger>
                    <TabsTrigger value="raw">Raw JSON</TabsTrigger>
                  </TabsList>
                }
                action={
                  format === 'raw' && mode === 'view' ? (
                    <CopyButton
                      variant="outline"
                      size="sm"
                      text={rawJson}
                      name="Raw JSON"
                      label="Copy JSON"
                    />
                  ) : undefined
                }
              />
              {/* Keyed to start at the top, except between versions, to follow one field. */}
              <div
                key={`${format} ${mode} ${pair?.before.number} ${pair?.after.number}`}
                className="min-h-0 overflow-y-auto px-5 pt-2 pb-5 md:px-6 md:pb-6"
              >
                <TabsContent value="raw">
                  {mode === 'view' ? (
                    <pre className="m-0 rounded-lg border border-border bg-background p-4 font-mono text-xs leading-6 whitespace-pre-wrap text-code-content [overflow-wrap:anywhere]">
                      {rawJson}
                    </pre>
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
                      <ValuesList values={preview.selectedItem.fields} fields={fields} />
                      <h3 className="mt-6 mb-2 text-xs font-bold tracking-wide text-muted-foreground uppercase">
                        Technical metadata
                      </h3>
                      <ValuesList values={preview.selectedItem.metadata} />
                    </>
                  ) : pair && comparison ? (
                    <FieldsComparison
                      key={`${pair.before.number}-${pair.after.number}`}
                      comparison={comparison}
                      fields={fields}
                      pair={pair}
                    />
                  ) : null}
                </TabsContent>
              </div>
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
