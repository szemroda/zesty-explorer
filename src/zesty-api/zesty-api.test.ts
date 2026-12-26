import { Cause, Effect, Exit, Fiber } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCollectionReference, parseInstanceReference } from '../collection-reference';
import { fixtureCollectionPage, type ContentScope, type ExplorerError } from '../domain';
import {
  immediateRequestBudget,
  memoryCooldownStorage,
  memoryRequestSlots,
} from '../test/request-budget';
import {
  createZestyApi,
  type ZestyApi,
  type ZestyApiOptions,
  type ZestyTransport,
  type ZestyTransportRequest,
} from './index';
import { createRequestBudget, type RequestBudget } from './request-budget';

afterEach(() => vi.useRealTimers());

const parsedReference = parseCollectionReference(
  'https://8-abc123.manager.zesty.io/content/6-model123',
);
const parsedInstance = parseInstanceReference('https://8-abc123.manager.zesty.io/');
if (!parsedReference.ok || !parsedInstance.ok) throw new Error('Test references must parse');
const reference = parsedReference.value;
const instance = parsedInstance.value;
const itemReference = { ...reference, itemZuid: '7-documented-item' } as const;
const instancesApi = 'https://8-abc123.api.zesty.io/v1';
const latest = { state: 'latest', language: 'en-US' } as const;
const authenticatedGet = {
  method: 'GET',
  headers: { authorization: 'Bearer private-token', accept: 'application/json' },
} as const;
// Admits every request at once, so only the page loader limits how many run together.
const admitAll: RequestBudget = { run: (_service, attempt) => attempt(() => Effect.never) };

type Fake = ReturnType<typeof fakeTransport>;

// Records every request and answers it with the handler's result for that attempt (1-based).
function fakeTransport(
  handler: (
    request: ZestyTransportRequest,
    attempt: number,
  ) => ReturnType<ZestyTransport['request']>,
) {
  const requests: ZestyTransportRequest[] = [];
  const transport: ZestyTransport = {
    request: (request) => {
      requests.push(request);
      return handler(request, requests.length);
    },
  };
  return { transport, requests };
}

function reply(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Effect.succeed({ status, headers, body });
}

const respondWith = (body: unknown, status = 200) => fakeTransport(() => reply(body, status));

function zesty(fake: Fake, options: ZestyApiOptions = {}) {
  return createZestyApi(fake.transport, { budget: immediateRequestBudget(), ...options });
}

const run = <A>(effect: Effect.Effect<A, ExplorerError>) => Effect.runPromise(effect);
const failure = <A>(effect: Effect.Effect<A, ExplorerError>) =>
  Effect.runPromise(Effect.flip(effect));

function loadSnapshot(
  fake: Fake,
  options: ZestyApiOptions = {},
  scope: ContentScope = latest,
  limit?: number,
) {
  return run(zesty(fake, options).loadCollectionSnapshot(reference, scope, 'private-token', limit));
}

const pageNumber = (request: ZestyTransportRequest) =>
  Number(new URL(request.url).searchParams.get('page'));

// A content item as Zesty returns it.
function rawItem(id: string, title: string) {
  const at = '2026-01-01T12:00:00.000Z';
  return { data: { title }, meta: { ZUID: id, createdAt: at, updatedAt: at, version: 1 } };
}

const page = (data: readonly unknown[]) => ({
  data,
  _meta: { totalResults: data.length, start: 0, offset: 0, limit: data.length },
});

// Answers each page with the listed number of items and, like Zesty, reports only that number.
function pagedTransport(pages: readonly number[], latestPages = pages) {
  return fakeTransport((request) => {
    const number = pageNumber(request);
    const count = (request.url.includes('_active') ? pages : latestPages)[number - 1] ?? 0;
    return reply(
      page(Array.from({ length: count }, (_, i) => rawItem(`7-paged-${number}-${i}00000`, 'x'))),
    );
  });
}

// Holds each response for `delayMs`, recording the most requests that were in flight at once.
function concurrency() {
  let active = 0;
  const seen = { peak: 0 };
  const hold = (body: unknown, delayMs: number) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        active += 1;
        seen.peak = Math.max(seen.peak, active);
      }),
      () => Effect.sleep(`${delayMs} millis`),
      () => Effect.sync(() => (active -= 1)),
    ).pipe(Effect.as({ status: 200, headers: {}, body }));
  return { seen, hold };
}

