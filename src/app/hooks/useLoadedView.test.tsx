import { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import {
  collectionItemLimit,
  generateRelationshipGraph,
  type CollectionSnapshot,
  type ContentState,
  type ExplorerError,
  type ModelZuid,
} from '../../domain';
import { collectionApi } from '../../test/app-helpers';
import { collectionNode, queryClientWrapper } from '../../test/fixtures';
import type { CollectionApi } from '../../zesty-api';
import type { LoadedCollection } from '../load-view';
import { useLoadedView } from './useLoadedView';

const generated = generateRelationshipGraph(2);
const root = collectionNode('node-root', '6-root');

function collectionSnapshot(modelZuid: ModelZuid): CollectionSnapshot {
  const source = modelZuid === '6-child' ? generated.children : generated.parents;
  return { ...source, id: `snapshot-${modelZuid}`, modelZuid };
}
const loadSnapshot: CollectionApi['loadCollectionSnapshot'] = (reference) =>
  Effect.succeed(collectionSnapshot(reference.modelZuid));

// Renders the hook for a view of `root` in en-US, latest unless `contentState` says otherwise;
// `rerender` changes the content state.
function renderLoadedView(
  api: CollectionApi,
  {
    contentState: initialState = 'latest',
    ...options
  }: Partial<Parameters<typeof useLoadedView>[0]> = {},
  client = new QueryClient(),
) {
  return renderHook(
    ({ contentState }: { readonly contentState: ContentState }) =>
      useLoadedView({
        api,
        root,
        contentState,
        language: 'en-US',
        sessionToken: 'session-token',
        enabled: true,
        requiresCompleteView: false,
        ...options,
      }),
    {
      initialProps: { contentState: initialState },
      wrapper: queryClientWrapper(client),
    },
  );
}

describe('loaded view query', () => {
  it('loads the root and descendants, then refreshes them, including ones that finish after the root', async () => {
    let childLoads = 0;
    const loadLanguages = vi.fn<CollectionApi['loadLanguages']>(() => Effect.succeed([]));
    const api = collectionApi({
      loadLanguages,
      loadCollectionSnapshot: (reference, scope) => {
        if (reference.modelZuid !== '6-child') return loadSnapshot(reference, scope, '');
        childLoads += 1;
        const snapshot: CollectionSnapshot = {
          ...collectionSnapshot('6-child'),
          id: `snapshot-child-${childLoads}`,
        };
        return Effect.sleep(childLoads === 1 ? '0 millis' : '20 millis').pipe(Effect.as(snapshot));
      },
    });
    const { result } = renderLoadedView(api, {
      root: collectionNode('node-root', '6-root', [collectionNode('node-child', '6-child')]),
    });
    const snapshotIds = () =>
      [...(result.current.loadedView?.snapshots.snapshots.values() ?? [])].flatMap((state) =>
        'snapshot' in state ? [state.snapshot.id] : [],
      );

    // The view is ready once its root loads; descendants follow.
    await waitFor(() => expect(snapshotIds()).toEqual(['snapshot-6-root', 'snapshot-child-1']));
    expect(result.current.status).toEqual({ kind: 'ready' });
    expect([...(result.current.loadedView?.schemas.values() ?? [])].map((s) => s.label)).toEqual([
      '6-root',
      '6-child',
    ]);
    expect(result.current.rootSnapshot?.id).toBe('snapshot-6-root');
    expect(result.current.authenticationFailed).toBe(false);

    await act(() => result.current.refresh());
    await waitFor(() => expect(snapshotIds()).toContain('snapshot-child-2'));
    expect(loadLanguages).toHaveBeenCalledTimes(2);
  });

  it('keeps only the current view in memory across refreshes', async () => {
    const client = new QueryClient();
    const { result } = renderLoadedView(
      collectionApi({ loadCollectionSnapshot: loadSnapshot }),
      {},
      client,
    );
    await waitFor(() => expect(result.current.status).toEqual({ kind: 'ready' }));

    for (const refreshNumber of [1, 2]) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      await act(() => result.current.refresh());
      await waitFor(
        () => {
          const views = client.getQueryCache().findAll({ queryKey: ['view'] });
          expect(views.map((view) => view.state.status)).toEqual(['success']);
        },
        { timeout: 500 * refreshNumber },
      );
    }
  });

  it.each([
    { itemsPerState: 2, keepsEarlierView: true },
    { itemsPerState: collectionItemLimit, keepsEarlierView: false },
  ])(
    'with $itemsPerState items per state, keeps the earlier view cached: $keepsEarlierView',
    async ({ itemsPerState, keepsEarlierView }) => {
      const items = Array.from({ length: itemsPerState }, () => generated.parents.items[0]!);
      const client = new QueryClient();
      const { result, rerender } = renderLoadedView(
        collectionApi({
          loadCollectionSnapshot: (_reference, { state }) =>
            Effect.succeed({ ...generated.parents, items, state }),
        }),
        {},
        client,
      );
      await waitFor(() => expect(result.current.rootSnapshot?.state).toBe('latest'));

      rerender({ contentState: 'published' });
      await waitFor(() => expect(result.current.rootSnapshot?.state).toBe('published'));
      await waitFor(() => {
        const states = client
          .getQueriesData<LoadedCollection>({ queryKey: ['collection'] })
          .flatMap(([, data]) => (data ? [data.snapshot.state] : []));
        expect(states.toSorted()).toEqual(
          keepsEarlierView ? ['latest', 'published'] : ['published'],
        );
      });
    },
  );

  it('reports typed root authentication failures through its interface', async () => {
    const failure: ExplorerError = { kind: 'authentication', status: 401, message: 'Expired' };
    const { result } = renderLoadedView(
      collectionApi({ loadCollectionSnapshot: () => Effect.fail(failure) }),
    );

    await waitFor(() => expect(result.current.status).toEqual({ kind: 'failed', failure }));
    expect(result.current.authenticationFailed).toBe(true);
    expect(result.current.loadedView).toBeUndefined();
  });

  // A named language is read at once, before the instance's languages confirm it.
  it.each([
    { language: undefined, reads: ['de-DE'], when: 'the view names none' },
    { language: 'cs', reads: ['cs'], when: 'the view names one the instance has' },
    {
      language: 'fr-FR',
      reads: ['fr-FR', 'de-DE'],
      when: 'the instance no longer has the named one',
    },
  ])('reads $reads when $when', async ({ language, reads }) => {
    const loadCollectionSnapshot = vi.fn(loadSnapshot);
    const { result } = renderLoadedView(
      collectionApi({
        loadLanguages: () =>
          Effect.succeed([
            { code: 'cs', name: 'Czech', isDefault: false },
            { code: 'de-DE', name: 'German', isDefault: true },
          ]),
        loadCollectionSnapshot,
      }),
      { contentState: 'published', language },
    );

    await waitFor(() => expect(result.current.status).toEqual({ kind: 'ready' }));
    expect(result.current.contentScope).toEqual({ state: 'published', language: reads.at(-1) });
    expect(loadCollectionSnapshot.mock.calls.map(([, scope]) => scope)).toEqual(
      reads.map((read) => ({ state: 'published', language: read })),
    );
  });

  it('fails the view with the language list failure while its default language is unknown', async () => {
    const failure: ExplorerError = { kind: 'network', message: 'Unreachable' };
    const loadCollectionSnapshot = vi.fn(loadSnapshot);
    const { result } = renderLoadedView(
      collectionApi({ loadLanguages: () => Effect.fail(failure), loadCollectionSnapshot }),
      { language: undefined },
    );

    await waitFor(() => expect(result.current.status).toEqual({ kind: 'failed', failure }));
    expect(loadCollectionSnapshot).not.toHaveBeenCalled();
  });
});
