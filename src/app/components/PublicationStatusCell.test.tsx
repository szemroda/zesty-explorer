import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import type { ContentItem, ContentState, ItemZuid, ModelPublishing } from '../../domain';
import { itemReference } from '../../test/app-helpers';
import { memoryCooldownStorage, memoryRequestSlots } from '../../test/request-budget';
import { createRequestBudget } from '../../zesty-api/request-budget';
import { refreshActiveModelPublications } from '../hooks/model-publications-query';
import {
  refreshActiveSavedVersions,
  type PublicationStatusSource,
} from '../hooks/publication-status-query';
import {
  PublicationStatusCell,
  PublicationStatusNotice,
  PublicationStatusProvider,
} from './PublicationStatusCell';
import { createRootNode } from '../view-state';

type StatusApi = PublicationStatusSource['api'];

// A table row as a view lists it, at `version`.
const row = (id: ItemZuid, version = 8): ContentItem => ({
  id,
  fields: {},
  metadata: { version },
  raw: {},
});
const item = row('7-example');

// A live record of `version` that started in the past, and a record that is still to come.
const live = (version: number, itemZuid: ItemZuid = item.id): ModelPublishing => ({
  itemZuid,
  version,
  publishAt: '2026-01-01T00:00:00Z',
});
const upcoming = (version: number, itemZuid: ItemZuid = item.id): ModelPublishing => ({
  itemZuid,
  version,
  publishAt: '2099-10-01T12:00:00Z',
});

function statusApi(overrides: Partial<StatusApi>): StatusApi {
  return {
    loadItemVersions: () => Effect.succeed([]),
    loadModelPublishings: () => Effect.succeed([]),
    ...overrides,
  };
}

// Renders the table's notice and a status cell per row, each in an element with the row's ZUID as test id.
// `rerender` keeps the query client, as switching the view or opening rows does.
function renderRows(
  api: StatusApi,
  contentState: ContentState = 'published',
  rows: readonly ContentItem[] = [item],
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (state: ContentState, shown: readonly ContentItem[]) => (
    <QueryClientProvider client={client}>
      <PublicationStatusProvider
        api={api}
        sessionToken="token"
        credentialRevision="revision"
        contentState={state}
      >
        <PublicationStatusNotice
          nodes={[createRootNode(itemReference(item.id), 'Stories')]}
          finalFocus={{ current: null }}
        />
        {shown.map((shownRow, index) => (
          <div key={index} data-testid={shownRow.id}>
            <PublicationStatusCell item={shownRow} reference={itemReference(shownRow.id)} />
          </div>
        ))}
      </PublicationStatusProvider>
    </QueryClientProvider>
  );
  const view = render(tree(contentState, rows));
  return {
    client,
    rerender: (state: ContentState, shown: readonly ContentItem[] = rows) =>
      view.rerender(tree(state, shown)),
  };
}

const badgeLabels = (container: HTMLElement = document.body) =>
  within(container)
    .getAllByRole('img')
    .map((badge) => badge.getAttribute('aria-label'));

// Saved-versions requests that wait for the one HTTP slot and record the rows they were sent for.
function queuedSavedVersions() {
  const takeSlot = memoryRequestSlots(1);
  const budget = createRequestBudget({ takeSlot, storage: memoryCooldownStorage(), intervalMs: 0 });
  const sent: string[] = [];
  const api = statusApi({
    loadItemVersions: (reference) =>
      budget.run('instances', () =>
        Effect.sync(() => {
          sent.push(reference.itemZuid);
          return [{ number: 8, item }];
        }),
      ),
  });
  return { api, budget, sent, occupySlot: () => takeSlot(new AbortController().signal) };
}

