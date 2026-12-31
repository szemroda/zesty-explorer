import {
  hashKey,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { Clock } from 'lucide-react';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import type {
  CollectionNode,
  ContentItem,
  ContentItemReference,
  ContentItemVersion,
} from '../../domain';
import type { BackgroundStanding } from '../../zesty-api';
import { explorerFailure } from '../hooks/explorer-query';
import { modelPublicationsQuery } from '../hooks/model-publications-query';
import {
  countSavedVersionsOnScreen,
  isSavedVersionsOnScreen,
  loadSavedVersions,
  savedVersionsQueryPrefix,
  type PublicationStatusSource,
} from '../hooks/publication-status-query';
import { useNearViewport } from '../hooks/useNearViewport';
import { contentItemVersionNumber } from '../item-version-preview';
import { publicationStatus, type PublicationStatus } from '../publication-status';
import { cn, listNames } from '../lib/utils';
import { MissingDataNotice, RetryButton } from './IncompleteViewNotice';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Skeleton } from './ui/skeleton';
import { TooltipTrigger } from './ui/tooltip';

const cacheTime = 5 * 60 * 1_000;
/** A latest saved item is its own latest version, so its status reads no version history. */
const latestHasNoHistory: readonly Pick<ContentItemVersion, 'number'>[] = [];
const StatusSourceContext = createContext<PublicationStatusSource | null>(null);

// Saved versions load newest render group first, so rows the user opened last load first.
let lastGroup = 0;
let renderGroup: number | undefined;
/** One request group for every cell mounted in the same render, newer than any earlier render. */
function currentRenderGroup(): number {
  if (renderGroup === undefined) {
    lastGroup += 1;
    renderGroup = lastGroup;
    queueMicrotask(() => {
      renderGroup = undefined;
    });
  }
  return renderGroup;
}
/** The newest group that shows each saved-versions query, so a queued load moves up when a newer row shows it. */
const newestGroups = new Map<string, number>();
/** The latest load of each saved-versions query; an earlier load still queued is not needed. */
const latestLoads = new Map<string, symbol>();

/**
 * Where a queued saved-versions load stands each time the request budget picks the next request.
 * Rows on or near the screen load first, then the rest of the table in the background. A load no
 * cell shows any more, or one a later load replaced, leaves the queue unsent; one already sent
 * finishes.
 */
function statusStanding(
  queryClient: QueryClient,
  queryHash: string,
  load: symbol,
  group: number,
): BackgroundStanding {
  if (
    latestLoads.get(queryHash) !== load ||
    // A row of a latest view still observes the query, disabled, and needs no saved versions.
    !queryClient.getQueryCache().get(queryHash)?.isActive()
  ) {
    return { kind: 'dropped' };
  }
  const rank = newestGroups.get(queryHash) ?? group;
  return isSavedVersionsOnScreen(queryHash) ? { kind: 'needed', rank } : { kind: 'prefetch', rank };
}

export function PublicationStatusProvider({
  api,
  sessionToken,
  credentialRevision,
  contentState,
  children,
}: PublicationStatusSource & { readonly children: ReactNode }) {
  return (
    <StatusSourceContext value={{ api, sessionToken, credentialRevision, contentState }}>
      {children}
    </StatusSourceContext>
  );
}

function formatPublishTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  );
}

type VersionRole = 'live' | 'saved' | 'scheduled';

const versionLooks: Readonly<
  Record<VersionRole, { readonly className: string; readonly glyph: ReactNode }>
> = {
  live: {
    className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
    glyph: <span className="size-1.5 rounded-full bg-current" />,
  },
  saved: {
    className: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
    glyph: <span className="size-1.5 rounded-full border border-current" />,
  },
  scheduled: {
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
    glyph: <Clock className="size-2.5" aria-hidden="true" />,
  },
};

// Only the version number, with the color and glyph of its role; the tooltip and accessible name
// say what it is. The table's arrow keys stop at it, so keyboard users can reach the tooltip.
function StatusBadge({
  version,
  description,
  role,
}: {
  readonly version: number;
  readonly description: string;
  readonly role: VersionRole;
}) {
  const { className, glyph } = versionLooks[role];
  return (
    <TooltipTrigger
      text={description}
      render={
        <Badge
          role="img"
          aria-label={description}
          tabIndex={-1}
          className={cn('gap-1 px-1.5', className)}
        />
      }
    >
      {glyph}v{version}
    </TooltipTrigger>
  );
}

interface PublicationStatusCellProps {
  readonly item: ContentItem;
  readonly reference: ContentItemReference;
}

