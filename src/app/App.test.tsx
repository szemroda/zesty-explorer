import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Deferred, Effect, Result } from 'effect';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { instanceReferenceFor } from '../collection-reference';
import {
  decodeCollectionPage,
  fixtureCollectionPage,
  fixtureItem,
  safeRequestUrl,
  type CollectionCatalog,
  type CollectionCatalogEntry,
  type CollectionNode,
  type CollectionSchema,
  type CollectionSnapshot,
  type Deployment,
  type ExplorerError,
  type ModelZuid,
  type PersistedView,
  type ViewFilter,
} from '../domain';
import { choose } from '../test/app-helpers';
import { collectionNode } from '../test/fixtures';
import { immediateRequestBudget } from '../test/request-budget';
import { ViewCodec, type SessionTokenStore } from '../view-codec';
import { createZestyApi, type ZestyApi } from '../zesty-api';
import { App } from './App';

const decoded = decodeCollectionPage(fixtureCollectionPage);
if (Result.isFailure(decoded)) throw new Error('App test fixture must decode');

const instanceUrl = 'https://8-abc123.manager.zesty.io/';
const storiesUrl = 'https://8-abc123.manager.zesty.io/content/6-model123';
const itemUrl = `${storiesUrl}/7-000000-aaaaaa/edit`;
const expired: ExplorerError = { kind: 'authentication', status: 401, message: 'Expired' };
const production = instanceReferenceFor('8-abc123', 'production');

const schema: CollectionSchema = {
  modelZuid: '6-model123',
  label: 'Stories',
  fields: [
    { id: '12-title123', name: 'title', label: 'Title', kind: 'text' },
    { id: '12-score123', name: 'score', label: 'Score', kind: 'number' },
  ],
};

const snapshot: CollectionSnapshot = {
  id: 'snapshot-app-test',
  instanceZuid: '8-abc123',
  modelZuid: '6-model123',
  state: 'latest',
  language: 'en-US',
  items: decoded.success.items,
  itemsById: new Map(decoded.success.items.map((item) => [item.id, item])),
  partial: false,
};

function catalogEntry(
  modelZuid: ModelZuid,
  label: string,
  entry: Partial<CollectionCatalogEntry> = {},
): CollectionCatalogEntry {
  return {
    label,
    name: label.toLowerCase(),
    type: 'pageset',
    group: 'content',
    reference: { ...production, modelZuid, area: 'content' },
    ...entry,
  };
}

const catalog: CollectionCatalog = {
  incomplete: false,
  collections: [catalogEntry('6-model123', 'Stories')],
};

// A collection whose `story` field links to Stories.
function linksToStories(modelZuid: ModelZuid): CollectionSchema {
  return {
    modelZuid,
    label: modelZuid,
    fields: [
      {
        id: '12-story123',
        name: 'story',
        label: 'Story',
        kind: 'relationship',
        relatedModelZuid: schema.modelZuid,
      },
    ],
  };
}

const stories: CollectionNode = {
  ...collectionNode('node-root', '6-model123', [], '8-abc123'),
  name: 'Stories',
};
const storiesWithChild: CollectionNode = {
  ...stories,
  children: [
    {
      ...collectionNode('node-child', '6-child123', [], '8-abc123'),
      name: 'Related stories',
      relationship: { kind: 'custom', parentField: ['title'], childField: ['title'] },
    },
  ],
};

const source = '{{each stories as story}}{{story.title}}{{end-each}}';
// One endpoint file per instance, named after the instance.
const codeFiles: Partial<ZestyApi> = {
  loadCodeFiles: (instance, state) =>
    Effect.succeed({
      state,
      incomplete: false,
      files: [
        {
          id: '11-endpoint01',
          fileName: `/${instance.instanceZuid}.json`,
          type: 'ajax-json',
          code: source,
          version: 3,
        },
      ],
    }),
};

function memoryTokenStore(
  initial: Iterable<readonly [Deployment, string]> = [],
): SessionTokenStore {
  const tokens = new Map(initial);
  return {
    read: (deployment) => tokens.get(deployment) ?? null,
    set: (deployment, token) => tokens.set(deployment, token),
    clear: (deployment) => tokens.delete(deployment),
  };
}

function api(overrides: Partial<ZestyApi> = {}): ZestyApi {
  return {
    loadInstances: (deployment) => Effect.succeed({ deployment, instances: [] }),
    loadCollectionCatalog: () => Effect.succeed(catalog),
    loadCollectionSchema: () => Effect.succeed(schema),
    loadCollectionSnapshot: () => Effect.succeed(snapshot),
    loadLanguages: () => Effect.succeed([{ code: 'en-US', name: 'English (US)', isDefault: true }]),
    loadItemVersions: () => Effect.succeed([]),
    loadItemPublishings: () => Effect.succeed([]),
    loadInstanceUsers: () => Effect.succeed([]),
    loadModelPublishings: () => Effect.succeed([]),
    loadCodeFiles: (_instance, state) => Effect.succeed({ state, files: [], incomplete: false }),
    loadCodeFileVersions: () => Effect.succeed({ versions: [], total: 0 }),
    loadWebEngineBaseUrls: () => Effect.succeed([]),
    loadPreviewLock: () => Effect.succeed({ kind: 'off' }),
    ...overrides,
  };
}

function renderApp(overrides: Partial<ZestyApi> = {}, store = memoryTokenStore()) {
  render(<App api={api(overrides)} tokenStore={store} />);
  return store;
}

// Puts a shared view of Stories and its related stories in the URL.
function openSharedView(view: Partial<PersistedView> = {}) {
  const root = view.root ?? storiesWithChild;
  window.history.replaceState(
    null,
    '',
    ViewCodec.encode({
      version: 3,
      instance: {
        instanceZuid: root.reference.instanceZuid,
        deployment: root.reference.deployment,
      },
      tab: 'explorer',
      view: { version: 2, root, contentState: 'latest', viewFilters: [], ...view },
    }).fragment,
  );
}

// Opens a shared view as a recipient who saved a Production token earlier.
function renderSharedView(overrides: Partial<ZestyApi> = {}, view: Partial<PersistedView> = {}) {
  openSharedView(view);
  return renderApp(overrides, memoryTokenStore([['production', 'stored-session-token']]));
}

// The view the URL links to; throws while the URL holds no decodable state.
function linkedView() {
  const state = ViewCodec.decode(window.location.hash);
  if (!state.ok) throw new Error('The URL holds no state');
  return state.state.view;
}

function tokenField() {
  return screen.getByLabelText('Zesty session token');
}

