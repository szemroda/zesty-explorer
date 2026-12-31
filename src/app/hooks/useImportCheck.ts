// Loads what an import check needs: the schema, the existing items and the related collections.
// Every request is a read; nothing is written to Zesty.
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import type {
  CollectionCatalogEntry,
  CollectionReference,
  ContentScope,
  ExplorerError,
  ModelZuid,
} from '../../domain';
import {
  checkImport,
  indexExistingPaths,
  suggestMapping,
  type ImportCheck,
  type ImportMapping,
  type ParsedCsv,
  type UncheckedCollection,
} from '../../import-check';
import type { CollectionApi } from '../../zesty-api';
import { explorerFailure, runExplorerQuery } from './explorer-query';
import { defaultLanguage } from './useLoadedView';

export interface CsvSource {
  readonly fileName: string;
  readonly parsed: ParsedCsv;
}

export type ImportCheckState =
  | { readonly status: 'waiting' }
  | { readonly status: 'loading'; readonly step: string }
  | {
      readonly status: 'failed';
      /** What couldn't be read. */
      readonly subject: string;
      /** Why, or undefined for an error that isn't Zesty's. */
      readonly failure: ExplorerError | undefined;
    }
  | { readonly status: 'ready'; readonly check: ImportCheck };

export interface ImportCheckQuery {
  readonly state: ImportCheckState;
  /** The session token was rejected; the app should ask for a new one. */
  readonly authenticationFailed: boolean;
  /** Reads the Zesty data again, e.g. after an import changed the collection. */
  readonly reload: () => void;
  /** Reads only what couldn't be read. */
  readonly retry: () => Promise<void>;
}

const queryRoot = 'import-check';

/** The ZUIDs in each related collection, and the collections that couldn't be read completely. */
interface RelatedItems {
  readonly items: ReadonlyMap<string, ReadonlySet<string>>;
  readonly unchecked: ReadonlyMap<ModelZuid, UncheckedCollection['because']>;
}

/**
 * Reads the open check's Zesty data again; the results stay on screen until it arrives. Data of
 * other collections is read again when they are next checked.
 */
export async function refreshImportCheck(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries(
    { queryKey: [queryRoot], refetchType: 'active' },
    { throwOnError: true },
  );
}