/**
 * The item's saved versions, for a published view only: its rows show the published version, so
 * the latest saved one is read per item, queued behind rows on or near the screen. A row of a latest
 * view is its latest saved version and records it, so switching to Published needs no request.
 */
function useSavedVersions(
  source: PublicationStatusSource,
  item: ContentItem,
  reference: ContentItemReference,
  cell: RefObject<HTMLElement | null>,
) {
  const enabled = source.contentState === 'published';
  const near = useNearViewport(cell);
  const queryClient = useQueryClient();
  const [group] = useState(currentRenderGroup);
  // Tables pass a new reference object on every render, so the key is built from its fields.
  const { deployment, instanceZuid, modelZuid, itemZuid } = reference;
  const queryKey = useMemo(
    () => [
      ...savedVersionsQueryPrefix,
      source.credentialRevision,
      deployment,
      instanceZuid,
      modelZuid,
      itemZuid,
    ],
    [source.credentialRevision, deployment, instanceZuid, modelZuid, itemZuid],
  );
  const queryHash = hashKey(queryKey);
  const latestVersion = enabled ? undefined : contentItemVersionNumber(item);
  useEffect(() => {
    if (latestVersion === undefined) return;
    const record = () =>
      // Saved versions only grow, so a cached newer one (read after a Refresh) is kept.
      queryClient.setQueryData<readonly Pick<ContentItemVersion, 'number'>[]>(queryKey, (cached) =>
        cached?.some(({ number }) => number >= latestVersion)
          ? undefined
          : [{ number: latestVersion }],
      );
    // Cancelling searches every query, too slow for each row of a page when none is running.
    if (queryClient.getQueryState(queryKey)?.fetchStatus === 'idle') {
      record();
      return;
    }
    // A request a published view sent first is cancelled, so its late result cannot replace this.
    void queryClient.cancelQueries({ queryKey, exact: true }).then(record);
  }, [latestVersion, queryClient, queryKey]);
  useEffect(() => {
    if (!enabled) return;
    newestGroups.set(queryHash, Math.max(group, newestGroups.get(queryHash) ?? 0));
  }, [enabled, group, queryHash]);
  useEffect(() => {
    if (enabled && near) return countSavedVersionsOnScreen(queryHash);
  }, [enabled, near, queryHash]);
  const query = useQuery({
    queryKey,
    // The query function ignores TanStack's abort signal, so unmounting a row never aborts a sent
    // request; the budget drops a request that has not been sent yet.
    queryFn: () => {
      const load = Symbol(queryHash);
      latestLoads.set(queryHash, load);
      return loadSavedVersions(source, reference, () =>
        statusStanding(queryClient, queryHash, load, group),
      );
    },
    enabled,
    retry: false,
    staleTime: Infinity,
    gcTime: cacheTime,
  });
  // A latest view needs none of this query, so it neither shows nor retries its failures.
  return enabled
    ? { failure: shownFailure(query) ? query : undefined, versions: query.data }
    : { failure: undefined, versions: latestHasNoHistory };
}

/**
 * Whether a query failed and has nothing to show. A failed refresh leaves the data loaded before
 * it, and a load dropped unsent while no row showed it did not fail.
 */
function shownFailure(query: UseQueryResult<unknown>): boolean {
  return query.isError && !query.data && explorerFailure(query.error)?.kind !== 'cancelled';
}

function ConnectedPublicationStatusCell({
  source,
  item,
  reference,
}: PublicationStatusCellProps & { readonly source: PublicationStatusSource }) {
  const cell = useRef<HTMLSpanElement>(null);
  const publications = useQuery(modelPublicationsQuery(source, reference));
  const savedVersions = useSavedVersions(source, item, reference, cell);
  const versions = savedVersions.versions;
  const status = useMemo(
    () =>
      publications.data && versions
        ? (publicationStatus(
            contentItemVersionNumber(item),
            versions,
            publications.data.get(reference.itemZuid) ?? [],
            // The publications say what was live when they loaded, so schedules are read then too.
            new Date(publications.dataUpdatedAt),
          ) ?? null)
        : undefined,
    [item, publications.data, publications.dataUpdatedAt, reference.itemZuid, versions],
  );

  return (
    // Pills wrap rather than draw over the next column if the column is made narrow.
    <span ref={cell} className="flex min-w-0 flex-wrap items-center gap-1">
      {shownFailure(publications) ? (
        // <PublicationStatusNotice /> says why once for every table, with Retry.
        <span className="text-muted-foreground">Unavailable</span>
      ) : savedVersions.failure ? (
        <>
          <span className="text-muted-foreground">Unavailable</span>
          <Button
            variant="ghost"
            size="sm"
            tabIndex={-1}
            onClick={() => void savedVersions.failure?.refetch()}
          >
            Retry
          </Button>
        </>
      ) : status === null ? (
        // Zesty listed the item without a version, so there is nothing to compare.
        <span className="text-muted-foreground">Unavailable</span>
      ) : (
        <StatusContent status={status} publishedFirst={source.contentState === 'published'} />
      )}
    </span>
  );
}