// Submits a token and waits until Zesty answered, or until the form stopped waiting for it.
async function startSession(token = 'fixture-session-token') {
  fireEvent.change(tokenField(), { target: { value: token } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(
    () => expect(screen.queryByRole('button', { name: 'Checking…' })).not.toBeInTheDocument(),
    { timeout: 3_000 },
  );
}

async function expectTokenRequest() {
  expect(
    await screen.findByRole('heading', { name: 'Replace your session token' }),
  ).toBeInTheDocument();
}

// The instance list and the root picker both take a pasted Zesty URL in their search.
function urlSearch() {
  return screen.getByRole('combobox', { name: /paste a Zesty URL$/ });
}

function pasteUrl(value: string) {
  fireEvent.paste(urlSearch(), { clipboardData: { getData: () => value } });
}

async function loadCollections(collectionUrl: string, token = 'fixture-session-token') {
  if (screen.queryByLabelText('Zesty session token')) await startSession(token);
  pasteUrl(collectionUrl);
}

async function submitStartForm(
  collectionUrl: string,
  { token = 'fixture-session-token', addRelated = false } = {},
) {
  await loadCollections(collectionUrl, token);
  await waitFor(() =>
    expect(
      screen.queryByRole('status', { name: 'Loading collection catalog' }),
    ).not.toBeInTheDocument(),
  );
  if (addRelated) {
    fireEvent.click(await screen.findByRole('checkbox', { name: /Add related collections/ }));
  }
  fireEvent.click(await screen.findByRole('button', { name: /^Open (?!a collection$)/ }));
}

// Renders the app and opens Stories through the instance list.
async function openStories(overrides: Partial<ZestyApi> = {}, store = memoryTokenStore()) {
  renderApp(overrides, store);
  await submitStartForm(storiesUrl);
  await screen.findByRole('heading', { name: 'Stories' });
  return store;
}

// The dialog for any collection or a custom relationship opens from the node's + menu.
async function openAddRelationshipDialog() {
  fireEvent.click(screen.getByRole('button', { name: 'Add related collections to Stories' }));
  fireEvent.click(
    await screen.findByRole('button', { name: 'Other collection or custom relationship…' }),
  );
}

function pasteRelatedUrl(url: string) {
  fireEvent.change(screen.getByLabelText('Related collection URL'), { target: { value: url } });
}

function treeNames() {
  return within(screen.getByRole('complementary', { name: 'Collection tree' }))
    .getAllByRole('button', { name: /^Actions for / })
    .map((button) => button.getAttribute('aria-label')?.replace('Actions for ', ''));
}

// Several toasts can be open at once, so the action is looked up inside its own toast.
async function findToastAction(title: string, action: string) {
  const notice = (await screen.findByText(title)).closest('[data-sonner-toast]');
  if (!(notice instanceof HTMLElement)) throw new Error(`No toast titled ${title}`);
  return within(notice).getByRole('button', { name: action });
}

// Searches the root table the way a user does: Filter, "Any field" (the picker's first field), text.
async function searchFor(text: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Add view filter' }));
  fireEvent.keyDown(await screen.findByRole('combobox', { name: 'View filter field' }), {
    key: 'Enter',
  });
  const value = await screen.findByRole('textbox', { name: 'View filter value' });
  fireEvent.change(value, { target: { value: text } });
  fireEvent.keyDown(value, { key: 'Enter' });
}

async function openCodeFile() {
  await loadCollections(instanceUrl);
  fireEvent.click(await screen.findByRole('tab', { name: 'Code' }));
  fireEvent.click(await screen.findByRole('button', { name: /\/8-abc123\.json/ }));
}

async function openCodeHistory() {
  await openCodeFile();
  fireEvent.click(await screen.findByRole('button', { name: 'History' }));
  return screen.findByRole('dialog', { name: '/8-abc123.json' });
}

function pending<A>() {
  return Effect.runSync(Deferred.make<A, ExplorerError>());
}

function settle<A>(deferred: Deferred.Deferred<A, ExplorerError>, value: NoInfer<A>) {
  return act(() => Effect.runPromise(Deferred.succeed(deferred, value)));
}

function hangUntilInterrupted(onInterrupt: () => void) {
  return Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(onInterrupt)));
}

function publicationFilter(operator: ViewFilter['operator'], value: readonly string[]): ViewFilter {
  return { id: 'status', nodePath: [], fieldPath: ['$publication'], operator, value };
}