describe('instances', () => {
  it.each([
    ['production', 'https://accounts.api.zesty.io/v1/instances', 'Production'],
    ['stage', 'https://accounts.api.stage.zesty.io/v1/instances', 'Stage'],
    ['development', 'https://accounts.api.dev.zesty.io/v1/instances', 'Development'],
  ] as const)(
    'lists %s instances with a GET and names it when forbidden',
    async (deployment, url, label) => {
      const fake = respondWith({ data: [] });
      expect(await run(zesty(fake).loadInstances(deployment, 'private-token'))).toEqual({
        deployment,
        instances: [],
      });
      expect(fake.requests).toEqual([{ ...authenticatedGet, url }]);
      expect(
        await failure(zesty(respondWith({}, 403)).loadInstances(deployment, 'private-token')),
      ).toMatchObject({
        kind: 'permission',
        status: 403,
        message: `Your Zesty session cannot list instances in the ${label} deployment.`,
        diagnostic: { operation: 'load-instances', responseStatus: 403 },
      });
    },
  );

  it('builds hosts from validated ZUIDs and the deployment, omitting unusable records safely', async () => {
    const fake = respondWith({
      _meta: { totalResults: 9 },
      data: [
        { ZUID: '8-ABC123', name: ' Acme ', domain: 'evil.example', screenshotURL: 'https://x' },
        { ZUID: '8-abc123', name: 'Duplicate' },
        { ZUID: '8-unnamed', name: null },
        { ZUID: '8-emptyname', name: '  ' },
        { ZUID: '8-numbername', name: 42 },
        { ZUID: 'evil.example/8-x' },
        { name: 'No ZUID' },
      ],
    });
    const list = await run(zesty(fake).loadInstances('stage', 'private-token'));
    expect(list.instances.map(({ name, reference }) => [name, reference.instanceZuid])).toEqual([
      ['Acme', '8-abc123'],
      [undefined, '8-unnamed'],
      [undefined, '8-emptyname'],
      [undefined, '8-numbername'],
    ]);
    expect(list.instances[0]?.reference).toEqual({
      instanceZuid: '8-abc123',
      deployment: 'stage',
      apiBaseUrl: 'https://8-abc123.api.stage.zesty.io/v1',
      managerBaseUrl: 'https://8-abc123.manager.stage.zesty.io',
    });
    expect(list.truncated).toEqual({ returned: 7, total: 9 });
    expect(list.warning).toMatchObject({
      kind: 'decoding',
      message: 'Some instance records could not be understood and were omitted.',
      diagnostic: {
        operation: 'load-instances',
        requestUrl: 'https://accounts.api.stage.zesty.io/v1/instances',
        issues: [{ path: '$.data[5].ZUID' }, { path: '$.data[6].ZUID' }],
      },
    });
    expect(JSON.stringify(list)).not.toContain('private-token');
  });

  it.each([
    [undefined, undefined],
    [{ totalResults: 'unknown' }, undefined],
    [{ totalResults: 1 }, undefined],
    [{ totalResults: 3 }, { returned: 1, total: 3 }],
  ])(
    'reports truncation only from a total above the records returned (%j)',
    async (_meta, truncated) => {
      const fake = respondWith({ _meta, data: [{ ZUID: '8-abc123' }] });
      const list = await run(zesty(fake).loadInstances('production', 'private-token'));
      expect(list.truncated).toEqual(truncated);
    },
  );
});

describe('rate limits and queueing', () => {
  it('honors a case-insensitive short Retry-After once, with backoff outside the active timeout', async () => {
    vi.useFakeTimers();
    const starts: number[] = [];
    const fake = fakeTransport(() => {
      starts.push(Date.now());
      return reply({}, 429, { 'Retry-After': '1' });
    });
    const result = Effect.runPromise(
      zesty(fake, { timeoutMs: 10 }).loadCollectionCatalog(instance, 'token').pipe(Effect.flip),
    );
    await vi.advanceTimersByTimeAsync(1_100);
    expect(await result).toMatchObject({ kind: 'rate-limit', diagnostic: { responseStatus: 429 } });
    expect(starts).toHaveLength(2);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(1_000);
  });

  it('resumes requests that waited behind a short Retry-After once it ends', async () => {
    vi.useFakeTimers();
    const fake = fakeTransport((_, attempt) =>
      attempt === 1 ? reply({}, 429, { 'Retry-After': '1' }) : reply(page([])),
    );
    const api = zesty(fake, {
      budget: createRequestBudget({
        takeSlot: memoryRequestSlots(),
        storage: memoryCooldownStorage(),
      }),
    });
    const results = Promise.all([
      Effect.runPromise(api.loadCollectionCatalog(instance, 'token').pipe(Effect.result)),
      Effect.runPromise(api.loadLanguages(instance, 'token').pipe(Effect.result)),
    ]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await results).map((result) => result._tag)).toEqual(['Success', 'Success']);
  });

  it.each([undefined, '60'])(
    'never replays a 429 with a long or missing hint (%s)',
    async (hint) => {
      const fake = fakeTransport(() => reply({}, 429, hint ? { 'retry-after': hint } : {}));
      const api = zesty(fake);
      const error = await failure(api.loadCollectionCatalog(instance, 'token'));
      expect(error).toMatchObject({ kind: 'rate-limit', diagnostic: { responseStatus: 429 } });
      expect(error.kind === 'rate-limit' && error.retryAt).toBeGreaterThan(Date.now());
      expect(await failure(api.loadCollectionCatalog(instance, 'token'))).toMatchObject({
        kind: 'rate-limit',
      });
      expect(fake.requests).toHaveLength(1);
    },
  );

  it('keeps the 429 diagnostic and the pause in memory when storage rejects its deadline', async () => {
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('storage denied');
      },
    };
    const fake = respondWith({}, 429);
    const api = zesty(fake, {
      budget: createRequestBudget({ takeSlot: memoryRequestSlots(), storage }),
    });
    const error = await failure(api.loadCollectionCatalog(instance, 'token'));
    expect(error).toMatchObject({ kind: 'rate-limit', diagnostic: { responseStatus: 429 } });
    expect(error.message).toContain('Keep this tab open');
    expect(await failure(api.loadCollectionCatalog(instance, 'token'))).toMatchObject({
      kind: 'rate-limit',
    });
    expect(fake.requests).toHaveLength(1);
  });

  it('queues lazy transports outside the request timeout and skips cancelled queued HTTP', async () => {
    const takeSlot = memoryRequestSlots(1);
    const release = await takeSlot(new AbortController().signal);
    const budget = createRequestBudget({ takeSlot, storage: memoryCooldownStorage() });
    const fake = respondWith({ data: [] });
    const api = zesty(fake, { budget, timeoutMs: 10 });
    const controller = new AbortController();
    const cancelled = Effect.runPromiseExit(api.loadCollectionCatalog(instance, 'token'), {
      signal: controller.signal,
    });
    const waiting = run(api.loadCollectionCatalog(instance, 'token'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fake.requests).toHaveLength(0);
    controller.abort();
    const exit = await cancelled;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
    release();
    expect((await waiting).collections).toEqual([]);
    expect(fake.requests).toHaveLength(1);
  });
});

