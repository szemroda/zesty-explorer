import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import type { Deployment, ExplorerError, InstanceList } from '../../domain';
import type { InstanceApi } from '../../zesty-api';
import { credentialRevision } from '../credential-revision';
import { explorerFailure, runExplorerQuery } from './explorer-query';
import type { CheckedToken } from './useTokenCheck';

interface InstanceListQueryOptions {
  readonly api: InstanceApi;
  readonly deployment: Deployment;
  readonly sessionToken: string;
  readonly enabled: boolean;
  /** A token check that already listed the instances, so opening the list loads nothing. */
  readonly checked: CheckedToken | undefined;
}

export interface InstanceListQueryResult {
  readonly list: InstanceList | undefined;
  readonly error: ExplorerError | undefined;
  readonly isLoading: boolean;
  readonly refresh: () => Promise<boolean>;
}

export function useInstanceList({
  api,
  deployment,
  sessionToken,
  enabled,
  checked,
}: InstanceListQueryOptions): InstanceListQueryResult {
  const queryClient = useQueryClient();
  const credentials = useMemo(
    () => ({ revision: credentialRevision(sessionToken), sessionToken }),
    [sessionToken],
  );
  const queryKey = ['instances', credentials.revision, deployment] as const;

  useEffect(() => {
    queryClient.removeQueries({
      queryKey: ['instances'],
      predicate: (query) => query.queryKey[1] !== credentials.revision,
    });
  }, [credentials.revision, queryClient]);

  const known =
    checked?.sessionToken === sessionToken && checked.deployment === deployment
      ? checked.list
      : undefined;
  const query = useQuery<InstanceList, Error>({
    queryKey,
    enabled: enabled && Boolean(credentials.sessionToken),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    ...(known && { initialData: known }),
    queryFn: ({ signal }) =>
      runExplorerQuery(api.loadInstances(deployment, credentials.sessionToken), signal),
  });
  // Every render has a new query result, but the same `refetch`.
  const { refetch } = query;
  const refresh = useCallback(async () => !(await refetch()).isError, [refetch]);
  return {
    list: query.data,
    error: explorerFailure(query.error),
    isLoading: query.isLoading,
    refresh,
  };
}