describe('publication status cell', () => {
  it('shows version-only badges for saved, published, and scheduled versions', async () => {
    renderRows(
      statusApi({
        loadItemVersions: () =>
          Effect.succeed([5, 7, 8].map((number) => ({ number, item: row(item.id, number) }))),
        loadModelPublishings: () =>
          Effect.succeed([
            { ...live(4), unpublishAt: '2026-02-01T00:00:00Z' },
            live(5),
            upcoming(7),
          ]),
      }),
    );

    expect(await screen.findByRole('img', { name: 'Latest saved version v8' })).toHaveTextContent(
      /^v8$/,
    );
    expect(screen.getByRole('img', { name: 'Currently published version v5' })).toHaveTextContent(
      /^v5$/,
    );
    expect(screen.getByRole('img', { name: /Version v7 scheduled to publish/ })).toHaveTextContent(
      /^v7$/,
    );
    expect(screen.getAllByRole('img')).toHaveLength(3);
  });

  it('reads every latest saved row of a model from one request and merges matching badges', async () => {
    const loadModelPublishings = vi.fn<StatusApi['loadModelPublishings']>(() =>
      Effect.succeed([
        live(5, '7-row-1'),
        live(3, '7-row-2'),
        live(5, '7-row-4'),
        upcoming(8, '7-row-4'),
        live(9, '7-other-model-row'),
      ]),
    );
    renderRows(
      statusApi({
        loadItemVersions: () => Effect.die('A latest view has no per-item requests.'),
        loadModelPublishings,
      }),
      'latest',
      [row('7-row-1'), row('7-row-2', 3), row('7-row-3', 1), row('7-row-4')],
    );

    const badges = async (id: string) => {
      await within(screen.getByTestId(id)).findAllByRole('img');
      return badgeLabels(screen.getByTestId(id));
    };
    expect(await badges('7-row-1')).toEqual([
      'Latest saved version v8',
      'Currently published version v5',
    ]);
    expect(await badges('7-row-2')).toEqual([
      'Version v3 is the latest saved and currently published version',
    ]);
    expect(await badges('7-row-3')).toEqual(['Latest saved version v1']);
    expect(await badges('7-row-4')).toEqual([
      expect.stringMatching(/^Latest saved version v8 scheduled to publish/),
      'Currently published version v5',
    ]);
    expect(loadModelPublishings.mock.calls.map(([model]) => model.modelZuid)).toEqual(['6-model']);
  });

  it('says once that a publishing request failed, and Retry fills every row', async () => {
    const loadModelPublishings = vi
      .fn<StatusApi['loadModelPublishings']>()
      .mockReturnValueOnce(Effect.fail({ kind: 'network', message: 'Network unavailable.' }))
      .mockReturnValue(Effect.succeed([]));
    renderRows(statusApi({ loadModelPublishings }), 'latest', [row('7-row-1'), row('7-row-2')]);

    expect(
      await screen.findByText('Publication status couldn’t load for Stories.'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Unavailable')).toHaveLength(2);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findAllByRole('img', { name: 'Latest saved version v8' })).toHaveLength(2);
    expect(screen.queryByText(/couldn’t load/)).not.toBeInTheDocument();
  });

  it('shows a publish made in Zesty after Refresh', async () => {
    let records = [live(5)];
    const { client } = renderRows(
      statusApi({ loadModelPublishings: () => Effect.sync(() => records) }),
      'latest',
    );

    expect(
      await screen.findByRole('img', { name: 'Currently published version v5' }),
    ).toBeInTheDocument();
    records = [{ ...live(5), unpublishAt: '2026-02-01T00:00:00Z' }, live(8)];
    expect(await refreshActiveModelPublications(client)).toBe(true);
    expect(
      await screen.findByRole('img', {
        name: 'Version v8 is the latest saved and currently published version',
      }),
    ).toBeInTheDocument();
  });

  it('keeps the statuses loaded before when a refresh fails', async () => {
    let online = true;
    const { client } = renderRows(
      statusApi({
        loadModelPublishings: () =>
          online
            ? Effect.succeed([live(5)])
            : Effect.fail({ kind: 'network', message: 'Network unavailable.' }),
      }),
      'latest',
    );
    const badge = { name: 'Currently published version v5' };
    await screen.findByRole('img', badge);

    online = false;
    await act(async () => expect(await refreshActiveModelPublications(client)).toBe(false));
    expect(screen.getByRole('img', badge)).toBeInTheDocument();
    expect(screen.queryByText(/couldn’t load/)).not.toBeInTheDocument();
  });

  it('reloads the visible saved versions when Refresh is used', async () => {
    let version = 8;
    const { client } = renderRows(
      statusApi({ loadItemVersions: () => Effect.sync(() => [{ number: version, item }]) }),
    );

    expect(await screen.findByRole('img', { name: 'Latest saved version v8' })).toBeInTheDocument();
    version = 9;
    expect(await refreshActiveSavedVersions(client)).toBe(true);
    expect(await screen.findByRole('img', { name: 'Latest saved version v9' })).toBeInTheDocument();
  });

  it('loads the rows opened last first, and the rows of one render in order', async () => {
    const { api, sent, occupySlot } = queuedSavedVersions();
    const release = await occupySlot();
    const rootRows = [row('7-root-1'), row('7-root-2'), row('7-root-3')];
    // A root page renders while every slot is busy. A later render opens nested rows, one of
    // which is already queued for the root page.
    const { rerender } = renderRows(api, 'published', rootRows);
    await act(() => Promise.resolve());
    rerender('published', [...rootRows, row('7-nested-1'), row('7-root-3'), row('7-nested-2')]);
    await act(() => Promise.resolve());
    release();

    await vi.waitFor(() => expect(sent).toHaveLength(5));
    expect(sent).toEqual(['7-root-3', '7-nested-1', '7-nested-2', '7-root-1', '7-root-2']);
  });

  it('sends no queued saved-versions request after the view switches to latest', async () => {
    const { api, budget, sent, occupySlot } = queuedSavedVersions();
    const release = await occupySlot();
    // Every slot is busy, so both rows' saved versions are still queued when the view switches.
    const { rerender } = renderRows(api, 'published', [row('7-row-1'), row('7-row-2')]);
    await act(() => Promise.resolve());
    rerender('latest');
    release();

    expect(await screen.findAllByRole('img', { name: 'Latest saved version v8' })).toHaveLength(2);
    await act(() => Effect.runPromise(budget.run('instances', () => Effect.void)));
    expect(sent).toEqual([]);
  });

  it('sends each saved-versions request once per Refresh when Refresh is used again before it starts', async () => {
    const { api, sent, occupySlot } = queuedSavedVersions();
    const { client } = renderRows(api, 'published', [row('7-row-1'), row('7-row-2')]);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    // Every slot is busy, so both refreshes are still queued when the second one is used.
    const release = await occupySlot();
    const first = refreshActiveSavedVersions(client);
    await act(() => Promise.resolve());
    const second = refreshActiveSavedVersions(client);
    await act(() => Promise.resolve());
    release();

    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(sent).toEqual(['7-row-1', '7-row-2', '7-row-1', '7-row-2']);
  });

  it('shows the latest saved version from a latest view after switching to published', async () => {
    const { rerender } = renderRows(
      statusApi({
        loadItemVersions: () => Effect.die('The latest view already showed the latest version.'),
        loadModelPublishings: () => Effect.succeed([live(5)]),
      }),
      'latest',
    );
    expect(await screen.findByRole('img', { name: 'Latest saved version v8' })).toBeVisible();

    // The published view lists the item at its published version.
    rerender('published', [row(item.id, 5)]);
    expect(badgeLabels()).toEqual(['Currently published version v5', 'Latest saved version v8']);
  });

  it('keeps a newer saved version read in a published view when a latest view shows an older one', async () => {
    const published = [row(item.id, 5)];
    const { rerender } = renderRows(
      statusApi({
        loadItemVersions: () => Effect.succeed([{ number: 9, item }]),
        loadModelPublishings: () => Effect.succeed([live(5)]),
      }),
      'published',
      published,
    );
    expect(await screen.findByRole('img', { name: 'Latest saved version v9' })).toBeVisible();

    // The latest view still lists v8 from before the save of v9.
    rerender('latest', [item]);
    expect(await screen.findByRole('img', { name: 'Latest saved version v8' })).toBeVisible();
    rerender('published', published);
    expect(await screen.findByRole('img', { name: 'Latest saved version v9' })).toBeVisible();
  });

  it('keeps the latest view version over a published request that returns after the switch', async () => {
    let finish: (versions: readonly { number: number; item: ContentItem }[]) => void = () => {};
    const loadItemVersions = vi.fn<StatusApi['loadItemVersions']>(() =>
      Effect.promise(() => new Promise((resolve) => (finish = resolve))),
    );
    const published = [row(item.id, 5)];
    const { rerender } = renderRows(
      statusApi({ loadItemVersions, loadModelPublishings: () => Effect.succeed([live(5)]) }),
      'published',
      published,
    );
    await vi.waitFor(() => expect(loadItemVersions).toHaveBeenCalledOnce());

    // v9 is saved meanwhile; the latest view lists it, then the earlier request returns v8.
    rerender('latest', [row(item.id, 9)]);
    expect(await screen.findByRole('img', { name: 'Latest saved version v9' })).toBeVisible();
    await act(() => {
      finish([{ number: 8, item }]);
      return Promise.resolve();
    });
    rerender('published', published);

    expect(await screen.findByRole('img', { name: 'Latest saved version v9' })).toBeVisible();
    expect(loadItemVersions).toHaveBeenCalledOnce();
  });

  it('reads a schedule against the time its publications loaded', async () => {
    const startsSoon = new Date(Date.now() + 50).toISOString();
    const { rerender } = renderRows(
      statusApi({
        loadModelPublishings: () =>
          Effect.succeed([live(5), { itemZuid: item.id, version: 8, publishAt: startsSoon }]),
      }),
      'latest',
    );
    const scheduled = { name: /^Latest saved version v8 scheduled/ };
    expect(await screen.findByRole('img', scheduled)).toBeVisible();

    // After the start time, a row shown again from the same publications still agrees with them.
    rerender('latest', []);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    rerender('latest', [item]);
    expect(screen.getByRole('img', scheduled)).toBeVisible();
  });
});