describe('collections', () => {
  it('loads the collection catalog, grouping its types, and keeps valid records of a malformed one', async () => {
    const fake = respondWith({
      data: [
        { ZUID: '6-stories123', label: 'Stories', name: 'stories', type: 'pageset' },
        { ZUID: '6-blocks123', label: 'Hero blocks', name: 'hero_blocks', type: 'block' },
        { ZUID: '6-custom123', label: 'Custom', name: 'custom', type: 'future-kind' },
        { ZUID: 42, label: false, name: 'broken', type: null },
      ],
    });
    const catalog = await run(zesty(fake).loadCollectionCatalog(instance, 'private-token'));
    expect(
      catalog.collections.map((c) => [c.label, c.name, c.type, c.group, c.reference.modelZuid]),
    ).toEqual([
      ['Stories', 'stories', 'pageset', 'content', '6-stories123'],
      ['Hero blocks', 'hero_blocks', 'block', 'blocks', '6-blocks123'],
      ['Custom', 'custom', 'future-kind', 'other', '6-custom123'],
    ]);
    expect(catalog.collections.map((c) => c.reference.area)).toEqual([
      'content',
      'blocks',
      'other',
    ]);
    expect(fake.requests).toEqual([{ ...authenticatedGet, url: `${instancesApi}/content/models` }]);
    expect(catalog.incomplete).toBe(true);
    expect(catalog.warning).toMatchObject({
      kind: 'decoding',
      diagnostic: { operation: 'load-collection-catalog', responseStatus: 200 },
    });
    expect(catalog.warning?.diagnostic?.issues?.map((issue) => issue.path)).toEqual([
      '$.data[3].ZUID',
      '$.data[3].label',
      '$.data[3].type',
    ]);
    expect(JSON.stringify(catalog.warning)).not.toContain('private-token');
  });

  it('loads a collection schema and maps Zesty datatypes', async () => {
    const field = (name: string, datatype: string, extra = {}) => ({
      ZUID: `12-${name}00`,
      name,
      label: name,
      datatype,
      ...extra,
    });
    const fake = respondWith({
      data: [
        field('title', 'text', { required: true }),
        field('author', 'one-to-one', { relatedModelZUID: '6-author123' }),
        field('editor', 'one_to_one', { relatedModelZUID: '6-author123' }),
        field('featured', 'yes_no', { relatedModelZUID: null }),
        field('category', 'dropdown', {
          options: null,
          settings: { options: { news: 'News', guide: 'Guide' } },
        }),
      ],
    });
    const schema = await run(zesty(fake).loadCollectionSchema(reference, 'private-token'));
    const expected = (name: string, kind: string, datatype: string, extra = {}) => ({
      id: `12-${name}00`,
      name,
      label: name,
      kind,
      datatype,
      ...extra,
    });
    expect(schema.fields).toEqual([
      expected('title', 'text', 'text', { required: true }),
      expected('author', 'relationship', 'one-to-one', { relatedModelZuid: '6-author123' }),
      expected('editor', 'relationship', 'one_to_one', { relatedModelZuid: '6-author123' }),
      expected('featured', 'boolean', 'yes_no'),
      expected('category', 'text', 'dropdown', {
        options: [
          { value: 'news', label: 'News' },
          { value: 'guide', label: 'Guide' },
        ],
      }),
    ]);
    expect(fake.requests).toEqual([
      { ...authenticatedGet, url: `${instancesApi}/content/models/6-model123/fields?lang=en-US` },
    ]);
  });

  it('describes an unsupported schema shape in at most 20 issues, without response values', async () => {
    const wrongZuid = { ZUID: 'wrong', name: 'title', label: 'Title', datatype: 'text' };
    const wrongTypes = { ZUID: 1, name: 2, label: false, datatype: null, secret: 'private-value' };
    const fake = respondWith({
      data: [wrongZuid, ...Array.from({ length: 25 }, () => wrongTypes)],
    });
    const error = await failure(zesty(fake).loadCollectionSchema(reference, 'private-token'));
    expect(error).toMatchObject({
      kind: 'decoding',
      diagnostic: { operation: 'load-collection-schema', issuesOmitted: true },
    });
    expect(error.diagnostic?.issues).toHaveLength(20);
    expect(error.diagnostic?.issues?.slice(0, 3)).toEqual([
      { path: '$.data[0].ZUID', expected: 'string matching required format', received: 'string' },
      { path: '$.data[1].ZUID', expected: 'string', received: 'number' },
      { path: '$.data[1].name', expected: 'string', received: 'number' },
    ]);
    expect(JSON.stringify(error)).not.toMatch(/private-value|private-token/);
  });

  it('lists active languages, the default first, then by name', async () => {
    const fake = respondWith({
      data: [
        { ID: 3, code: 'fr-FR', name: 'French (France)', active: true, default: false },
        { ID: 4, code: 'es-ES', name: 'Spanish (Spain)', active: false, default: false },
        { ID: 2, code: 'cs', name: '', active: true, default: false },
        { ID: 1, code: 'en-US', name: 'English (US)', active: true, default: true },
        { ID: 5, code: '', name: 'Broken', active: true },
      ],
    });
    expect(await run(zesty(fake).loadLanguages(instance, 'private-token'))).toEqual([
      { code: 'en-US', name: 'English (US)', isDefault: true },
      { code: 'cs', name: 'cs', isDefault: false },
      { code: 'fr-FR', name: 'French (France)', isDefault: false },
    ]);
    expect(fake.requests).toEqual([
      { ...authenticatedGet, url: `${instancesApi}/env/langs?type=active` },
    ]);
  });
});

