import { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { parseCsv } from '../../import-check';
import { collectionApi } from '../../test/app-helpers';
import { collectionNode, queryClientWrapper } from '../../test/fixtures';
import type { CollectionApi } from '../../zesty-api';
import { refreshImportCheck, useImportCheck } from './useImportCheck';

describe('import check query', () => {
  it('reads a collection again after Refresh, even one that was not open then', async () => {
    const client = new QueryClient();
    client.setQueryData(['import-check', 'revision', 'closed'], 'before the refresh');
    await refreshImportCheck(client);
    expect(client.getQueryState(['import-check', 'revision', 'closed'])?.isInvalidated).toBe(true);
  });

  it('compares the file with items in the instance default language', async () => {
    const loadCollectionSnapshot = vi.fn<CollectionApi['loadCollectionSnapshot']>(
      (reference, scope) =>
        Effect.succeed({
          id: `snapshot-${reference.modelZuid}`,
          instanceZuid: reference.instanceZuid,
          modelZuid: reference.modelZuid,
          ...scope,
          items: [],
          itemsById: new Map(),
          partial: false,
        }),
    );
    const api = collectionApi({
      loadLanguages: () =>
        Effect.succeed([
          { code: 'en-US', name: 'English (US)', isDefault: false },
          { code: 'de-DE', name: 'German', isDefault: true },
        ]),
      loadCollectionSchema: (reference) =>
        Effect.succeed({
          modelZuid: reference.modelZuid,
          label: 'Stores',
          fields: [
            {
              id: '12-region',
              name: 'region',
              label: 'Region',
              kind: 'relationship',
              relatedModelZuid: '6-region',
            },
          ],
        }),
      loadCollectionSnapshot,
    });
    const { result } = renderHook(
      () =>
        useImportCheck({
          api,
          credentials: { revision: 'revision', sessionToken: 'session-token' },
          collections: [],
          collection: {
            label: 'Stores',
            name: 'stores',
            type: 'dataset',
            group: 'content',
            reference: collectionNode('node-stores', '6-stores').reference,
          },
          source: { fileName: 'stores.csv', parsed: parseCsv('title\nBerlin\n') },
          mapping: undefined,
        }),
      { wrapper: queryClientWrapper(new QueryClient()) },
    );

    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(
      loadCollectionSnapshot.mock.calls.map(([reference, scope]) => [reference.modelZuid, scope]),
    ).toEqual([
      ['6-stores', { state: 'latest', language: 'de-DE' }],
      ['6-region', { state: 'latest', language: 'de-DE' }],
    ]);
  });

  it('reads only the related collections that failed again on Retry', async () => {
    const down = new Set(['6-region']);
    const loads: string[] = [];
    const api = collectionApi({
      loadLanguages: () =>
        Effect.succeed([{ code: 'en-US', name: 'English (US)', isDefault: true }]),
      loadCollectionSchema: (reference) =>
        Effect.succeed({
          modelZuid: reference.modelZuid,
          label: 'Stores',
          fields: (['6-region', '6-owner'] as const).map((relatedModelZuid) => ({
            id: `12-${relatedModelZuid}`,
            name: relatedModelZuid,
            label: relatedModelZuid,
            kind: 'relationship',
            relatedModelZuid,
          })),
        }),
      loadCollectionSnapshot: (reference, scope) => {
        loads.push(reference.modelZuid);
        if (down.has(reference.modelZuid)) {
          return Effect.fail({ kind: 'network', message: 'Unreachable' });
        }
        return Effect.succeed({
          id: `snapshot-${reference.modelZuid}`,
          instanceZuid: reference.instanceZuid,
          modelZuid: reference.modelZuid,
          ...scope,
          items: [],
          itemsById: new Map(),
          partial: false,
        });
      },
    });
    const client = new QueryClient();
    const collection = {
      label: 'Stores',
      name: 'stores',
      type: 'dataset',
      group: 'content',
      reference: collectionNode('node-stores', '6-stores').reference,
    } as const;
    const source = { fileName: 'stores.csv', parsed: parseCsv('title\nBerlin\n') };
    const { result } = renderHook(
      () =>
        useImportCheck({
          api,
          credentials: { revision: 'revision', sessionToken: 'session-token' },
          collections: [],
          collection,
          source,
          mapping: undefined,
        }),
      { wrapper: queryClientWrapper(client) },
    );
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(loads).toEqual(['6-stores', '6-region', '6-owner']);

    down.clear();
    loads.length = 0;
    await act(() => result.current.retry());
    expect(loads).toEqual(['6-region']);

    loads.length = 0;
    await act(() => refreshImportCheck(client));
    expect(loads.toSorted()).toEqual(['6-owner', '6-region', '6-stores']);
  });
});
