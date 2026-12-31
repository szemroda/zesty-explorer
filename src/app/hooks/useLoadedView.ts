import {
  hashKey,
  useQuery,
  useQueryClient,
  type Query,
  type QueryClient,
} from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collectionItemLimit,
  viewItemLimit,
  type CollectionNode,
  type CollectionSchema,
  type CollectionSnapshot,
  type ContentLanguage,
  type ContentScope,
  type ContentState,
  type ExplorerError,
  type LanguageCode,
} from '../../domain';
import { snapshotQueryKey, type CollectionApi, type CollectionLoadProgress } from '../../zesty-api';
import { credentialRevision } from '../credential-revision';
import { ExplorerQueryError, explorerFailure, runExplorerQuery } from './explorer-query';
import {
  fillsItemLimit,
  flattenCollectionNodes,
  loadCollection,
  loadView,
  rootLoadedView,
  viewLoadKey,
  ViewLoadError,
  type LoadedCollection,
  type LoadedView,
} from '../load-view';

interface LoadedViewQueryOptions {
  readonly api: CollectionApi;
  readonly root: CollectionNode | undefined;
  readonly contentState: ContentState;
  /** The language the view names, or undefined for the instance's default language. */
  readonly language: LanguageCode | undefined;
  readonly sessionToken: string;
  readonly enabled: boolean;
  /** Whether results need the related collections too, given the root's schema once it loads. */
  readonly requiresCompleteView: (rootSchema: CollectionSchema | undefined) => boolean;
}

export type LoadedViewQueryStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading-root'; readonly progress: CollectionLoadProgress | undefined }
  | { readonly kind: 'loading-related-data' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'failed'; readonly failure: ExplorerError };

export interface LoadedViewQueryResult {
  /** The scope the view is read in; undefined until its language is known. */
  readonly contentScope: ContentScope | undefined;
  /** The instance's active languages, default first; undefined while loading or after a failure. */
  readonly languages: readonly ContentLanguage[] | undefined;
  readonly loadedView: LoadedView | undefined;
  readonly rootSchema: CollectionSchema | undefined;
  readonly rootSnapshot: CollectionSnapshot | undefined;
  /** Whether every related collection of the loaded root has loaded or failed. */
  readonly relatedSettled: boolean;
  readonly status: LoadedViewQueryStatus;
  readonly authenticationFailed: boolean;
  /** Downloads the view's collections again; earlier views reload when they are next opened. */
  readonly refresh: () => Promise<boolean>;
  /** Loads the related collections that failed; the loaded ones stay as they are. */
  readonly retryFailed: () => Promise<void>;
  readonly retryRoot: () => Promise<void>;
}

function collectionQueryKey(
  credentialRevision: string,
  node: CollectionNode,
  contentScope: ContentScope,
) {
  return [
    'collection',
    credentialRevision,
    snapshotQueryKey(node.reference, contentScope),
  ] as const;
}

/** A view's query key without the time its root loaded, which a refresh changes. */
function viewIdentity(queryKey: readonly unknown[]): readonly unknown[] {
  return queryKey.toSpliced(1, 1);
}

function isTokenRejected(error: Error | null | undefined): boolean {
  const failure = error instanceof ViewLoadError ? error.failure : explorerFailure(error ?? null);
  return failure?.kind === 'authentication';
}

/**
 * An inactive view always leaves, because it holds on to the collections it was built from and
 * can be rebuilt from the cache. Small earlier collections stay cached for a quick return. Large
 * ones leave, because holding them with the current view can exhaust the tab's memory.
 */
function evictEarlierViews(queryClient: QueryClient, currentKeys: ReadonlySet<string>) {
  queryClient.removeQueries({ queryKey: ['view'], type: 'inactive' });
  const cached = queryClient.getQueriesData<LoadedCollection>({ queryKey: ['collection'] });
  const items = cached.reduce((sum, [, data]) => sum + (data?.snapshot.items.length ?? 0), 0);
  if (items <= viewItemLimit / 2) return;
  for (const [queryKey] of cached) {
    if (!currentKeys.has(String(queryKey[2]))) queryClient.removeQueries({ queryKey, exact: true });
  }
}