describe('collection snapshots', () => {
  it('loads all published pages, confirms their end against latest content, and normalizes once', async () => {
    const fake = fakeTransport((request) => {
      const pages = [fixtureCollectionPage, page([rawItem('7-000000-cccccc', 'Third story')])];
      return reply(pages[pageNumber(request) - 1] ?? page([]));
    });
    const snapshot = await loadSnapshot(fake, { pageSize: 2 }, { ...latest, state: 'published' });
    expect(snapshot.items.map((item) => item.id)).toEqual([
      '7-000000-aaaaaa',
      '7-000000-bbbbbb',
      '7-000000-cccccc',
    ]);
    expect(snapshot.itemsById.get('7-000000-cccccc')?.fields.title).toBe('Third story');
    expect(snapshot.partial).toBe(false);
    expect(fake.requests.map((request) => new URL(request.url).search)).toEqual([
      ...[1, 2, 3, 4].map((n) => `?lang=en-US&limit=2&page=${n}&_active=true`),
      '?lang=en-US&limit=2&page=3',
    ]);
  });

  it('normalizes the documented content item response in the requested language', async () => {
    const item = {
      data: { title: 'Documented response', featured: true },
      meta: {
        ZUID: '7-documented-item',
        contentModelZUID: '6-model123',
        createdAt: '2026-01-03T12:00:00.000Z',
        updatedAt: '2026-02-03T12:00:00.000Z',
        version: 3,
        workflowStatus: 'ready',
      },
      siblings: {},
      web: { path: '/documented-response/' },
    };
    const fake = fakeTransport((request) => reply(page(pageNumber(request) === 1 ? [item] : [])));
    const snapshot = await loadSnapshot(fake, {}, { state: 'latest', language: 'de-DE' });
    expect(snapshot.items).toEqual([
      {
        id: '7-documented-item',
        fields: { title: 'Documented response', featured: true },
        metadata: {
          contentModelZUID: '6-model123',
          created: '2026-01-03T12:00:00.000Z',
          modified: '2026-02-03T12:00:00.000Z',
          version: 3,
          workflowStatus: 'ready',
        },
        raw: item,
      },
    ]);
    expect(new URL(fake.requests[0]!.url).searchParams.get('lang')).toBe('de-DE');
    expect(snapshot).toMatchObject({
      language: 'de-DE',
      id: 'snapshot-8-abc123-6-model123-latest-de-DE',
    });
  });

  it.each<{
    loads: string;
    pages: number[];
    latestPages?: number[];
    state?: ContentScope['state'];
    limit?: number;
    items: number;
    partial?: boolean;
    requests?: number;
  }>([
    { loads: 'every full page', pages: [2, 2, 2, 2, 2], items: 10, partial: false },
    {
      loads: 'past a short page, as only an empty one ends',
      pages: [2, 1, 2],
      state: 'published',
      items: 5,
    },
    { loads: 'a small collection with one extra request', pages: [1], items: 1, requests: 2 },
    {
      loads: 'past an empty published page while latest content continues',
      pages: [2, 0, 2],
      latestPages: [2, 2, 2],
      state: 'published',
      items: 4,
    },
    { loads: 'up to the limit, finding no more', pages: [2, 2], limit: 4, items: 4 },
    { loads: 'up to the limit, finding more', pages: [2, 2, 1], limit: 4, items: 4, partial: true },
  ])('loads $loads', async ({ pages, latestPages, state = 'latest', limit, ...expected }) => {
    const fake = pagedTransport(pages, latestPages);
    const snapshot = await loadSnapshot(fake, { pageSize: 2 }, { ...latest, state }, limit);
    expect(snapshot.items).toHaveLength(expected.items);
    expect(snapshot.partial).toBe(expected.partial ?? false);
    if (expected.requests) expect(fake.requests).toHaveLength(expected.requests);
  });

  // Content saved while pages load moves items, so Zesty can return one on two pages.
  it('keeps one copy of an item that two pages return', async () => {
    const pages = [
      ['7-one-000000', '7-two-000000'],
      ['7-two-000000', '7-three-0000'],
    ];
    const fake = fakeTransport((request) =>
      reply(page((pages[pageNumber(request) - 1] ?? []).map((id) => rawItem(id, id)))),
    );
    const snapshot = await loadSnapshot(fake, { pageSize: 2 });
    expect(snapshot.items.map((item) => item.id)).toEqual([
      '7-one-000000',
      '7-two-000000',
      '7-three-0000',
    ]);
  });

  it('stops at the collection limit and marks the snapshot partial', async () => {
    const fake = pagedTransport([5]);
    const snapshot = await loadSnapshot(fake, { collectionLimit: 3, pageSize: 5 });
    expect(snapshot.items).toHaveLength(3);
    expect(snapshot.partial).toBe(true);
    expect(fake.requests).toHaveLength(1);
  });

  it('keeps the page size on the last page, so its offset stays right', async () => {
    const fake = pagedTransport([2, 2]);
    const snapshot = await loadSnapshot(fake, { pageSize: 2 }, latest, 3);
    expect(snapshot.items).toHaveLength(3);
    expect(snapshot.partial).toBe(true);
    expect(fake.requests.map((request) => new URL(request.url).search)).toEqual([
      '?lang=en-US&limit=2&page=1',
      '?lang=en-US&limit=2&page=2',
    ]);
  });

  it('shares two page requests between collections that load together', async () => {
    const { seen, hold } = concurrency();
    const fake = fakeTransport((request) =>
      hold(pageNumber(request) <= 3 ? fixtureCollectionPage : page([]), 2),
    );
    const load = zesty(fake, { pageSize: 2, budget: admitAll }).loadCollectionSnapshot(
      reference,
      latest,
      'private-token',
    );
    await Effect.runPromise(Effect.all([load, load], { concurrency: 2 }));
    expect(seen.peak).toBe(2);
  });

  it('loads later pages in parallel, keeps their order and reports progress', async () => {
    const total = 11;
    const { seen, hold } = concurrency();
    const fake = fakeTransport((request) => {
      const first = (pageNumber(request) - 1) * 2;
      const indexes = [first, first + 1].filter((index) => index < total);
      const items = indexes.map((i) => rawItem(`7-order-${String(i).padStart(6, '0')}`, `${i}`));
      // Later pages finish first, so the result's order can't come from arrival order.
      return hold(page(items), (total - pageNumber(request)) * 2);
    });
    const progress: { readonly loaded: number }[] = [];
    const snapshot = await run(
      zesty(fake, { pageSize: 2, budget: admitAll }).loadCollectionSnapshot(
        reference,
        latest,
        'private-token',
        undefined,
        (update) => progress.push(update),
      ),
    );
    expect(snapshot.items.map((item) => item.fields.title)).toEqual(
      Array.from({ length: total }, (_, index) => `${index}`),
    );
    expect(snapshot.partial).toBe(false);
    expect(seen.peak).toBe(2);
    expect(progress[0]).toEqual({ loaded: 2 });
    expect(progress.at(-1)).toEqual({ loaded: total });
  });

  it('retries transient failures but not permission errors', async () => {
    const transient = fakeTransport((request, attempt) =>
      attempt === 1
        ? Effect.fail({ kind: 'network' as const })
        : reply(pageNumber(request) === 1 ? fixtureCollectionPage : page([])),
    );
    expect((await loadSnapshot(transient, { retryDelaysMs: [0] })).items).toHaveLength(2);
    expect(transient.requests).toHaveLength(3);

    const forbidden = respondWith({ error: 'forbidden' }, 403);
    const api = zesty(forbidden, { retryDelaysMs: [0, 0] });
    expect(
      await failure(api.loadCollectionSnapshot(reference, latest, 'private-token')),
    ).toMatchObject({
      kind: 'permission',
      diagnostic: { operation: 'load-collection-items', responseStatus: 403 },
    });
    expect(forbidden.requests).toHaveLength(1);
  });

  it('times out and remains interruptible', async () => {
    const fake = fakeTransport(() => Effect.never);
    const load = (options: ZestyApiOptions) =>
      zesty(fake, options).loadCollectionSnapshot(reference, latest, 'private-token');
    expect((await failure(load({ collectionPageTimeoutMs: 5 }))).kind).toBe('timeout');
    const fiber = Effect.runFork(load({ timeoutMs: 60_000 }));
    await Effect.runPromise(Fiber.interrupt(fiber));
    const exit = await Effect.runPromise(Fiber.await(fiber));
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
  });
});

