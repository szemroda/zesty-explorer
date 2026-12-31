import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import type { CollectionCatalog, ExplorerError, InstanceReference } from '../../domain';
import type { CollectionApi } from '../../zesty-api';
import { credentialRevision } from '../credential-revision';
import { explorerFailure, runExplorerQuery } from './explorer-query';

interface CollectionCatalogQueryOptions {
  readonly api: CollectionApi;
  readonly reference: InstanceReference | undefined;
  readonly sessionToken: string;
  readonly enabled: boolean;
}

export interface CollectionCatalogQueryResult {
  readonly catalog: CollectionCatalog | undefined;
  readonly error: ExplorerError | undefined;
  readonly isLoading: boolean;
  readonly isFetching: boolean;
  readonly refresh: () => Promise<boolean>;
}

export function useCollectionCatalog({
  api,
  reference,
  sessionToken,
  enabled,
}: CollectionCatalogQueryOptions): CollectionCatalogQueryResult {
  const queryClient = useQueryClient();
  const credentials = useMemo(
    () => ({ revision: credentialRevision(sessionToken), sessionToken }),
    [sessionToken],
  );
  const queryKey = [
    'catalog',
    credentials.revision,
    reference?.deployment ?? '',
    reference?.instanceZuid ?? '',
  ] as const;

  useEffect(() => {
    queryClient.removeQueries({
      queryKey: ['catalog'],
      predicate: (query) => query.queryKey[1] !== credentials.revision,
    });
  }, [credentials.revision, queryClient]);

  const query = useQuery<CollectionCatalog, Error>({
    queryKey,
    enabled,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async ({ signal }) => {
      if (!reference || !credentials.sessionToken) throw new Error('Catalog request is not ready.');
      return runExplorerQuery(
        api.loadCollectionCatalog(reference, credentials.sessionToken),
        signal,
      );
    },
  });

  // Every render has a new query result, but the same `refetch`.
  const { refetch } = query;
  const refresh = useCallback(async () => {
    const result = await refetch();
    return !result.isError;
  }, [refetch]);

  return {
    catalog: query.data,
    error: explorerFailure(query.error),
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    refresh,
  };
}