/**
 * Stops downloads no view waits for, such as of a collection removed while it was loading, and
 * drops collections read with an earlier session token.
 */
function dropOtherCollections(
  queryClient: QueryClient,
  credentialRevision: string,
  currentKeys: ReadonlySet<string>,
) {
  void queryClient.cancelQueries({
    queryKey: ['collection'],
    predicate: ({ queryKey }) => !currentKeys.has(String(queryKey[2])),
  });
  queryClient.removeQueries({
    queryKey: ['collection'],
    type: 'inactive',
    predicate: ({ queryKey }) => queryKey[1] !== credentialRevision,
  });
}

/**
 * The instance's default language. The app read only en-US before languages could be chosen, so
 * it still does for an instance that reports no active language.
 */
export function defaultLanguage(languages: readonly ContentLanguage[]): LanguageCode {
  return (languages.find((language) => language.isDefault) ?? languages[0])?.code ?? 'en-US';
}

// The language the view reads. A named language is trusted until the instance's languages are
// known, then only if it is still active.
function resolveLanguage(
  named: LanguageCode | undefined,
  languages: readonly ContentLanguage[] | undefined,
): LanguageCode | undefined {
  if (!languages) return named;
  if (named && languages.some((language) => language.code === named)) return named;
  return defaultLanguage(languages);
}

function hasAuthenticationFailure(
  rootFailure: ExplorerError | undefined,
  loadedView: LoadedView | undefined,
): boolean {
  if (rootFailure?.kind === 'authentication') return true;
  return [...(loadedView?.snapshots.snapshots.values() ?? [])].some(
    (state) => state.status === 'failed' && state.error.kind === 'authentication',
  );
}

function queryStatus(
  enabled: boolean,
  hasRoot: boolean,
  rootFailure: ExplorerError | undefined,
  descendantsAreFetching: boolean,
  requiresCompleteView: boolean,
  rootProgress: CollectionLoadProgress | undefined,
): LoadedViewQueryStatus {
  if (!enabled) return { kind: 'idle' };
  if (rootFailure) return { kind: 'failed', failure: rootFailure };
  if (!hasRoot) return { kind: 'loading-root', progress: rootProgress };
  if (requiresCompleteView && descendantsAreFetching) {
    return { kind: 'loading-related-data' };
  }
  return { kind: 'ready' };
}