describe('item history and users', () => {
  it('loads complete content item versions with save metadata', async () => {
    const rawVersion = {
      data: { title: 'Earlier title' },
      meta: {
        ZUID: '7-documented-item',
        createdAt: '2026-01-03T12:00:00.000Z',
        updatedAt: '2026-02-03T12:00:00.000Z',
        version: 2,
      },
      web: {
        versionZUID: '9-version-two',
        createdAt: '2026-02-03T12:00:00.000Z',
        createdByUserZUID: '5-author-one',
      },
    };
    const fake = respondWith({ data: [rawVersion] });
    expect(await run(zesty(fake).loadItemVersions(itemReference, 'private-token'))).toEqual([
      {
        number: 2,
        savedAt: '2026-02-03T12:00:00.000Z',
        authorZuid: '5-author-one',
        item: {
          id: '7-documented-item',
          fields: { title: 'Earlier title' },
          metadata: {
            created: '2026-01-03T12:00:00.000Z',
            modified: '2026-02-03T12:00:00.000Z',
            version: 2,
          },
          raw: rawVersion,
        },
      },
    ]);
    expect(fake.requests).toEqual([
      {
        ...authenticatedGet,
        url: `${instancesApi}/content/models/6-model123/items/7-documented-item/versions`,
      },
    ]);
  });

  it('loads publishing records used for current and scheduled version statuses', async () => {
    const record = (version: number, publishAt: string, _active: boolean) => ({
      ZUID: `25-publishing-${version}`,
      version,
      versionZUID: `9-version-${version}`,
      publishAt,
      unpublishAt: null,
      _active,
    });
    const fake = respondWith({
      data: [
        record(2, '2026-02-03T12:00:00.000Z', true),
        record(3, '2026-10-03T12:00:00.000Z', false),
      ],
    });
    expect(await run(zesty(fake).loadItemPublishings(itemReference, 'private-token'))).toEqual([
      { version: 2, publishAt: '2026-02-03T12:00:00.000Z', active: true },
      { version: 3, publishAt: '2026-10-03T12:00:00.000Z', active: false },
    ]);
    expect(fake.requests[0]?.url).toBe(
      `${instancesApi}/content/models/6-model123/items/7-documented-item/publishings`,
    );
  });

  it('reads every page of bulk model publishings until a short page', async () => {
    const record = (item: string, page: number) => ({
      ZUID: `18-${item}-${page}`,
      itemZUID: `7-${item}`,
      version: page,
      versionZUID: `9-${item}`,
      publishAt: '2026-02-03T12:00:00Z',
      unpublishAt: page === 1 ? '2026-03-03T12:00:00Z' : null,
      publishedByUserZUID: '5-publisher',
      message: null,
    });
    const fake = fakeTransport((request) => {
      const limit = Number(new URL(request.url).searchParams.get('limit'));
      // A full first page, one of whose records was never live, then a short page.
      const data =
        pageNumber(request) === 1
          ? Array.from({ length: limit }, (_, index) =>
              index === limit - 1
                ? { ...record('never-live', 1), publishAt: null }
                : record(`full-${index}`, 1),
            )
          : [record('last-one', 2)];
      return reply({ data });
    });
    const records = await run(zesty(fake).loadModelPublishings(reference, 'private-token'));
    expect(records).toHaveLength(10_000);
    expect(records[0]).toEqual({
      itemZuid: '7-full-0',
      version: 1,
      publishAt: '2026-02-03T12:00:00Z',
      unpublishAt: '2026-03-03T12:00:00Z',
    });
    expect(records.at(-1)).toEqual({
      itemZuid: '7-last-one',
      version: 2,
      publishAt: '2026-02-03T12:00:00Z',
    });
    expect(fake.requests.map((request) => request.url)).toEqual(
      [1, 2].map(
        (n) => `${instancesApi}/content/models/6-model123/items/publishings?limit=10000&page=${n}`,
      ),
    );
  });

  it('loads instance users from the deployment-specific Accounts API', async () => {
    const user = (ZUID: string, firstName: string) => ({
      ZUID,
      firstName,
      lastName: 'Ng',
      email: `${firstName}@example.test`,
    });
    const fake = respondWith({ data: [user('5-author-one', 'Casey'), user('55-service', 'Bot')] });
    expect(await run(zesty(fake).loadInstanceUsers(instance, 'private-token'))).toEqual([
      { id: '5-author-one', firstName: 'Casey', lastName: 'Ng', email: 'Casey@example.test' },
      { id: '55-service', firstName: 'Bot', lastName: 'Ng', email: 'Bot@example.test' },
    ]);
    expect(fake.requests[0]?.url).toBe('https://accounts.api.zesty.io/v1/instances/8-abc123/users');
  });
});