afterEach(() => {
  // Unmount first: a table can still save its presentation into the view, which writes the view
  // into the URL, and the next test would open that view.
  cleanup();
  toast.dismiss();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('session tokens and the instance list', () => {
  it('applies a browser paste immediately while the instance list is still loading', async () => {
    const loadCollectionCatalog = vi.fn<ZestyApi['loadCollectionCatalog']>(() =>
      Effect.succeed(catalog),
    );
    renderApp({ loadInstances: () => Effect.never, loadCollectionCatalog });
    await startSession();
    pasteUrl(storiesUrl);
    expect(await screen.findByRole('option', { name: /^Stories/, selected: true })).toBeVisible();
    expect(loadCollectionCatalog.mock.calls[0]?.[0]).toEqual({
      instanceZuid: '8-abc123',
      deployment: 'production',
      apiBaseUrl: 'https://8-abc123.api.zesty.io/v1',
      managerBaseUrl: 'https://8-abc123.manager.zesty.io',
      suggestedModelZuid: '6-model123',
      suggestedArea: 'content',
    });
    // The list is still loading, so the header names the instance by its ZUID.
    expect(
      screen.getByRole('button', { name: 'Switch instance, 8-abc123 is open' }),
    ).toBeInTheDocument();
  });

  it('opens a collection from an uppercase listed ZUID without a Manager URL or auto-selecting the only instance', async () => {
    const listApi = createZestyApi(
      {
        request: () =>
          Effect.succeed({
            status: 200,
            headers: {},
            body: { data: [{ ZUID: '8-ABC123', name: 'Acme' }] },
          }),
      },
      { budget: immediateRequestBudget() },
    );
    const loadInstances = vi.fn<ZestyApi['loadInstances']>((deployment, token) =>
      listApi.loadInstances(deployment, token),
    );
    renderApp({ loadInstances });
    expect(loadInstances).not.toHaveBeenCalled();
    await startSession();
    fireEvent.change(urlSearch(), { target: { value: 'acme' } });
    fireEvent.click(await screen.findByRole('option', { name: /Acme.*8-abc123/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open Stories' }));
    expect(await screen.findByRole('heading', { name: 'Stories' })).toBeInTheDocument();
    expect(loadInstances).toHaveBeenCalledWith('production', 'fixture-session-token');
  });

  it("fills each deployment's saved token and links its token steps", async () => {
    const loadInstances = vi.fn<ZestyApi['loadInstances']>((deployment) =>
      Effect.succeed({ deployment, instances: [] }),
    );
    renderApp({ loadInstances }, memoryTokenStore([['stage', 'saved-stage-token']]));
    expect(tokenField()).toHaveValue('');
    expect(screen.getByRole('list')).toHaveTextContent('Type APP_SID in the filter box');
    expect(
      screen.getByRole('link', { name: 'Open your Production Zesty instances' }),
    ).toHaveAttribute('href', 'https://www.zesty.io/instances/');
    fireEvent.click(screen.getByRole('button', { name: 'Stage' }));
    expect(tokenField()).toHaveValue('saved-stage-token');
    fireEvent.click(screen.getByRole('button', { name: 'Production' }));
    expect(tokenField()).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Stage' }));
    fireEvent.click(screen.getByRole('button', { name: 'How to find the token' }));
    expect(screen.getByRole('list')).toHaveTextContent(
      'Type STAGE_APP_SID in the filter box and select its row.',
    );
    const link = screen.getByRole('link', { name: 'Open your Stage Zesty instances' });
    expect(link).toHaveAttribute('href', 'https://accounts.stage.zesty.io/instances');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    // Coming back from the sign-in page puts the cursor in the token field.
    link.focus();
    fireEvent.click(link);
    fireEvent.focus(window);
    expect(tokenField()).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(loadInstances).toHaveBeenCalledWith('stage', 'saved-stage-token'));
    expect(
      await screen.findByText(
        'Zesty lists no Stage instances for this session token. If you work in Production or Development, use another session token or deployment. Or paste a Zesty URL.',
      ),
    ).toBeInTheDocument();
  });

  it('clears only the token the instance list rejects and keeps a typed replacement across a deployment switch', async () => {
    const store = memoryTokenStore([['stage', 'saved-stage-token']]);
    const loadInstances = vi.fn<ZestyApi['loadInstances']>((deployment, token) =>
      token === 'expired-token'
        ? Effect.fail(expired)
        : Effect.succeed({ deployment, instances: [] }),
    );
    renderApp({ loadInstances }, store);
    await startSession('expired-token');
    await expectTokenRequest();
    // The rejected token stays, selected, so a paste replaces it.
    const field = tokenField() as HTMLInputElement;
    expect(field).toHaveValue('expired-token');
    expect(field.selectionEnd).toBe('expired-token'.length);
    expect(store.read('production')).toBeNull();
    expect(store.read('stage')).toBe('saved-stage-token');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Zesty rejected the Production session token. Copy a fresh APP_SID cookie using the steps below.',
    );

    fireEvent.change(tokenField(), { target: { value: 'typed-stage-token' } });
    fireEvent.click(screen.getByRole('button', { name: 'Stage' }));
    expect(tokenField()).toHaveValue('typed-stage-token');
    expect(loadInstances.mock.calls).toEqual([['production', 'expired-token']]);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'Choose an instance' });
    expect(loadInstances.mock.calls).toEqual([
      ['production', 'expired-token'],
      ['stage', 'typed-stage-token'],
    ]);
  });

  it('keeps item deep links usable when the instance list fails', async () => {
    renderApp({
      loadInstances: () => Effect.fail({ kind: 'network', message: 'List unavailable.' }),
    });
    await startSession();
    expect(
      await screen.findByText('Paste a Zesty URL above to open an instance directly.'),
    ).toBeInTheDocument();
    pasteUrl(itemUrl);
    expect(
      screen.getByRole('button', { name: 'Switch instance, 8-abc123 is open' }),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Open Stories' }));
    expect(await screen.findByRole('dialog', { name: 'First story' })).toBeInTheDocument();
  });

  it('keeps the working token and view when Zesty rejects the new one', async () => {
    const store = renderSharedView({
      loadInstances: (deployment, token) =>
        token === 'wrong-token'
          ? Effect.fail({ kind: 'authentication', message: 'Rejected.', status: 401 })
          : Effect.succeed({ deployment, instances: [] }),
    });
    fireEvent.click(await screen.findByRole('button', { name: /^Switch instance,/ }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Use another session token or deployment' }),
    );
    fireEvent.change(tokenField(), { target: { value: 'wrong-token' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Zesty rejected/);
    expect(store.read('production')).toBe('stored-session-token');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Stories' })).toBeInTheDocument();
  });

  it('forgets an expired saved token that the form submits again', async () => {
    const store = memoryTokenStore([['stage', 'expired-token']]);
    renderApp({ loadInstances: () => Effect.fail(expired) }, store);
    fireEvent.click(screen.getByRole('button', { name: 'Stage' }));
    expect(tokenField()).toHaveValue('expired-token');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await expectTokenRequest();
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Zesty rejected/);
    expect(store.read('stage')).toBeNull();
    expect(tokenField()).toHaveValue('expired-token');
  });

  it('says when the item of a pasted URL is not in its collection', async () => {
    renderApp();
    await submitStartForm(`${storiesUrl}/7-missing123`);
    expect(await screen.findByText('Item 7-missing123 is not in Stories')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Stories' })).toHaveFocus());
  });

  it('asks a shared Stage view recipient for a fixed deployment token and resumes the view', async () => {
    openSharedView({
      root: {
        ...stories,
        reference: { ...stories.reference, ...instanceReferenceFor('8-abc123', 'stage') },
      },
    });
    const store = renderApp({ loadInstances: () => Effect.never });
    expect(
      screen.getByRole('heading', { name: 'Enter your Stage session token' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Production' })).not.toBeInTheDocument();
    await startSession('stage-token');
    expect(await screen.findByRole('heading', { name: 'Stories' })).toBeInTheDocument();
    expect(store.read('stage')).toBe('stage-token');
  });

  it('applies a typed URL only on Enter, and Back from a token change or a cross-deployment URL returns to the instance list', async () => {
    const loadCollectionCatalog = vi.fn<ZestyApi['loadCollectionCatalog']>(() =>
      Effect.succeed(catalog),
    );
    renderApp({ loadCollectionCatalog });
    await startSession();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Use another session token or deployment' }),
    );
    expect(tokenField()).toHaveValue('fixture-session-token');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Choose an instance' })).toBeInTheDocument();

    const input = urlSearch();
    fireEvent.change(input, { target: { value: 'https://8-intermediate.manager.zesty.io/' } });
    fireEvent.change(input, { target: { value: 'https://8-final123.manager.zesty.io/' } });
    fireEvent.blur(input);
    expect(loadCollectionCatalog).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(loadCollectionCatalog).toHaveBeenCalledTimes(1));
    expect(loadCollectionCatalog.mock.calls[0]?.[0].instanceZuid).toBe('8-final123');

    pasteUrl('https://8-abc123.manager.stage.zesty.io/content/6-model123');
    expect(
      screen.getByRole('heading', { name: 'Enter your Stage session token' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Zesty deployment' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Choose an instance' })).toBeInTheDocument();
  });

  it('uses a saved token when a pasted URL changes deployment', async () => {
    const loadCollectionCatalog = vi.fn<ZestyApi['loadCollectionCatalog']>(() =>
      Effect.succeed(catalog),
    );
    renderApp({ loadCollectionCatalog }, memoryTokenStore([['stage', 'saved-stage-token']]));
    await startSession();
    pasteUrl('https://8-abc123.manager.stage.zesty.io/content/6-model123');
    await waitFor(() =>
      expect(loadCollectionCatalog).toHaveBeenCalledWith(
        expect.objectContaining({ deployment: 'stage' }),
        'saved-stage-token',
      ),
    );
    expect(screen.getByRole('heading', { name: 'Open a collection' })).toBeInTheDocument();
  });

  it('keeps an open view when its earlier instance list request finishes with a 401', async () => {
    const pendingList = pending<never>();
    const store = await openStories({ loadInstances: () => Deferred.await(pendingList) });
    await act(() => Effect.runPromise(Deferred.fail(pendingList, expired)));
    // Let the query notification and the token-clearing timer both settle.
    await act(() => new Promise((resolve) => window.setTimeout(resolve, 20)));
    expect(store.read('production')).toBe('fixture-session-token');
    expect(screen.getByRole('heading', { name: 'Stories' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Zesty session token')).not.toBeInTheDocument();
  });

  it('rechecks permissions when a token is replaced for the same deployment', async () => {
    const usedTokens: string[] = [];
    renderApp({
      loadCollectionSnapshot: (_reference, _state, sessionToken) => {
        usedTokens.push(sessionToken);
        return Effect.succeed(snapshot);
      },
    });
    await submitStartForm(storiesUrl, { token: 'first-token' });
    await screen.findByRole('heading', { name: 'Stories' });
    fireEvent.click(screen.getByRole('button', { name: 'View options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear saved token' }));
    const confirmation = await screen.findByRole('alertdialog', {
      name: 'Clear saved session token?',
    });
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Clear token' }));
    await waitFor(() => expect(tokenField()).toHaveFocus());
    await startSession('second-token');
    await waitFor(() => expect(usedTokens).toEqual(['first-token', 'second-token']));
  });

  it('lists the instances and collections of a replaced token, not those of the old one', async () => {
    const catalogTokens: string[] = [];
    renderApp({
      loadInstances: (deployment, token) =>
        Effect.succeed({
          deployment,
          instances: [{ name: `Instance of ${token}`, reference: production }],
        }),
      loadCollectionCatalog: (_instance, token) => {
        catalogTokens.push(token);
        return Effect.succeed(catalog);
      },
    });
    await submitStartForm(storiesUrl, { token: 'first-token' });
    fireEvent.click(
      await screen.findByRole('button', { name: /^Switch instance, Instance of first-token/ }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Use another session token or deployment' }),
    );
    await startSession('second-token');
    expect(
      await screen.findByRole('button', { name: /^Switch instance, Instance of second-token/ }),
    ).toBeInTheDocument();
    await waitFor(() => expect(catalogTokens).toEqual(['first-token', 'second-token']));
  });

  it.each<{
    source: string;
    failing: Partial<ZestyApi>;
    view?: Partial<PersistedView>;
    open?: () => unknown;
  }>([
    {
      source: 'the catalog',
      failing: { loadCollectionCatalog: () => Effect.fail(expired) },
      open: () => loadCollections(storiesUrl),
    },
    {
      source: 'reading publications',
      failing: { loadModelPublishings: () => Effect.fail(expired) },
      view: { root: stories, viewFilters: [publicationFilter('one-of', ['published'])] },
    },
    {
      source: 'code history',
      failing: { loadCodeFileVersions: () => Effect.fail(expired) },
      open: openCodeHistory,
    },
    {
      source: 'the preview lock',
      failing: { loadPreviewLock: () => Effect.fail(expired) },
      open: openCodeFile,
    },
  ])(
    'asks for a new token, closing dialogs, when $source rejects it',
    async ({ failing, view, open }) => {
      const overrides = { ...codeFiles, ...failing };
      const store = view ? renderSharedView(overrides, view) : renderApp(overrides);
      await open?.();
      await expectTokenRequest();
      expect(store.read('production')).toBeNull();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    },
  );

  it('asks for a new token, closing item details, when item history rejects it', async () => {
    const authors = pending<never>();
    const loadInstanceUsers = vi.fn<ZestyApi['loadInstanceUsers']>(() => Deferred.await(authors));
    const store = renderApp({ loadInstanceUsers });
    await submitStartForm(itemUrl);
    const details = await screen.findByRole('dialog', { name: 'First story' });
    await waitFor(() => expect(loadInstanceUsers).toHaveBeenCalled());
    await act(() => Effect.runPromise(Deferred.fail(authors, expired)));
    await expectTokenRequest();
    expect(store.read('production')).toBeNull();
    expect(details).not.toBeInTheDocument();
  });

  it('asks for a new token and keeps the linked view when Refresh is rejected', async () => {
    let loads = 0;
    await openStories({
      loadCollectionSnapshot: () => {
        loads += 1;
        return loads === 2 ? Effect.fail(expired) : Effect.succeed(snapshot);
      },
    });
    await screen.findByRole('row', { name: /First story/ });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await expectTokenRequest();
    expect(loads).toBe(2);
    expect(linkedView()?.root).toMatchObject({ name: 'Stories', reference: stories.reference });
  });

  it.each([
    ['a root opened from its URL', '6-model123', false],
    ['a related collection of a shared view', '6-child123', true],
  ] as const)(
    'clears an expired token, keeps the view, and resumes it with a replacement when %s rejects it',
    async (_, failingModel, shared) => {
      let attempts = 0;
      const overrides: Partial<ZestyApi> = {
        loadCollectionSchema: (reference) =>
          Effect.succeed({ ...schema, modelZuid: reference.modelZuid }),
        loadCollectionSnapshot: (reference) => {
          const loaded = Effect.succeed({ ...snapshot, modelZuid: reference.modelZuid });
          if (reference.modelZuid !== failingModel) return loaded;
          attempts += 1;
          return attempts === 1 ? Effect.fail(expired) : loaded;
        },
      };
      const store = shared ? renderSharedView(overrides) : renderApp(overrides);
      if (!shared) await submitStartForm(storiesUrl);
      await expectTokenRequest();
      expect(store.read('production')).toBeNull();
      expect(screen.queryByLabelText('Zesty deployment')).not.toBeInTheDocument();
      await startSession('replacement-token');
      await waitFor(() => expect(attempts).toBe(2));
      expect(await screen.findByRole('heading', { name: 'Stories' })).toBeInTheDocument();
    },
  );
});

describe('switching instance from the top bar', () => {
  const listed: ZestyApi['loadInstances'] = (deployment) =>
    Effect.succeed({
      deployment,
      instances: [
        { name: 'Acme', reference: instanceReferenceFor('8-abc123', deployment) },
        { name: 'Globex', reference: instanceReferenceFor('8-xyz789', deployment) },
      ],
    });

  it('closes the open view, and Undo reopens it in its instance', async () => {
    await openStories({ loadInstances: listed });
    fireEvent.click(await screen.findByRole('button', { name: 'Switch instance, Acme is open' }));
    fireEvent.click(await screen.findByRole('option', { name: /Globex/ }));

    expect(await screen.findByRole('heading', { name: 'Open a collection' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Switch instance, Globex is open' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Stories' })).not.toBeInTheDocument();
    fireEvent.click(await findToastAction('Switched instance', 'Undo'));

    expect(await screen.findByRole('heading', { name: 'Stories' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch instance, Acme is open' })).toBeVisible();
  });

  it('keeps the view when Back leaves the token form, and switches deployment once its token is entered', async () => {
    const loadInstances = vi.fn<ZestyApi['loadInstances']>(listed);
    await openStories({ loadInstances });
    const askForAnotherToken = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Switch instance, Acme is open' }));
      const instances = await screen.findByRole('dialog', { name: 'Switch instance' });
      fireEvent.click(
        within(instances).getByRole('button', { name: 'Use another session token or deployment' }),
      );
      expect(await screen.findByLabelText('Zesty session token')).toHaveValue(
        'fixture-session-token',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Stage' }));
      expect(tokenField()).toHaveValue('');
    };

    await askForAnotherToken();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Stories' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch instance, Acme is open' })).toBeVisible();

    await askForAnotherToken();
    await startSession('stage-token');
    expect(await screen.findByRole('heading', { name: 'Choose an instance' })).toBeVisible();
    await waitFor(() => expect(loadInstances).toHaveBeenCalledWith('stage', 'stage-token'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Stories' })).not.toBeInTheDocument();
  });

  it('takes a collection URL pasted on the Code tab to the root picker in Explorer', async () => {
    renderApp({ loadInstances: listed });
    await loadCollections(instanceUrl);
    fireEvent.click(await screen.findByRole('tab', { name: 'Code' }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch instance, Acme is open' }));
    await screen.findByRole('dialog', { name: 'Switch instance' });
    pasteUrl(storiesUrl);

    expect(screen.getByRole('tab', { name: 'Explorer' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('option', { name: /Stories/, selected: true })).toBeVisible();
  });

  it('shows the collection of a pasted URL even when the root picker holds another search', async () => {
    renderApp({ loadInstances: listed });
    await loadCollections(instanceUrl);
    const search = () => screen.getByRole('combobox', { name: /^Search collections/ });
    fireEvent.change(search(), { target: { value: 'nothing like it' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch instance' }));
    const dialog = await screen.findByRole('dialog', { name: 'Switch instance' });
    fireEvent.paste(within(dialog).getByRole('combobox'), {
      clipboardData: { getData: () => itemUrl.replace('https://', '') },
    });

    expect(await screen.findByRole('option', { name: /Stories/, selected: true })).toBeVisible();
    expect(screen.getByText(/^Also opens item 7-/)).toBeVisible();
    await waitFor(() => expect(search()).toHaveFocus());
  });
});

describe('opening a collection', () => {
  it('waits for root confirmation before loading content, with a placeholder while it loads', async () => {
    const rootItems = pending<CollectionSnapshot>();
    const loadCollectionSnapshot = vi.fn<ZestyApi['loadCollectionSnapshot']>(() =>
      Deferred.await(rootItems),
    );
    renderApp({ loadCollectionSnapshot });
    await loadCollections(storiesUrl);

    expect(await screen.findByRole('option', { name: /^Stories/, selected: true })).toBeVisible();
    expect(loadCollectionSnapshot).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open Stories' }));
    expect(await screen.findByRole('status', { name: 'Loading Stories' })).toHaveTextContent(
      'Loading Stories…',
    );
    await settle(rootItems, snapshot);
    expect(await screen.findByRole('row', { name: /First story/ })).toBeInTheDocument();
  });

  it('can open a recognized API model URL when the catalog is unavailable', async () => {
    renderApp({
      loadCollectionCatalog: () =>
        Effect.fail({ kind: 'network', message: 'Catalog is unavailable.' }),
    });
    await loadCollections('https://8-abc123.api.zesty.io/v1/content/models/6-model123');
    expect(await screen.findByRole('alert')).toHaveTextContent('Catalog is unavailable.');
    fireEvent.click(screen.getByRole('button', { name: 'Open 6-model123' }));

    expect(await screen.findByRole('heading', { name: 'Stories' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /in Zesty Manager/ })).not.toBeInTheDocument();
  });

  it('refreshes the catalog and open collections, then keeps a failure indicator until retry succeeds', async () => {
    let catalogAttempts = 0;
    const loadCollectionSnapshot = vi.fn<ZestyApi['loadCollectionSnapshot']>(() =>
      Effect.succeed(snapshot),
    );
    await openStories({
      loadCollectionSnapshot,
      loadCollectionCatalog: () => {
        catalogAttempts += 1;
        return catalogAttempts === 2
          ? Effect.fail({ kind: 'network', message: 'Catalog refresh failed.' })
          : Effect.succeed(catalog);
      },
    });
    const loadsBeforeRefresh = loadCollectionSnapshot.mock.calls.length;

    const refresh = screen.getByRole('button', { name: 'Refresh' });
    fireEvent.click(refresh);
    expect((await screen.findAllByText('Refresh failed')).length).toBeGreaterThan(0);
    expect(refresh).toHaveAttribute('data-refresh-failed');
    expect(refresh).toHaveAccessibleDescription(
      'The last refresh failed. Activate Refresh to retry.',
    );
    expect(loadCollectionSnapshot.mock.calls.length).toBeGreaterThan(loadsBeforeRefresh);

    fireEvent.click(screen.getByRole('button', { name: 'Retry refresh' }));
    await waitFor(() => expect(refresh).not.toHaveAttribute('data-refresh-failed'));
    expect(catalogAttempts).toBe(3);
  });

  it('opens an item URL, renders its collection, and opens item details', async () => {
    renderApp();
    await submitStartForm(itemUrl);

    // The item's details open as a modal, which hides the table from assistive technology.
    expect(
      await screen.findByRole('heading', { name: 'Stories', hidden: true }),
    ).toBeInTheDocument();
    const htmlCell = screen.getByRole('cell', { name: 'First story', hidden: true });
    expect(htmlCell.querySelector('strong')).toBeNull();
    expect(
      within(screen.getByRole('dialog', { name: 'First story' })).getByText('7-000000-aaaaaa'),
    ).toBeInTheDocument();
    const zestyLink = screen.getByRole('link', {
      name: /open first story in zesty manager/i,
      hidden: true,
    });
    expect(zestyLink).toHaveAttribute(
      'href',
      'https://8-abc123.manager.zesty.io/content/6-model123/7-000000-aaaaaa',
    );
    expect(zestyLink).toHaveAttribute('target', '_blank');
    fireEvent.click(screen.getByRole('button', { name: 'Choose visible columns', hidden: true }));
    expect(screen.getByRole('option', { name: 'workflowStatus' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
  });

  it('reveals and copies safe technical details for a root load failure', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const failure: ExplorerError = {
      kind: 'decoding',
      message: 'Zesty returned collection data in an unsupported shape.',
      diagnostic: {
        operation: 'load-collection-items',
        requestUrl: safeRequestUrl(
          'https://8-abc123.api.zesty.io/v1/content/models/6-model123/items?lang=en-US',
        ),
        responseStatus: 200,
        issues: [{ path: '$.data[0].meta.version', expected: 'number', received: 'string' }],
        issuesOmitted: true,
      },
    };
    renderApp({ loadCollectionSnapshot: () => Effect.fail(failure) });
    await submitStartForm(storiesUrl);

    expect(await screen.findByRole('heading', { name: 'Collection couldn’t load' })).toBeVisible();
    expect(screen.queryByText('Loading collection items')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Technical details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy technical details' }));
    expect(await screen.findByText('Technical details copied')).toHaveAttribute('role', 'status');
    const expectedDetails = [
      'Error kind: decoding',
      'Operation: Loading collection items',
      'Request URL: https://8-abc123.api.zesty.io/v1/content/models/6-model123/items?lang=en-US',
      'HTTP status: 200',
      'Decoding issues:',
      '- $.data[0].meta.version: expected number, received string',
      'Further decoding issues were omitted.',
    ].join('\n');
    expect(screen.getByLabelText('Technical error details').textContent).toBe(expectedDetails);
    expect(writeText).toHaveBeenCalledWith(expectedDetails);
  });
});

describe('shared views', () => {
  it('restores a valid shared view before loading and keeps the token out of the URL', async () => {
    renderSharedView(
      {},
      {
        root: {
          ...stories,
          name: 'Saved stories',
          presentation: {
            visibleColumns: ['title'],
            columnWidths: { title: 320 },
            sort: { fieldPath: ['title'], direction: 'asc' },
            filters: [],
            freeText: 'First',
          },
        },
        contentState: 'published',
      },
    );

    // The table carries the node's name, like the collection tree.
    expect(await screen.findByRole('heading', { name: 'Saved stories' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit filter Search: First' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Published' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(window.location.hash).toMatch(/^#view=/);
    expect(window.location.href).not.toContain('stored-session-token');
  });

  it('filters by publication status read in one request for the root alone', async () => {
    const loadModelPublishings = vi.fn<ZestyApi['loadModelPublishings']>(() =>
      Effect.succeed([
        // The first story has a newer save than the one live; the second story is live as saved.
        { itemZuid: '7-000000-aaaaaa', version: 1, publishAt: '2026-01-05T12:00:00Z' },
        { itemZuid: '7-000000-bbbbbb', version: 1, publishAt: '2026-01-05T12:00:00Z' },
      ]),
    );
    renderSharedView(
      { loadModelPublishings },
      { viewFilters: [publicationFilter('one-of', ['not-published', 'unpublished-changes'])] },
    );

    expect(
      await screen.findByRole('button', {
        name: 'Edit filter Publication status is Not published, Unpublished changes',
      }),
    ).toBeInTheDocument();
    // Rows stay hidden while the status loads, and role queries skip hidden rows.
    expect(await screen.findByRole('row', { name: /First story/ })).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /Second story/ })).not.toBeInTheDocument();
    expect(loadModelPublishings.mock.calls.map(([reference]) => reference.modelZuid)).toEqual([
      '6-model123',
    ]);
  });

  it('reads publications of the related collections a "one-of-or-below" filter tests', async () => {
    const loadModelPublishings = vi.fn<ZestyApi['loadModelPublishings']>(() => Effect.succeed([]));
    renderSharedView(
      { loadModelPublishings },
      { viewFilters: [publicationFilter('one-of-or-below', ['published'])] },
    );
    await waitFor(() =>
      expect(
        loadModelPublishings.mock.calls.map(([reference]) => reference.modelZuid).toSorted(),
      ).toEqual(['6-child123', '6-model123']),
    );
  });

  it('explains that published content has no publication status to filter by', async () => {
    const loadModelPublishings = vi.fn<ZestyApi['loadModelPublishings']>(() => Effect.succeed([]));
    renderSharedView(
      { loadModelPublishings },
      {
        root: stories,
        contentState: 'published',
        viewFilters: [publicationFilter('one-of', ['published'])],
      },
    );
    expect(
      await screen.findByText(/Publication status is known only for latest content/),
    ).toBeInTheDocument();
    expect(loadModelPublishings).not.toHaveBeenCalled();
  });

  it('offers raw-data recovery and a reset for malformed links', () => {
    window.history.replaceState(null, '', '#view=truncated-data');
    renderApp();

    expect(
      screen.getByRole('heading', { name: 'Shared view could not be restored' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    expect(screen.getByRole('heading', { name: 'Connect to Zesty' })).toBeInTheDocument();
    expect(window.location.hash).toBe('');
    expect(screen.queryByText('View reset')).not.toBeInTheDocument();
  });

  it('keeps the root toolbar and search, and links the search, while related data loads', async () => {
    const childItems = pending<CollectionSnapshot>();
    renderSharedView({
      loadCollectionSchema: (reference) =>
        Effect.succeed({ ...schema, modelZuid: reference.modelZuid }),
      loadCollectionSnapshot: (reference) =>
        reference.modelZuid === '6-child123'
          ? Deferred.await(childItems)
          : Effect.succeed(snapshot),
    });
    await screen.findByRole('heading', { name: 'Stories' });
    await searchFor('First');

    expect(
      await screen.findByRole('status', { name: 'Loading related collections' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
    const chip = screen.getByRole('button', { name: 'Edit filter Search: First' });
    await waitFor(() => expect(linkedView()?.root.presentation.freeText).toBe('First'));

    await settle(childItems, { ...snapshot, modelZuid: '6-child123' });
    expect(await screen.findByRole('grid')).toBeInTheDocument();
    expect(chip).toBeInTheDocument();
  });

  it('reads every collection in the chosen language and keeps a non-default one in the link', async () => {
    const loadCollectionSnapshot = vi.fn<ZestyApi['loadCollectionSnapshot']>(() =>
      Effect.succeed(snapshot),
    );
    renderSharedView({
      loadCollectionSnapshot,
      loadLanguages: () =>
        Effect.succeed([
          { code: 'en-US', name: 'English (US)', isDefault: true },
          { code: 'de-DE', name: 'German', isDefault: false },
        ]),
    });
    const modelsRead = (language: string) =>
      new Set(
        loadCollectionSnapshot.mock.calls
          .filter(([, scope]) => scope.language === language)
          .map(([reference]) => reference.modelZuid),
      );
    const chooseLanguage = async (name: RegExp) => {
      fireEvent.click(screen.getByRole('combobox', { name: 'Content language' }));
      choose(await screen.findByRole('option', { name }));
    };

    await waitFor(() => expect(modelsRead('en-US')).toEqual(new Set(['6-model123', '6-child123'])));
    await chooseLanguage(/German/);
    await waitFor(() => expect(modelsRead('de-DE')).toEqual(new Set(['6-model123', '6-child123'])));
    expect(linkedView()?.language).toBe('de-DE');

    await chooseLanguage(/English \(US\)/);
    await waitFor(() => {
      const view = linkedView();
      expect(view?.version).toBe(2);
      expect(view?.language).toBeUndefined();
    });
  });
});

describe('related collections', () => {
  // Stories contains Tags, and Authors and Notes reference Stories.
  const relatedCatalog: CollectionCatalog = {
    incomplete: false,
    collections: [
      catalog.collections[0]!,
      catalogEntry('6-tags123', 'Tags'),
      catalogEntry('6-authors123', 'Authors'),
    ],
  };
  const relatedSchemas = new Map<ModelZuid, CollectionSchema>([
    [
      schema.modelZuid,
      {
        ...schema,
        fields: [
          ...schema.fields,
          {
            id: '12-tags123',
            name: 'tags',
            label: 'Tags',
            kind: 'relationship',
            relatedModelZuid: '6-tags123',
          },
        ],
      },
    ],
    ['6-tags123', { modelZuid: '6-tags123', label: '6-tags123', fields: [] }],
    ['6-authors123', linksToStories('6-authors123')],
    ['6-notes123', linksToStories('6-notes123')],
  ]);

  function relatedApi(overrides: Partial<ZestyApi> = {}): Partial<ZestyApi> {
    return {
      loadCollectionCatalog: () => Effect.succeed(relatedCatalog),
      loadCollectionSchema: (reference) => Effect.succeed(relatedSchemas.get(reference.modelZuid)!),
      ...overrides,
    };
  }

  // Loads the schema of `modelZuid` with `load`, and every other schema at once.
  function schemasWith(
    modelZuid: ModelZuid,
    load: () => Effect.Effect<CollectionSchema, ExplorerError>,
  ): ZestyApi['loadCollectionSchema'] {
    return (reference) =>
      reference.modelZuid === modelZuid
        ? load()
        : Effect.succeed(relatedSchemas.get(reference.modelZuid)!);
  }

  async function openWithRelated(overrides: Partial<ZestyApi> = {}) {
    renderApp(relatedApi(overrides));
    await submitStartForm(storiesUrl, { addRelated: true });
  }

  it('adds the collections a new root contains and is referenced by, even before its items load, with Undo', async () => {
    const rootItems = pending<CollectionSnapshot>();
    await openWithRelated({
      loadCollectionSnapshot: (reference) =>
        reference.modelZuid === schema.modelZuid
          ? Deferred.await(rootItems)
          : Effect.succeed(snapshot),
    });

    const undo = await findToastAction('Added 2 related collections', 'Undo');
    expect(treeNames()).toEqual(['Stories', 'Tags', 'Authors']);
    await settle(rootItems, snapshot);
    expect(await screen.findByRole('row', { name: /First story/ })).toBeInTheDocument();
    fireEvent.click(undo);
    await waitFor(() => expect(treeNames()).toEqual(['Stories']));
  });

  it('adds the collection behind a relationship column from its menu, with Undo', async () => {
    await openStories(relatedApi());
    const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Tags' }));
    openMenu();
    fireEvent.click(await screen.findByRole('button', { name: /^Show names/ }));
    const undo = await findToastAction('Added Tags', 'Undo');
    expect(treeNames()).toEqual(['Stories', 'Tags']);
    openMenu();
    expect(await screen.findByRole('button', { name: 'Pin column' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Show names/ })).not.toBeInTheDocument();
    fireEvent.click(undo);
    await waitFor(() => expect(treeNames()).toEqual(['Stories']));
  });

  it('keeps one Undo for a replaced root and the related collections added to it', async () => {
    await openWithRelated({});
    await findToastAction('Added 2 related collections', 'Undo');

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Stories' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Change root collection' }));
    const picker = await screen.findByRole('dialog', { name: 'Open a collection' });
    pasteUrl('https://8-abc123.manager.zesty.io/content/6-tags123');
    fireEvent.click(within(picker).getByRole('button', { name: /^Open Tags/ }));

    await waitFor(() => expect(treeNames()[0]).toBe('Tags'));
    await waitFor(() => expect(treeNames().length).toBeGreaterThan(1));
    fireEvent.click(await findToastAction('Opened Tags', 'Undo'));
    await waitFor(() => expect(treeNames()).toEqual(['Stories', 'Tags', 'Authors']));
  });

  // Authors links to Stories until `unlink` runs, as after its schema changes in Zesty.
  function authorsLinkingStories() {
    let linked = true;
    return {
      loadCollectionSchema: schemasWith('6-authors123', () =>
        Effect.succeed(
          linked
            ? linksToStories('6-authors123')
            : { modelZuid: '6-authors123', label: '6-authors123', fields: [] },
        ),
      ),
      unlink: () => {
        linked = false;
      },
    };
  }

  it('lists the collections that reference a node from the schemas Refresh reloaded', async () => {
    const authors = authorsLinkingStories();
    await openStories(relatedApi({ loadCollectionSchema: authors.loadCollectionSchema }));
    const openReferences = async () => {
      fireEvent.click(
        await screen.findByRole('button', { name: 'Add related collections to Stories' }),
      );
      return within(await screen.findByRole('region', { name: 'Referenced by' }));
    };
    expect(
      await (await openReferences()).findByRole('button', { name: /^Authors/ }),
    ).toBeInTheDocument();

    authors.unlink();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(
      await (
        await openReferences()
      ).findByText('No other collection links to it, or they are already shown.'),
    ).toBeInTheDocument();
  });

  it('builds from the schemas Refresh reloaded when a root is opened again', async () => {
    const authors = authorsLinkingStories();
    await openWithRelated({ loadCollectionSchema: authors.loadCollectionSchema });
    fireEvent.click(await findToastAction('Added 2 related collections', 'Undo'));

    authors.unlink();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Stories' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Change root collection' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open Stories' }));
    expect(await screen.findByText('Added 1 related collection')).toBeInTheDocument();
  });

  it('stops loading schemas when finding related collections is cancelled', async () => {
    let interrupted = false;
    await openWithRelated({
      loadCollectionSchema: schemasWith('6-authors123', () =>
        hangUntilInterrupted(() => {
          interrupted = true;
        }),
      ),
    });
    await screen.findByText(/Finding related collections/);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(interrupted).toBe(true));
    expect(screen.queryByText(/Finding related collections/)).not.toBeInTheDocument();
  });

  it('waits for a catalog that Refresh is reloading before adding related collections', async () => {
    const authorsReady = pending<CollectionSchema>();
    const refreshedCatalog = pending<CollectionCatalog>();
    let catalogLoads = 0;
    await openWithRelated({
      loadCollectionCatalog: () => {
        catalogLoads += 1;
        return catalogLoads === 1
          ? Effect.succeed(relatedCatalog)
          : Deferred.await(refreshedCatalog);
      },
      loadCollectionSchema: schemasWith('6-authors123', () => Deferred.await(authorsReady)),
    });
    await screen.findByText(/Finding related collections/);

    fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
    await settle(authorsReady, relatedSchemas.get('6-authors123')!);
    await settle(refreshedCatalog, {
      ...relatedCatalog,
      collections: [...relatedCatalog.collections, catalogEntry('6-notes123', 'Notes')],
    });
    expect(await screen.findByText('Added 3 related collections')).toBeInTheDocument();
  });

  it('adds what it can when the root schema does not load', async () => {
    await openWithRelated({
      loadCollectionSchema: schemasWith(schema.modelZuid, () =>
        Effect.fail({ kind: 'network', message: 'Offline' }),
      ),
    });

    expect(await screen.findByText('Added 1 related collection')).toBeInTheDocument();
    expect(screen.queryByText(/Finding related collections/)).not.toBeInTheDocument();
  });

  it('adds related collections once the catalog of a root opened before it loads', async () => {
    const catalogReady = pending<CollectionCatalog>();
    renderApp(relatedApi({ loadCollectionCatalog: () => Deferred.await(catalogReady) }));
    await loadCollections(storiesUrl);
    fireEvent.click(await screen.findByRole('checkbox', { name: /Add related collections/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Open 6-model123' }));

    expect(await screen.findByText(/Finding related collections/)).toBeInTheDocument();
    await settle(catalogReady, relatedCatalog);
    expect(await screen.findByText('Added 2 related collections')).toBeInTheDocument();
  });

  it('leaves a tree changed by hand while related collections load as it is', async () => {
    const authorsReady = pending<CollectionSchema>();
    await openWithRelated({
      loadCollectionSchema: schemasWith('6-authors123', () => Deferred.await(authorsReady)),
    });
    await screen.findByText(/Finding related collections/);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Add related collections to Stories' }),
    );
    fireEvent.click(
      within(await screen.findByRole('region', { name: 'Contains' })).getByRole('button', {
        name: /^Tags/,
      }),
    );
    await waitFor(() =>
      expect(screen.queryByText(/Finding related collections/)).not.toBeInTheDocument(),
    );
    await settle(authorsReady, relatedSchemas.get('6-authors123')!);

    expect(treeNames()).toEqual(['Stories', 'Tags']);
    expect(screen.queryByText(/Added \d+ related/)).not.toBeInTheDocument();
  });

  it.each([
    ['its catalog label', '6-authors123', 'Authors', '  Editorial authors  ', 'Editorial authors'],
    ['its model ZUID when the catalog lacks it', '6-other123', '6-other123', '', '6-other123'],
  ] as const)(
    'names a node for a pasted related collection URL after %s or a trimmed typed name, and joins on its own link field',
    async (_, modelZuid, defaultName, typedName, nodeName) => {
      // Each related item links to one story through its own `story` field.
      const linkedItems = [
        fixtureItem('7-000000-cccccc', { story: '7-000000-aaaaaa' }),
        fixtureItem('7-000000-dddddd', { story: '7-000000-bbbbbb' }),
      ];
      await openStories({
        loadCollectionCatalog: () =>
          Effect.succeed({
            incomplete: false,
            collections: [...catalog.collections, catalogEntry('6-authors123', 'Authors')],
          }),
        loadCollectionSchema: (reference) =>
          Effect.succeed(
            reference.modelZuid === schema.modelZuid ? schema : linksToStories(reference.modelZuid),
          ),
        loadCollectionSnapshot: (reference) =>
          Effect.succeed(
            reference.modelZuid === schema.modelZuid
              ? snapshot
              : {
                  ...snapshot,
                  modelZuid: reference.modelZuid,
                  items: linkedItems,
                  itemsById: new Map(linkedItems.map((item) => [item.id, item])),
                },
          ),
      });
      await openAddRelationshipDialog();
      pasteRelatedUrl(`https://8-abc123.manager.zesty.io/content/${modelZuid}`);

      expect(await screen.findByLabelText('Native field')).toHaveTextContent('Story');
      expect(screen.getByLabelText('Node name')).toHaveAttribute(
        'placeholder',
        `Defaults to ${defaultName}`,
      );
      fireEvent.change(screen.getByLabelText('Node name'), { target: { value: typedName } });
      fireEvent.click(screen.getByRole('button', { name: 'Add collection node' }));
      await waitFor(() => expect(treeNames()).toEqual(['Stories', nodeName]));

      fireEvent.click(
        await screen.findByRole('button', { name: 'Expand relationships for 7-000000-aaaaaa' }),
      );
      const related = await screen.findByRole('region', { name: `${nodeName} related items` });
      expect(await within(related).findByText('7-000000-cccccc')).toBeInTheDocument();
      expect(within(related).queryByText('7-000000-dddddd')).not.toBeInTheDocument();
    },
  );

  it('uses custom equality and the collection label when no native relationship exists', async () => {
    const loadCollectionSchema = vi.fn<ZestyApi['loadCollectionSchema']>((reference) =>
      Effect.succeed({ ...schema, modelZuid: reference.modelZuid }),
    );
    const authors = catalogEntry('6-authors123', 'Authors', {
      type: 'future-kind',
      group: 'other',
      reference: { ...production, modelZuid: '6-authors123', area: 'other' },
    });
    await openStories({
      loadCollectionCatalog: () =>
        Effect.succeed({ collections: [...catalog.collections, authors], incomplete: false }),
      loadCollectionSchema,
    });
    await openAddRelationshipDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Show collections' }));
    fireEvent.click(await screen.findByRole('option', { name: /Authors.*6-authors123/ }));

    expect(
      await screen.findByText(
        'No native relationship targets this collection. Custom equality is selected.',
      ),
    ).toBeInTheDocument();
    const childPath = screen.getByLabelText('Child field path');
    expect(childPath).toHaveValue('id');
    fireEvent.change(childPath, { target: { value: '' } });
    expect(childPath).toHaveValue('');
    fireEvent.change(childPath, { target: { value: 'id' } });
    expect(loadCollectionSchema).toHaveBeenCalledWith(
      expect.objectContaining({ modelZuid: '6-authors123', area: 'other' }),
      'fixture-session-token',
    );
    fireEvent.change(screen.getByLabelText('Parent field path'), { target: { value: 'id' } });
    fireEvent.change(screen.getByLabelText('Node name'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add collection node' }));
    await waitFor(() => expect(treeNames()).toEqual(['Stories', 'Authors']));
  });

  it('reads no schema from another instance, and requires retry when relationship inspection fails', async () => {
    let relatedAttempts = 0;
    const loadCollectionSchema = vi.fn<ZestyApi['loadCollectionSchema']>((reference) => {
      if (reference.modelZuid === schema.modelZuid) return Effect.succeed(schema);
      relatedAttempts += 1;
      return relatedAttempts === 1
        ? Effect.fail({ kind: 'network', message: 'Offline' })
        : Effect.succeed(linksToStories(reference.modelZuid));
    });
    await openStories({ loadCollectionSchema });
    await openAddRelationshipDialog();

    pasteRelatedUrl('https://8-foreign.manager.zesty.io/content/6-foreign123');
    await act(() => new Promise((resolve) => window.setTimeout(resolve, 20)));
    // The root picker's preview and the view read the root's schema; the foreign one is never read.
    expect(
      new Set(loadCollectionSchema.mock.calls.map(([reference]) => reference.modelZuid)),
    ).toEqual(new Set(['6-model123']));

    pasteRelatedUrl('https://8-abc123.manager.zesty.io/content/6-related123');
    const retry = await screen.findByRole('button', { name: 'Retry schema inspection' });
    expect(screen.getByRole('button', { name: 'Add collection node' })).toBeDisabled();
    fireEvent.click(retry);
    expect(await screen.findByLabelText('Native field')).toHaveTextContent('Story');
  });

  it('cancels related schema inspection when the add dialog closes', async () => {
    let interrupted = false;
    await openStories({
      loadCollectionSchema: (reference) =>
        reference.modelZuid === schema.modelZuid
          ? Effect.succeed(schema)
          : hangUntilInterrupted(() => {
              interrupted = true;
            }),
    });
    await openAddRelationshipDialog();
    pasteRelatedUrl('https://8-abc123.manager.zesty.io/content/6-related123');
    await screen.findByText('Checking native relationships…');
    fireEvent.click(screen.getByRole('button', { name: 'Close add relationship' }));

    await waitFor(() => expect(interrupted).toBe(true));
  });
});

describe('confirmations and undo', () => {
  async function removeRelatedStories() {
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Related stories' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(screen.queryByText('Related stories')).not.toBeInTheDocument();
    return findToastAction('Removed Related stories', 'Undo');
  }

  async function resetView() {
    await screen.findByRole('heading', { name: 'Stories' });
    fireEvent.click(screen.getByRole('button', { name: 'View options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset view' }));
    expect(screen.getByRole('heading', { name: 'Choose an instance' })).toBeInTheDocument();
    expect(window.location.hash).toBe('');
    return findToastAction('View reset', 'Undo');
  }

  it('removes a node at once, restores it with Undo, and withdraws Undo once the tree changes', async () => {
    renderSharedView();
    fireEvent.click(await removeRelatedStories());
    expect(await screen.findByText('Related stories')).toBeInTheDocument();

    await removeRelatedStories();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Stories' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('Rename Stories'), { target: { value: 'Articles' } });
    fireEvent.blur(screen.getByLabelText('Rename Stories'));
    await waitFor(() =>
      expect(screen.queryByText('Removed Related stories')).not.toBeInTheDocument(),
    );
  });

  it('resets the view at once, restores it with Undo, and withdraws Undo once a new setup starts', async () => {
    renderSharedView();
    fireEvent.click(await resetView());
    expect(await screen.findByRole('heading', { name: 'Stories' })).toBeInTheDocument();
    expect(await screen.findByText('Related stories')).toBeInTheDocument();
    expect(window.location.hash).toMatch(/^#view=/);

    await resetView();
    pasteUrl(storiesUrl);
    await waitFor(() => expect(screen.queryByText('View reset')).not.toBeInTheDocument());
  });

  async function replaceStories() {
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Stories' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Change root collection' }));
    const picker = await screen.findByRole('dialog', { name: 'Open a collection' });
    pasteUrl('https://8-abc123.manager.zesty.io/content/6-other123');
    fireEvent.click(within(picker).getByRole('button', { name: 'Open 6-other123' }));
  }

  it('replaces the root at once, and Undo restores the whole previous view', async () => {
    renderSharedView();
    await screen.findByText('Related stories');
    const before = window.location.hash;

    await replaceStories();
    await waitFor(() => expect(screen.queryByText('Related stories')).not.toBeInTheDocument());
    fireEvent.click(await findToastAction('Opened 6-other123', 'Undo'));

    const heading = await screen.findByRole('heading', { name: 'Stories' });
    expect(screen.getByText('Related stories')).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe(before));
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it('renames a replaced root starting from its own name', async () => {
    renderSharedView({
      loadCollectionSchema: ({ modelZuid }) =>
        Effect.succeed({ ...schema, modelZuid, label: modelZuid }),
    });
    await replaceStories();

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for 6-other123' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(screen.getByLabelText('Rename 6-other123')).toHaveValue('6-other123');
  });
});

describe('form errors', () => {
  it('focuses an empty token and reports invalid URLs on their field', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const token = tokenField();
    expect(token).toHaveAttribute('aria-invalid', 'true');
    expect(token).toHaveAccessibleDescription(
      'Uses your Zesty permissions. Kept in this browser tab only and left out of view links. Enter the Production session token.',
    );
    expect(token).toHaveFocus();
    await startSession();
    const input = urlSearch();
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'https://example.com/content/6-model123' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(
      'This is not a Zesty URL. Paste one from Zesty Manager, such as 8-….manager.zesty.io/content/6-….',
    );
    expect(input).toHaveFocus();
    // Editing the URL clears the problem until it is opened again.
    fireEvent.change(input, { target: { value: 'https://example.com/content/6-model12' } });
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('reports an unusable pasted root reference on its field instead of opening the selection', async () => {
    const loadCollectionSnapshot = vi.fn<ZestyApi['loadCollectionSnapshot']>(() =>
      Effect.succeed(snapshot),
    );
    await openStories({ loadCollectionSnapshot });
    fireEvent.click(screen.getByRole('button', { name: 'Open a collection' }));
    const picker = await screen.findByRole('dialog', { name: 'Open a collection' });
    loadCollectionSnapshot.mockClear();

    pasteUrl('https://example.com/content/6-model123');
    expect(urlSearch()).toHaveAccessibleDescription(
      'This is not a Zesty URL. Paste one from Zesty Manager, such as 8-….manager.zesty.io/content/6-….',
    );
    pasteUrl(instanceUrl);
    expect(urlSearch()).toHaveAccessibleDescription(
      'This URL names the open instance. Paste a collection or item URL.',
    );
    expect(screen.getByRole('dialog', { name: 'Open a collection' })).toBe(picker);
    expect(loadCollectionSnapshot).not.toHaveBeenCalled();
  });

  it('asks for a missing relationship field path on that field', async () => {
    renderSharedView();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Related stories' }));
    // The item appears once the parent's schema loads.
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Edit relationship for Related stories' }),
    );
    const parentPath = await screen.findByLabelText('Parent field path');
    fireEvent.change(parentPath, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save relationship' }));

    expect(parentPath).toHaveAttribute('aria-invalid', 'true');
    expect(parentPath).toHaveAccessibleDescription('Enter a parent field path.');
    expect(parentPath).toHaveFocus();
  });
});

describe('Code tab', () => {
  it.each<
    [string, ReturnType<ZestyApi['loadCodeFileVersions']>, string, (dialog: HTMLElement) => void]
  >([
    [
      'only the newest saved versions',
      Effect.succeed({ versions: [{ number: 3, code: source }], total: 1200 }),
      'Zesty returned only the newest 1 of 1200 saved versions. Older versions are not listed.',
      (dialog) => expect(within(dialog).getByText('1200 total')).toBeInTheDocument(),
    ],
    [
      'no saved versions',
      Effect.succeed({ versions: [], total: 0 }),
      'Zesty returned no saved versions of this file.',
      (dialog) =>
        expect(within(dialog).queryByRole('heading', { name: /Version/ })).not.toBeInTheDocument(),
    ],
    [
      'a deleted file',
      Effect.fail({
        kind: 'missing-resource',
        message: 'Zesty did not find this code file. It may have been deleted.',
        status: 404,
      }),
      'Zesty did not find this code file. It may have been deleted.',
      // The recovery Explorer offers for a missing collection does not apply to a code file.
      (dialog) => expect(within(dialog).queryByText(/model still exists/)).not.toBeInTheDocument(),
    ],
  ])('explains code history for %s', async (_, versions, explanation, expectDetails) => {
    renderApp({ ...codeFiles, loadCodeFileVersions: () => versions });
    const dialog = await openCodeHistory();

    expect(await within(dialog).findByText(explanation)).toBeInTheDocument();
    expectDetails(dialog);
  });

  it('retries failed code history and keeps its versions when a reopened history fails', async () => {
    const unreachable = Effect.fail<ExplorerError>({
      kind: 'network',
      message: 'Zesty could not be reached.',
    });
    const loadCodeFileVersions = vi
      .fn<ZestyApi['loadCodeFileVersions']>()
      .mockReturnValueOnce(unreachable)
      .mockReturnValueOnce(Effect.succeed({ versions: [{ number: 3, code: source }], total: 1 }))
      .mockReturnValue(unreachable);
    renderApp({ ...codeFiles, loadCodeFileVersions });
    const first = await openCodeHistory();

    expect(await within(first).findByText('Zesty could not be reached.')).toBeInTheDocument();
    fireEvent.click(within(first).getByRole('button', { name: 'Retry' }));
    expect(await within(first).findByRole('heading', { name: 'Version 3' })).toBeInTheDocument();
    fireEvent.click(within(first).getByRole('button', { name: 'Close code history' }));
    await waitFor(() => expect(first).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    const reopened = await screen.findByRole('dialog', { name: '/8-abc123.json' });
    expect(
      await within(reopened).findByText(
        'Couldn’t refresh saved versions. Showing what loaded before.',
      ),
    ).toBeInTheDocument();
    // A newer version may exist now, so none is called the latest.
    expect(within(reopened).getByRole('radio', { name: /Version 3/ })).not.toHaveTextContent(
      'Latest saved',
    );
  });

  it('links the open file, then resets the Code tab and stays on it when the header switches instance', async () => {
    renderApp(codeFiles);
    await openCodeFile();

    expect(await screen.findByRole('heading', { name: '/8-abc123.json' })).toBeInTheDocument();
    expect(ViewCodec.decode(window.location.hash)).toEqual({
      ok: true,
      state: {
        version: 3,
        instance: { instanceZuid: '8-abc123', deployment: 'production' },
        tab: 'code',
        codeSelection: { state: 'latest', fileId: '11-endpoint01' },
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /^Switch instance/ }));
    await screen.findByRole('dialog', { name: 'Switch instance' });
    pasteUrl('https://8-xyz789.manager.zesty.io/');

    expect(screen.getByRole('tab', { name: 'Code' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('button', { name: /\/8-xyz789\.json/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Choose a file' })).toBeInTheDocument();
  });

  it('keeps the view instance and Code selection while Change root is cancelled', async () => {
    await openStories(codeFiles);
    fireEvent.click(screen.getByRole('tab', { name: 'Code' }));
    fireEvent.click(await screen.findByRole('button', { name: /\/8-abc123\.json/ }));
    await screen.findByRole('heading', { name: '/8-abc123.json' });
    fireEvent.click(screen.getByRole('tab', { name: 'Explorer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Stories' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Change root collection' }));
    const picker = await screen.findByRole('dialog', { name: 'Open a collection' });
    fireEvent.click(within(picker).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'Stories' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Code' }));
    expect(screen.getByRole('heading', { name: '/8-abc123.json' })).toBeInTheDocument();
  });

  it('clears the saved token from the Code tab without an Explorer view', async () => {
    const store = renderApp(codeFiles);
    await loadCollections(instanceUrl);
    fireEvent.click(await screen.findByRole('tab', { name: 'Code' }));
    fireEvent.click(screen.getByRole('button', { name: 'View options' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear saved token' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Clear token' }));

    expect(
      await screen.findByRole('heading', { name: 'Enter your Production session token' }),
    ).toBeInTheDocument();
    expect(store.read('production')).toBeNull();
  });

  it('resets both tabs from the Code tab and keeps the token', async () => {
    renderApp(codeFiles);
    await openCodeFile();
    await screen.findByRole('heading', { name: '/8-abc123.json' });
    fireEvent.click(screen.getByRole('button', { name: 'View options' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Reset view' }));

    expect(await screen.findByRole('heading', { name: 'Choose an instance' })).toBeInTheDocument();
    expect(window.location.hash).toBe('');
    expect(screen.queryByLabelText('Zesty session token')).not.toBeInTheDocument();
    await loadCollections(instanceUrl);
    fireEvent.click(await screen.findByRole('tab', { name: 'Code' }));
    expect(await screen.findByRole('heading', { name: 'Choose a file' })).toBeInTheDocument();
  });
});