export function useLoadedView({
  api,
  root,
  contentState,
  language,
  sessionToken,
  enabled,
  requiresCompleteView,
}: LoadedViewQueryOptions): LoadedViewQueryResult {
  const queryClient = useQueryClient();
  const credentials = useMemo(
    () => ({ revision: credentialRevision(sessionToken), sessionToken }),
    [sessionToken],
  );
  // Also feeds the language menu, so it loads even when the view names its language.
  const languagesQuery = useQuery<readonly ContentLanguage[], Error>({
    queryKey: [
      'languages',
      credentials.revision,
      root?.reference.deployment ?? '',
      root?.reference.instanceZuid ?? '',
    ],
    enabled: enabled && Boolean(root),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: ({ signal }) => {
      if (!root || !credentials.sessionToken) throw new Error('Language request is not ready.');
      return runExplorerQuery(api.loadLanguages(root.reference, credentials.sessionToken), signal);
    },
  });
  const resolvedLanguage = resolveLanguage(language, languagesQuery.data);
  const contentScope = useMemo<ContentScope | undefined>(
    () => (resolvedLanguage ? { state: contentState, language: resolvedLanguage } : undefined),
    [contentState, resolvedLanguage],
  );
  // Without a named language the view can't load until the default one is known.
  const keepsLanguages =
    languagesQuery.data !== undefined && !isTokenRejected(languagesQuery.error);
  const languagesFailure =
    language || keepsLanguages ? undefined : explorerFailure(languagesQuery.error);
  const [rootProgress, setRootProgress] = useState<CollectionLoadProgress>();
  const rootQueryKey =
    root && contentScope
      ? collectionQueryKey(credentials.revision, root, contentScope)
      : ['collection', 'closed'];
  const rootQuery = useQuery<LoadedCollection, Error>({
    queryKey: rootQueryKey,
    enabled: enabled && Boolean(contentScope),
    retry: false,
    // As a related collection of an earlier view it may have loaded only in part.
    staleTime: ({ state }) =>
      state.data && !fillsItemLimit(state.data, collectionItemLimit) ? 0 : Number.POSITIVE_INFINITY,
    // Comparing a refreshed collection item by item would block the page.
    structuralSharing: false,
    queryFn: async ({ signal }) => {
      if (!root || !contentScope || !credentials.sessionToken) {
        throw new Error('Collection request is not ready.');
      }
      setRootProgress(undefined);
      // A refresh keeps the table on screen, so nothing shows its progress.
      const isFirstLoad = queryClient.getQueryData(rootQueryKey) === undefined;
      const onProgress = isFirstLoad ? setRootProgress : undefined;
      try {
        return await loadCollection(
          api,
          root,
          contentScope,
          credentials.sessionToken,
          collectionItemLimit,
          signal,
          onProgress,
        );
      } catch (error) {
        if (error instanceof ViewLoadError) throw new ExplorerQueryError(error.failure);
        throw error;
      }
    },
  });

  const viewQueryKey =
    root && contentScope
      ? [
          'view',
          rootQuery.dataUpdatedAt,
          credentials.revision,
          contentScope,
          ...viewLoadKey(root, contentScope),
        ]
      : ['view', 'closed'];
  const viewHash = hashKey(viewIdentity(viewQueryKey));
  const viewQuery = useQuery<LoadedView, Error>({
    queryKey: viewQueryKey,
    enabled: enabled && Boolean(rootQuery.data),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    // A refreshed root rebuilds the same view; related items stay on screen until it is ready.
    placeholderData: (previous, previousQuery) =>
      previousQuery && hashKey(viewIdentity(previousQuery.queryKey)) === viewHash
        ? previous
        : undefined,
    queryFn: async ({ signal }) => {
      if (!root || !contentScope || !credentials.sessionToken || !rootQuery.data) {
        throw new Error('Collection request is not ready.');
      }
      return loadView(root, contentScope, rootQuery.data, async (node, itemLimit) => {
        signal.throwIfAborted();
        // The next view may wait for the same download, so a view that ends doesn't stop it.
        const queryKey = collectionQueryKey(credentials.revision, node, contentScope);
        const load = (staleTime: number) =>
          queryClient.fetchQuery({
            queryKey,
            staleTime,
            // Nothing observes it, so by default it would download again after five minutes.
            gcTime: Number.POSITIVE_INFINITY,
            structuralSharing: false,
            queryFn: ({ signal: collectionSignal }) =>
              loadCollection(
                api,
                node,
                contentScope,
                credentials.sessionToken,
                itemLimit,
                collectionSignal,
              ),
          });
        // A failed refresh leaves the items loaded before, which are better than none.
        const kept = () => {
          const state = queryClient.getQueryState<LoadedCollection>(queryKey);
          return isTokenRejected(state?.error) || state?.status !== 'error'
            ? undefined
            : state.data;
        };
        const loaded =
          kept() ??
          (await load(Number.POSITIVE_INFINITY).catch((error: unknown) => {
            const earlier = kept();
            if (earlier) return earlier;
            throw error;
          }));
        return fillsItemLimit(loaded, itemLimit) ? loaded : load(0);
      });
    },
  });

  const loadedView = useMemo(() => {
    if (!root || !contentScope || !rootQuery.data) return viewQuery.data;
    if (viewQuery.data && !viewQuery.isPlaceholderData) return viewQuery.data;
    return rootLoadedView(root, contentScope, rootQuery.data, viewQuery.data);
  }, [contentScope, root, rootQuery.data, viewQuery.data, viewQuery.isPlaceholderData]);
  // A root that only failed to refresh keeps the items it loaded before.
  const keepsLoadedRoot = rootQuery.data !== undefined && !isTokenRejected(rootQuery.error);
  const rootFailure =
    languagesFailure ?? (keepsLoadedRoot ? undefined : explorerFailure(rootQuery.error));

  const currentKeys = useMemo(
    () =>
      new Set(
        root && contentScope
          ? flattenCollectionNodes(root).map((node) =>
              snapshotQueryKey(node.reference, contentScope),
            )
          : [],
      ),
    [contentScope, root],
  );
  useEffect(() => {
    dropOtherCollections(queryClient, credentials.revision, currentKeys);
  }, [credentials.revision, currentKeys, queryClient]);
  useEffect(() => {
    if (currentKeys.size > 0) evictEarlierViews(queryClient, currentKeys);
  }, [currentKeys, loadedView, queryClient]);

  const rootQueryHash = hashKey(rootQueryKey);
  const refresh = useCallback(async () => {
    const collections = ['collection', credentials.revision];
    const inView = (query: Query) => currentKeys.has(String(query.queryKey[2]));
    await queryClient.invalidateQueries({
      queryKey: collections,
      refetchType: 'none',
      predicate: (query) => !inView(query),
    });
    // Items a failed refresh left are for the view that has them, not for a later one.
    queryClient.removeQueries({
      queryKey: collections,
      type: 'inactive',
      predicate: (query) => !inView(query) && query.state.status === 'error',
    });
    // A refreshed root rebuilds the view, so the collections it joins have to be ready first.
    await Promise.all([
      queryClient.refetchQueries({ queryKey: ['languages', credentials.revision], type: 'all' }),
      queryClient.refetchQueries({
        queryKey: collections,
        type: 'all',
        predicate: (query) => inView(query) && query.queryHash !== rootQueryHash,
      }),
    ]);
    await queryClient.refetchQueries({
      queryKey: collections,
      type: 'all',
      predicate: (query) => query.queryHash === rootQueryHash,
    });
    const cache = queryClient.getQueryCache();
    return [
      ...cache.findAll({ queryKey: ['languages', credentials.revision], type: 'active' }),
      ...cache.findAll({ queryKey: collections, predicate: inView }),
    ].every((query) => query.state.status !== 'error');
  }, [credentials.revision, currentKeys, queryClient, rootQueryHash]);
  const { refetch: refetchView } = viewQuery;
  const retryFailed = useCallback(async () => {
    await refetchView();
  }, [refetchView]);
  const refetchFailedRoot = languagesFailure ? languagesQuery.refetch : rootQuery.refetch;
  const retryRoot = useCallback(async () => {
    await refetchFailedRoot();
  }, [refetchFailedRoot]);

  const hasRoot = rootQuery.data !== undefined;
  const descendantsAreFetching = viewQuery.isFetching && !viewQuery.isPlaceholderData;
  const needsCompleteView = requiresCompleteView(rootQuery.data?.schema);
  // Progress belongs to the running load, not to a root that is still waiting to start.
  const shownProgress = rootQuery.isFetching ? rootProgress : undefined;
  // The view's tables render again only when this changes.
  const status = useMemo(
    () =>
      queryStatus(
        enabled,
        hasRoot,
        rootFailure,
        descendantsAreFetching,
        needsCompleteView,
        shownProgress,
      ),
    [descendantsAreFetching, enabled, hasRoot, needsCompleteView, rootFailure, shownProgress],
  );

  return {
    contentScope,
    languages: languagesQuery.data,
    loadedView,
    rootSchema: rootQuery.data?.schema,
    rootSnapshot: rootQuery.data?.snapshot,
    relatedSettled: !viewQuery.isPending && !viewQuery.isPlaceholderData,
    status,
    authenticationFailed: hasAuthenticationFailure(rootFailure, loadedView),
    refresh,
    retryFailed,
    retryRoot,
  };
}