describe('code and WebEngine', () => {
  it('finds the preview host of latest code from the instance hash', async () => {
    const fake = respondWith({ data: { randomHashID: 'h4sh', name: 'Fixture' } });
    expect(
      await run(zesty(fake).loadWebEngineBaseUrls(instance, 'latest', 'private-token')),
    ).toEqual(['https://h4sh-dev.webengine.zesty.io']);
    expect(fake.requests.map((request) => request.url)).toEqual([
      'https://accounts.api.zesty.io/v1/instances/8-abc123',
    ]);
  });

  it('lists live domains of published code, preferring the newest customer domain', async () => {
    const fake = respondWith({
      data: [
        { domain: 'abc.zesty.dev', branch: 'live', updatedAt: '2026-09-01T00:00:00Z' },
        { domain: 'preview.example.com', branch: 'dev', updatedAt: '2026-09-03' },
        { domain: 'stage.example.com', branch: 'stage', updatedAt: '2026-09-03' },
        { domain: 'www.example.com', branch: 'live', updatedAt: '2026-08-01T00:00:00Z' },
        { domain: 'example.com/path', branch: 'live', updatedAt: '2026-09-02' },
      ],
    });
    expect(
      await run(zesty(fake).loadWebEngineBaseUrls(instance, 'published', 'private-token')),
    ).toEqual(['https://www.example.com', 'https://abc.zesty.dev']);
    expect(fake.requests[0]?.url).toBe(
      'https://accounts.api.zesty.io/v1/instances/8-abc123/domains',
    );
  });

  // Observed on production instances: the password locks the preview unless preview_lock is "0".
  it.each([
    ['a password without preview_lock', [{ key: 'preview_lock_password', value: 'pw' }], 'pw'],
    [
      'a password with preview_lock off',
      [
        { key: 'preview_lock', value: '0' },
        { key: 'preview_lock_password', value: 'pw' },
      ],
      undefined,
    ],
    ['an empty password', [{ key: 'preview_lock_password', value: '' }], undefined],
    ['no password setting', [{ key: 'x_frame_options', value: null }], undefined],
  ])('reads the preview lock of %s from the instance settings', async (_, data, password) => {
    const fake = respondWith({ data });
    expect(await run(zesty(fake).loadPreviewLock(instance, 'private-token'))).toEqual(
      password ? { kind: 'password', password } : { kind: 'off' },
    );
    expect(fake.requests).toEqual([{ ...authenticatedGet, url: `${instancesApi}/env/settings` }]);
  });

  it('loads code files for the requested code state and keeps unknown file types', async () => {
    const endpoint = { fileName: '/data/a.json', type: 'ajax-json', code: '[]', version: 7 };
    const template = { fileName: 'articles', type: 'templateset', version: 2 };
    const future = { fileName: 'loader', type: 'future-kind', code: '', version: 1 };
    const fake = respondWith({
      data: [
        {
          ...endpoint,
          ZUID: '11-endpoint1',
          updatedAt: '2026-08-25T20:07:48Z',
          contentModelZUID: null,
        },
        { ...template, ZUID: '11-template1', code: null, contentModelZUID: '6-articles123' },
        { ...future, ZUID: '11-future123', contentModelZUID: 'not-a-model' },
      ],
    });
    const list = await run(zesty(fake).loadCodeFiles(instance, 'published', 'private-token'));
    expect(fake.requests).toEqual([
      { ...authenticatedGet, url: `${instancesApi}/web/views?status=live` },
    ]);
    expect(list).toEqual({
      state: 'published',
      incomplete: false,
      files: [
        { ...endpoint, id: '11-endpoint1', updatedAt: '2026-08-25T20:07:48Z' },
        { ...template, id: '11-template1', code: '', contentModelZuid: '6-articles123' },
        { ...future, id: '11-future123' },
      ],
    });
  });

  it('omits unreadable code file records without exposing their source', async () => {
    const file = { ZUID: '11-endpoint123', fileName: '/ok.json', type: 'ajax-json', code: '' };
    const fake = respondWith({
      data: [
        { ...file, version: 1 },
        { ...file, ZUID: '11-broken1234', code: 'SECRET', version: '2' },
      ],
    });
    const list = await run(zesty(fake).loadCodeFiles(instance, 'latest', 'private-token'));
    expect(fake.requests[0]?.url).toBe(`${instancesApi}/web/views?status=dev`);
    expect(list.files.map((entry) => entry.id)).toEqual(['11-endpoint123']);
    expect(list.incomplete).toBe(true);
    expect(list.warning).toMatchObject({
      kind: 'decoding',
      diagnostic: {
        operation: 'load-code-files',
        issues: [{ path: '$.data[1].version', expected: 'number', received: 'string' }],
      },
    });
    expect(JSON.stringify(list.warning)).not.toContain('SECRET');
  });

  it('loads saved versions of a code file newest first, with their authors and total', async () => {
    const fake = respondWith({
      data: [
        { version: 1, code: null, status: 'dev', createdAt: '2026-09-01T10:00:00Z' },
        {
          version: 2,
          code: '{{$a = 1}}',
          status: 'dev',
          createdAt: '2026-09-02T10:00:00Z',
          createdByUserZUID: '5-author-one',
        },
        { version: 3, code: '{{$a = 2}}', status: 'dev', createdByUserZUID: 'stale value' },
      ],
    });
    const load = (fake: Fake) =>
      run(zesty(fake).loadCodeFileVersions(instance, '11-endpoint123', 'private-token'));
    const list = await load(fake);
    expect(fake.requests[0]?.url).toBe(
      `${instancesApi}/web/views/11-endpoint123/versions?limit=1000`,
    );
    expect(list.total).toBe(3);
    expect(list.versions).toEqual([
      { number: 3, code: '{{$a = 2}}' },
      {
        number: 2,
        code: '{{$a = 1}}',
        savedAt: '2026-09-02T10:00:00Z',
        authorZuid: '5-author-one',
      },
      { number: 1, code: '', savedAt: '2026-09-01T10:00:00Z' },
    ]);
    // Zesty may hold more versions than it returned.
    const beyond = respondWith({
      data: [{ version: 1200, code: '', status: 'dev' }],
      _meta: { totalResults: 1200, limit: 1000 },
    });
    expect((await load(beyond)).total).toBe(1200);
  });
});