// In a published view the row shows the published version, so its pill leads.
function StatusContent({
  status,
  publishedFirst,
}: {
  readonly status: PublicationStatus | undefined;
  readonly publishedFirst: boolean;
}) {
  if (status === undefined) {
    return (
      // Two pills, the usual shape, so a waiting row keeps the cell's width.
      <span className="flex gap-1" role="status" aria-label="Loading publication status">
        <Skeleton className="h-4.5 w-9 rounded-full" />
        <Skeleton className="h-4.5 w-9 rounded-full" />
      </span>
    );
  }

  const published = status.currentlyPublished;
  const scheduled = status.nextScheduled;
  const scheduledBadge = (version: number, publishAt: string, latest: boolean) => (
    <StatusBadge
      version={version}
      description={`${latest ? 'Latest saved version' : 'Version'} v${version} scheduled to publish ${formatPublishTime(publishAt)}`}
      role="scheduled"
    />
  );
  if (published === status.latestSaved) {
    return (
      <>
        <StatusBadge
          version={published}
          description={`Version v${published} is the latest saved and currently published version`}
          role="live"
        />
        {scheduled ? scheduledBadge(scheduled.version, scheduled.publishAt, false) : null}
      </>
    );
  }
  // A scheduled latest version says so in its own pill instead of repeating it.
  const latest =
    scheduled?.version === status.latestSaved ? (
      scheduledBadge(scheduled.version, scheduled.publishAt, true)
    ) : (
      <StatusBadge
        version={status.latestSaved}
        description={`Latest saved version v${status.latestSaved}`}
        role="saved"
      />
    );
  const live =
    published === undefined ? null : (
      <StatusBadge
        version={published}
        description={`Currently published version v${published}`}
        role="live"
      />
    );
  return (
    <>
      {publishedFirst ? live : latest}
      {publishedFirst ? latest : live}
      {scheduled && scheduled.version !== status.latestSaved
        ? scheduledBadge(scheduled.version, scheduled.publishAt, false)
        : null}
    </>
  );
}

export function PublicationStatusCell(props: PublicationStatusCellProps) {
  const source = useContext(StatusSourceContext);
  if (!source) return null;
  return <ConnectedPublicationStatusCell source={source} {...props} />;
}

interface PublicationStatusNoticeProps {
  /** The collections whose Status columns show. */
  readonly nodes: readonly CollectionNode[];
  /** Takes the focus Retry held once the notice goes. */
  readonly finalFocus: RefObject<HTMLElement | null>;
}

/** Says once which Status columns couldn't load, as one request reads all of a collection's. */
export function PublicationStatusNotice(props: PublicationStatusNoticeProps) {
  const source = useContext(StatusSourceContext);
  if (!source) return null;
  return <ConnectedPublicationStatusNotice source={source} {...props} />;
}

function ConnectedPublicationStatusNotice({
  source,
  nodes,
  finalFocus,
}: PublicationStatusNoticeProps & { readonly source: PublicationStatusSource }) {
  const collections = [
    ...new Map(nodes.map((node) => [node.reference.modelZuid, node] as const)).values(),
  ];
  // The cells load them; this only watches.
  const publications = useQueries({
    queries: collections.map(({ reference }) => ({
      ...modelPublicationsQuery(source, reference),
      enabled: false,
    })),
  });
  const [retrying, setRetrying] = useState<readonly CollectionNode[]>([]);
  const failed = collections.filter((node, index) => {
    const query = publications[index];
    return retrying.includes(node) || (query !== undefined && shownFailure(query));
  });
  if (failed.length === 0) return null;
  return (
    <MissingDataNotice>
      <p className="m-0">Publication status couldn’t load for {listNames(failed)}.</p>
      <RetryButton
        finalFocus={finalFocus}
        onRetry={async () => {
          setRetrying(failed);
          await Promise.all(
            publications.filter(shownFailure).map((publication) => publication.refetch()),
          );
          setRetrying([]);
        }}
      />
    </MissingDataNotice>
  );
}
