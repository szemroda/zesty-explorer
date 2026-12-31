import { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import {
  collectionItemLimit,
  generateRelationshipGraph,
  type CollectionNode,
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
import { useShownView } from './useShownView';
import type { ViewPublications } from './useViewPublications';

const generated = generateRelationshipGraph(2);
const root = collectionNode('node-root', '6-root');

function collectionSnapshot(modelZuid: ModelZuid): CollectionSnapshot {
  const source = modelZuid === '6-child' ? generated.children : generated.parents;
  return { ...source, id: `snapshot-${modelZuid}`, modelZuid };
}
const loadSnapshot: CollectionApi['loadCollectionSnapshot'] = (reference) =>
  Effect.succeed(collectionSnapshot(reference.modelZuid));

interface ViewProps {
  readonly contentState: ContentState;
  readonly root?: CollectionNode;
}

// Renders the hook for a view of `root` in en-US, latest unless `contentState` says otherwise;
// `rerender` changes the content state, and the root when it is given one.
function renderLoadedView(
  api: CollectionApi,
  {
    contentState: initialState = 'latest',
    ...options
  }: Partial<Parameters<typeof useLoadedView>[0]> = {},
  client = new QueryClient(),
) {
  const initialProps: ViewProps = { contentState: initialState };
  return renderHook(
    ({ contentState, ...changes }: ViewProps) =>
      useLoadedView({
        api,
        root,
        contentState,
        language: 'en-US',
        sessionToken: 'session-token',
        enabled: true,
        requiresCompleteView: () => false,
        ...options,
        ...changes,
      }),
    {
      initialProps,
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

  it('keeps a related collection that is still loading when another one is added', async () => {
    const loads: ModelZuid[] = [];
    const api = collectionApi({
      loadCollectionSnapshot: (reference, scope) => {
        loads.push(reference.modelZuid);
        return loadSnapshot(reference, scope, '').pipe(Effect.delay('20 millis'));
      },
    });
    const first = collectionNode('node-first', '6-first');
    const second = collectionNode('node-second', '6-second');
    const { result, rerender } = renderLoadedView(api, {
      root: collectionNode('node-root', '6-root', [first]),
    });
    await waitFor(() => expect(loads).toEqual(['6-root', '6-first']));

    rerender({
      contentState: 'latest',
      root: collectionNode('node-root', '6-root', [first, second]),
    });
    await waitFor(() => expect(result.current.loadedView?.snapshots.snapshots.size).toBe(3));
    const statuses = [...result.current.loadedView!.snapshots.snapshots.values()].map(
      ({ status }) => status,
    );
    expect(statuses).toEqual(['complete', 'complete', 'complete']);
    expect(loads).toEqual(['6-root', '6-first', '6-second']);

    // Refresh works on a collection whose load began in the earlier tree.
    await act(async () => expect(await result.current.refresh()).toBe(true));
  });

  it('does not download a loaded related collection again when the tree changes later', async () => {
    const loads: ModelZuid[] = [];
    const api = collectionApi({
      loadCollectionSnapshot: (reference, scope) => {
        loads.push(reference.modelZuid);
        return loadSnapshot(reference, scope, '');
      },
    });
    const first = collectionNode('node-first', '6-first');
    // Unobserved queries expire at once here, as they do after five minutes in the app.
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
    const { result, rerender } = renderLoadedView(
      api,
      { root: collectionNode('node-root', '6-root', [first]) },
      client,
    );
    const loadedCollections = () => result.current.loadedView?.snapshots.snapshots.size;
    await waitFor(() => expect(loadedCollections()).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 5));

    // Its new place before the first one changes the first one's share of the view's limit.
    const second = collectionNode('node-second', '6-second');
    rerender({
      contentState: 'latest',
      root: collectionNode('node-root', '6-root', [second, first]),
    });
    await waitFor(() => expect(loadedCollections()).toBe(3));
    expect(loads).toEqual(['6-root', '6-first', '6-second']);
  });

  it('stops loading a related collection that leaves the view', async () => {
    let interrupted = false;
    const loadCollectionSnapshot = vi.fn<CollectionApi['loadCollectionSnapshot']>(
      (reference, scope) =>
        reference.modelZuid === '6-child'
          ? Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => (interrupted = true))))
          : loadSnapshot(reference, scope, ''),
    );
    const { rerender } = renderLoadedView(collectionApi({ loadCollectionSnapshot }), {
      root: collectionNode('node-root', '6-root', [collectionNode('node-child', '6-child')]),
    });
    await waitFor(() => expect(loadCollectionSnapshot).toHaveBeenCalledTimes(2));

    rerender({ contentState: 'latest', root });
    await waitFor(() => expect(interrupted).toBe(true));
  });

  it('downloads each collection in the view once per refresh, and others when they return', async () => {
    const loads: string[] = [];
    let rootItems = generated.parents.items;
    const api = collectionApi({
      loadCollectionSnapshot: (reference, { state }) => {
        loads.push(`${reference.modelZuid} ${state}`);
        const snapshot = collectionSnapshot(reference.modelZuid);
        return Effect.succeed({
          ...snapshot,
          state,
          items: reference.modelZuid === '6-root' ? rootItems : snapshot.items,
        });
      },
    });
    const { result, rerender } = renderLoadedView(api, {
      root: collectionNode('node-root', '6-root', [collectionNode('node-child', '6-child')]),
    });
    const loadedCollections = () => result.current.loadedView?.snapshots.snapshots.size;
    await waitFor(() => expect(loadedCollections()).toBe(2));
    rerender({ contentState: 'published' });
    await waitFor(() => expect(result.current.rootSnapshot?.state).toBe('published'));
    await waitFor(() => expect(loadedCollections()).toBe(2));

    // A changed item count leaves the related collections a different share of the view's limit.
    loads.length = 0;
    rootItems = rootItems.slice(1);
    await act(() => result.current.refresh());
    await waitFor(() => expect(loadedCollections()).toBe(2));
    expect(loads.toSorted()).toEqual(['6-child published', '6-root published']);

    loads.length = 0;
    rerender({ contentState: 'latest' });
    await waitFor(() => expect(loads.toSorted()).toEqual(['6-child latest', '6-root latest']));
  });

  it('keeps the items loaded before when a refresh fails', async () => {
    let online = true;
    const { result } = renderLoadedView(
      collectionApi({
        loadCollectionSnapshot: (reference, scope) =>
          online
            ? loadSnapshot(reference, scope, '')
            : Effect.fail({ kind: 'network', message: 'Unreachable' }),
      }),
      { root: collectionNode('node-root', '6-root', [collectionNode('node-child', '6-child')]) },
    );
    const statuses = () =>
      [...(result.current.loadedView?.snapshots.snapshots.values() ?? [])].map((s) => s.status);
    await waitFor(() => expect(statuses()).toEqual(['complete', 'complete']));

    online = false;
    let refreshed: boolean | undefined;
    await act(async () => {
      refreshed = await result.current.refresh();
    });
    expect(refreshed).toBe(false);
    expect(result.current.status).toEqual({ kind: 'ready' });
    expect(statuses()).toEqual(['complete', 'complete']);
  });

  it('downloads a related collection again when it returns after a refresh failed', async () => {
    let online = true;
    let childLoads = 0;
    const whole = collectionNode('node-root', '6-root', [collectionNode('node-child', '6-child')]);
    const { result, rerender } = renderLoadedView(
      collectionApi({
        loadCollectionSnapshot: (reference, scope) => {
          if (!online) return Effect.fail({ kind: 'network', message: 'Unreachable' });
          if (reference.modelZuid === '6-child') childLoads += 1;
          return loadSnapshot(reference, scope, '');
        },
      }),
      { root: whole },
    );
    const size = () => result.current.loadedView?.snapshots.snapshots.size;
    await waitFor(() => expect(size()).toBe(2));
    online = false;
    await act(async () => expect(await result.current.refresh()).toBe(false));

    online = true;
    rerender({ contentState: 'latest', root });
    await waitFor(() => expect(size()).toBe(1));
    await act(async () => expect(await result.current.refresh()).toBe(true));
    rerender({ contentState: 'latest', root: whole });
    await waitFor(() => expect(size()).toBe(2));
    expect(childLoads).toBe(2);
  });

  it('keeps the view when only its languages fail to refresh', async () => {
    let online = true;
    const { result } = renderLoadedView(
      collectionApi({
        loadCollectionSnapshot: loadSnapshot,
        loadLanguages: () =>
          online ? Effect.succeed([]) : Effect.fail({ kind: 'network', message: 'Unreachable' }),
      }),
      { language: undefined },
    );
    await waitFor(() => expect(result.current.status).toEqual({ kind: 'ready' }));

    online = false;
    await act(async () => expect(await result.current.refresh()).toBe(false));
    expect(result.current.status).toEqual({ kind: 'ready' });
  });

  it('shows the open view until its other content state loads, related collections too', async () => {
    let finishLoad = () => {};
    const published = new Promise<void>((resolve) => {
      finishLoad = resolve;
    });
    const api = collectionApi({
      loadCollectionSnapshot: (reference, scope) =>
        Effect.promise(async () => {
          if (scope.state === 'published' && reference.modelZuid === '6-child') await published;
          return { ...collectionSnapshot(reference.modelZuid), state: scope.state };
        }),
    });
    const publications: ViewPublications = { kind: 'not-needed' };
    const related = [collectionNode('node-child', '6-child')];
    const parent = collectionNode('node-root', '6-root', related);
    const { result, rerender } = renderHook(
      ({
        contentState,
        shownRoot,
        revision = 'first',
      }: {
        contentState: ContentState;
        shownRoot: CollectionNode;
        revision?: string;
      }) =>
        useShownView(
          shownRoot,
          useLoadedView({
            api,
            root: shownRoot,
            contentState,
            language: 'en-US',
            sessionToken: 'session-token',
            enabled: true,
            requiresCompleteView: () => false,
          }),
          publications,
          revision,
        ),
      {
        initialProps: { contentState: 'latest', shownRoot: parent },
        wrapper: queryClientWrapper(new QueryClient()),
      },
    );
    const shownStates = () =>
      [...(result.current?.loadedView.snapshots.snapshots.values() ?? [])].map(
        (state) => state.status === 'complete' && state.snapshot.state,
      );
    await waitFor(() => expect(shownStates()).toEqual(['latest', 'latest']));

    rerender({ contentState: 'published', shownRoot: parent });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(result.current?.leaving).toBe(true);
    expect(shownStates()).toEqual(['latest', 'latest']);
    // Not what another session token read.
    rerender({ contentState: 'published', shownRoot: parent, revision: 'second' });
    expect(shownStates()).not.toContain('latest');
    rerender({ contentState: 'published', shownRoot: collectionNode('node-other', '6-other') });
    expect(result.current).toBeUndefined();
    rerender({ contentState: 'published', shownRoot: parent });
    finishLoad();
    await waitFor(() => expect(shownStates()).toEqual(['published', 'published']));
    expect(result.current?.leaving).toBe(false);
  });

  it('retries only the collections that failed', async () => {
    const loads: ModelZuid[] = [];
    const failure: ExplorerError = { kind: 'network', message: 'Unreachable' };
    const api = collectionApi({
      loadCollectionSnapshot: (reference, scope) => {
        loads.push(reference.modelZuid);
        return loads.length === 2 ? Effect.fail(failure) : loadSnapshot(reference, scope, '');
      },
    });
    const { result } = renderLoadedView(api, {
      root: collectionNode('node-root', '6-root', [collectionNode('node-child', '6-child')]),
    });
    const statuses = () =>
      [...(result.current.loadedView?.snapshots.snapshots.values() ?? [])].map((s) => s.status);
    await waitFor(() => expect(statuses()).toEqual(['complete', 'failed']));

    await act(() => result.current.retryFailed());
    await waitFor(() => expect(statuses()).toEqual(['complete', 'complete']));
    expect(loads).toEqual(['6-root', '6-child', '6-child']);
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