describe('failures', () => {
  type Load = (api: ZestyApi) => Effect.Effect<unknown, ExplorerError>;
  const codeFileVersions: Load = (api) =>
    api.loadCodeFileVersions(instance, '11-endpoint123', 'private-token');
  const snapshot: Load = (api) => api.loadCollectionSnapshot(reference, latest, 'private-token');

  it.each<[string, Load, number, unknown, object]>([
    [
      'code file versions',
      codeFileVersions,
      403,
      {},
      {
        kind: 'permission',
        message: 'Your Zesty session cannot read the saved versions of this code file.',
        diagnostic: { operation: 'load-code-file-versions', responseStatus: 403 },
      },
    ],
    [
      'code file versions',
      codeFileVersions,
      404,
      {},
      {
        kind: 'missing-resource',
        message: 'Zesty did not find this code file. It may have been deleted.',
      },
    ],
    [
      'code files',
      (api) => api.loadCodeFiles(instance, 'latest', 'private-token'),
      403,
      {},
      {
        kind: 'permission',
        message: 'Your Zesty session cannot read code files in this instance.',
        diagnostic: { operation: 'load-code-files', responseStatus: 403 },
      },
    ],
    ['a snapshot', snapshot, 401, {}, { kind: 'authentication' }],
    ['a snapshot', snapshot, 200, { data: 'wrong' }, { kind: 'decoding' }],
    [
      'languages',
      (api) => api.loadLanguages(instance, 'private-token'),
      200,
      { data: 'wrong' },
      { kind: 'decoding', diagnostic: { operation: 'load-languages', responseStatus: 200 } },
    ],
    [
      'a preview host from a hash that is not a bare host label',
      (api) => api.loadWebEngineBaseUrls(instance, 'latest', 'private-token'),
      200,
      { data: { randomHashID: 'evil.example/' } },
      { kind: 'decoding', diagnostic: { operation: 'load-instance-details' } },
    ],
    [
      'bulk publishings',
      (api) => api.loadModelPublishings(reference, 'private-token'),
      200,
      { data: [{ itemZUID: 'not-an-item', version: 1 }] },
      { message: 'Zesty returned model publishings in an unsupported shape.' },
    ],
  ])(
    'describes a failure to load %s (%i) without the token',
    async (_, load, status, body, expected) => {
      const error = await failure(load(zesty(respondWith(body, status))));
      expect(error).toMatchObject(expected);
      expect(JSON.stringify(error)).not.toContain('private-token');
    },
  );
});