export function useImportCheck({
  api,
  credentials,
  collections,
  collection,
  source,
  mapping,
}: {
  readonly api: CollectionApi;
  readonly credentials: { readonly revision: string; readonly sessionToken: string };
  /** The whole catalog, to name related collections. */
  readonly collections: readonly CollectionCatalogEntry[];
  readonly collection: CollectionCatalogEntry | undefined;
  readonly source: CsvSource | undefined;
  /** The user's column mapping; the check suggests one when absent. */
  readonly mapping: ImportMapping | undefined;
}): ImportCheckQuery {
  const queryClient = useQueryClient();
  const reference = collection?.reference;
  const enabled = Boolean(reference && source && credentials.sessionToken);
  const scope = [
    queryRoot,
    credentials.revision,
    reference?.deployment,
    reference?.instanceZuid,
  ] as const;

  useEffect(() => {
    queryClient.removeQueries({
      queryKey: [queryRoot],
      predicate: (query) => query.queryKey[1] !== credentials.revision,
    });
  }, [credentials.revision, queryClient]);

  const schema = useQuery({
    queryKey: [...scope, 'schema', reference?.modelZuid],
    enabled,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: ({ signal }) =>
      runExplorerQuery(api.loadCollectionSchema(reference!, credentials.sessionToken), signal),
  });
  const languages = useQuery({
    queryKey: [...scope, 'languages'],
    enabled,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: ({ signal }) =>
      runExplorerQuery(api.loadLanguages(reference!, credentials.sessionToken), signal),
  });
  // Zesty's Import CSV names no language, so it creates items in the instance's default one.
  const language = languages.data ? defaultLanguage(languages.data) : undefined;
  const importScope = useMemo<ContentScope | undefined>(
    () => (language ? { state: 'latest', language } : undefined),
    [language],
  );
  const existing = useQuery({
    queryKey: [...scope, 'items', reference?.modelZuid, language],
    enabled: enabled && Boolean(importScope),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    // Keeps only what the check reads, so a large collection doesn't stay in memory twice.
    queryFn: async ({ signal }) => {
      const snapshot = await runExplorerQuery(
        api.loadCollectionSnapshot(reference!, importScope!, credentials.sessionToken),
        signal,
      );
      return { paths: indexExistingPaths(snapshot.items), partial: snapshot.partial };
    },
  });
  const relatedModels = useMemo(
    () => [
      ...new Set(
        (schema.data?.fields ?? []).flatMap((field) =>
          field.relatedModelZuid ? [field.relatedModelZuid] : [],
        ),
      ),
    ],
    [schema.data],
  );
  // A related collection that can't be read completely is left out, so its ZUIDs go unchecked
  // instead of failing the whole check; `unchecked` tells which.
  const relatedKey = [...scope, 'related', relatedModels, language];
  const related = useQuery<RelatedItems>({
    queryKey: relatedKey,
    enabled: enabled && schema.isSuccess && Boolean(importScope),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async ({ signal }) => {
      // One collection at a time, keeping only its ZUIDs, so large collections don't add up in memory.
      // Refresh marks the earlier data invalid; Retry keeps what it read.
      const earlier = queryClient.getQueryState<RelatedItems>(relatedKey);
      const kept = earlier?.isInvalidated ? undefined : earlier?.data;
      const items = new Map(kept?.items);
      const unchecked = new Map(kept?.unchecked);
      for (const modelZuid of relatedModels) {
        if (items.has(modelZuid) || unchecked.get(modelZuid) === 'item-limit') continue;
        unchecked.delete(modelZuid);
        const relatedReference: CollectionReference = { ...reference!, modelZuid, area: 'other' };
        const snapshot = await runExplorerQuery(
          api.loadCollectionSnapshot(relatedReference, importScope!, credentials.sessionToken),
          signal,
        ).catch(() => undefined);
        if (snapshot && !snapshot.partial) {
          items.set(modelZuid, new Set(snapshot.items.map((item) => item.id)));
        } else {
          unchecked.set(modelZuid, snapshot ? 'item-limit' : 'failed');
        }
      }
      return { items, unchecked };
    },
  });

  const reload = useCallback(
    () => void queryClient.resetQueries({ queryKey: [queryRoot] }),
    [queryClient],
  );

  async function retry() {
    const failed = [schema, languages, existing].filter((query) => query.isError);
    const relatedFailed = [...(related.data?.unchecked.values() ?? [])].includes('failed');
    await Promise.all([...failed, ...(relatedFailed ? [related] : [])].map((q) => q.refetch()));
  }

  const state = useMemo((): ImportCheckState => {
    if (!collection || !source) return { status: 'waiting' };
    if (schema.data && existing.data && related.data) {
      const nameOf = (modelZuid: ModelZuid) =>
        collections.find((entry) => entry.reference.modelZuid === modelZuid)?.label ??
        'A related collection';
      const unchecked: UncheckedCollection[] = [...related.data.unchecked].map(
        ([modelZuid, because]) => ({ label: nameOf(modelZuid), target: false, because }),
      );
      if (existing.data.partial) {
        unchecked.unshift({ label: collection.label, target: true, because: 'item-limit' });
      }
      return {
        status: 'ready',
        check: checkImport({
          fileName: source.fileName,
          parsed: source.parsed,
          mapping: mapping ?? suggestMapping(source.parsed.header, schema.data, collection.type),
          schema: schema.data,
          modelType: collection.type,
          existingPaths: existing.data.paths,
          relatedItems: related.data.items,
          unchecked,
        }),
      };
    }
    const error = schema.error ?? existing.error ?? related.error;
    if (error ?? languages.error) {
      return {
        status: 'failed',
        subject: error ? collection.label : 'the instance’s languages',
        failure: explorerFailure(error ?? languages.error),
      };
    }
    if (!schema.data) return { status: 'loading', step: 'Reading the content model' };
    if (!languages.data) return { status: 'loading', step: 'Reading the instance languages' };
    if (!existing.data) return { status: 'loading', step: 'Reading existing items' };
    return { status: 'loading', step: 'Reading related collections' };
  }, [
    collection,
    collections,
    existing.data,
    existing.error,
    languages.data,
    languages.error,
    mapping,
    related.data,
    related.error,
    schema.data,
    schema.error,
    source,
  ]);

  const authenticationFailed = [schema.error, languages.error, existing.error].some(
    (error) => explorerFailure(error)?.kind === 'authentication',
  );
  return { state, reload, retry, authenticationFailed };
}
