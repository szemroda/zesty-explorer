import { Cause, Effect, Exit } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryCooldownStorage, memoryRequestSlots } from '../test/request-budget';
import {
  createRequestBudget,
  retryAfterMs,
  withRequestPriority,
  type BackgroundStanding,
  type RequestBudget,
} from './request-budget';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type BudgetOptions = Parameters<typeof createRequestBudget>[0];

function budgetWith(options: Partial<BudgetOptions> = {}) {
  return createRequestBudget({
    takeSlot: memoryRequestSlots(),
    storage: memoryCooldownStorage(),
    ...options,
  });
}

// A budget whose only slot is held until `release`, so queued work then starts in priority order.
async function heldBudget() {
  vi.useFakeTimers();
  const takeSlot = memoryRequestSlots(1);
  const release = await takeSlot(new AbortController().signal);
  return { budget: budgetWith({ takeSlot, intervalMs: 0, dispatchWindowMs: 10 }), release };
}

// Queues work that records its name in `order` when it starts.
function queue(
  budget: RequestBudget,
  order: string[],
  name: string,
  standing?: () => BackgroundStanding,
) {
  const work = budget.run('instances', () => Effect.sync(() => void order.push(name)));
  return Effect.runPromiseExit(
    standing ? work.pipe(withRequestPriority({ kind: 'background', standing })) : work,
  );
}

const needed = (rank: number) => () => ({ kind: 'needed', rank }) as const;

// Starts `count` two-second requests per budget and records when each starts and the peak load.
async function loadTogether(budgets: readonly RequestBudget[], count: number) {
  vi.useFakeTimers();
  const starts = budgets.map((): number[] => []);
  let active = 0;
  let peak = 0;
  const work = budgets.flatMap((budget, tab) =>
    Array.from({ length: count }, (_, index) =>
      Effect.runPromise(
        budget.run(index % 2 ? 'accounts' : 'instances', () =>
          Effect.sync(() => {
            starts[tab]!.push(Date.now());
            peak = Math.max(peak, ++active);
          }).pipe(
            Effect.andThen(Effect.sleep(2_000)),
            Effect.ensuring(Effect.sync(() => active--)),
          ),
        ),
      ),
    ),
  );
  await vi.advanceTimersByTimeAsync(5_000);
  await Promise.all(work);
  return { starts, peak, active };
}

// A promise the test resolves when it chooses.
function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

const spacedBy100 = (times: readonly number[]) =>
  times.slice(1).every((start, index) => start - times[index]! >= 100);

describe('per-tab request admission', () => {
  it('paces all services within a tab and releases their active slots', async () => {
    const { starts, peak, active } = await loadTogether([budgetWith()], 8);
    const [times] = starts as [number[]];
    expect(times).toHaveLength(8);
    expect(times.slice(0, 4).map((start) => start - times[0]!)).toEqual([0, 150, 300, 450]);
    expect(spacedBy100(times)).toBe(true);
    expect(peak).toBe(4);
    expect(active).toBe(0);
  });

  it('shares only active slots between tabs, with independent start schedules', async () => {
    const takeSlot = memoryRequestSlots();
    const tabs = [budgetWith({ takeSlot }), budgetWith({ takeSlot })];
    const { starts, peak } = await loadTogether(tabs, 4);
    expect(starts.map((times) => times.length)).toEqual([4, 4]);
    expect(starts[0]![0]).toBe(starts[1]![0]);
    expect(starts.every(spacedBy100)).toBe(true);
    expect(peak).toBe(4);
  });

  it('gives foreground work priority and admits background work after eight foreground starts', async () => {
    const { budget, release } = await heldBudget();
    const order: string[] = [];
    const work = [
      queue(budget, order, 'badge', needed(0)),
      ...Array.from({ length: 10 }, (_, index) => queue(budget, order, `open-${index}`)),
    ];
    release();
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all(work);
    expect(order).toEqual([
      ...Array.from({ length: 8 }, (_, index) => `open-${index}`),
      'badge',
      'open-8',
      'open-9',
    ]);
  });

  it('starts the newest background group first, in request order within each group', async () => {
    const { budget, release } = await heldBudget();
    const order: string[] = [];
    const work = (
      [
        ['root-1', 1],
        ['root-2', 1],
        ['nested-1', 2],
        ['nested-2', 2],
        ['root-3', 1],
      ] as const
    ).map(([name, group]) => queue(budget, order, name, needed(group)));
    release();
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all(work);
    expect(order).toEqual(['nested-1', 'nested-2', 'root-1', 'root-2', 'root-3']);
  });

  it('starts needed work before prefetch work, and holds prefetch work while the page is hidden', async () => {
    const { budget, release } = await heldBudget();
    let hidden = true;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
      hidden ? 'hidden' : 'visible',
    );
    const order: string[] = [];
    const work = (
      [
        ['off-screen-old', 'prefetch', 9],
        ['on-screen', 'needed', 1],
        ['off-screen', 'prefetch', 1],
      ] as const
    ).map(([name, kind, rank]) => queue(budget, order, name, () => ({ kind, rank })));
    release();
    await vi.advanceTimersByTimeAsync(200);
    expect(order).toEqual(['on-screen']);

    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all(work);
    expect(order).toEqual(['on-screen', 'off-screen-old', 'off-screen']);
  });

  it('drops queued work no one needs any more without sending it', async () => {
    const { budget, release } = await heldBudget();
    const sent: string[] = [];
    let collapsed = false;
    const nested = queue(budget, sent, 'nested', () =>
      collapsed ? { kind: 'dropped' } : { kind: 'needed', rank: 0 },
    );
    const root = queue(budget, sent, 'root', needed(0));
    collapsed = true;
    release();
    await vi.advanceTimersByTimeAsync(200);

    expect(await nested).toEqual(
      Exit.fail({
        kind: 'cancelled',
        message: 'The request was no longer needed, so it was not sent.',
      }),
    );
    expect(Exit.isSuccess(await root)).toBe(true);
    expect(sent).toEqual(['root']);
  });

  it('finishes a load that already sent one of its requests, even when it is dropped', async () => {
    const budget = budgetWith({ takeSlot: memoryRequestSlots(1), intervalMs: 0 });
    const sent: string[] = [];
    let collapsed = false;
    const versions = deferred();
    const request = (name: string, answered: Promise<void>) =>
      budget.run('instances', () =>
        Effect.promise(async () => {
          sent.push(name);
          await answered;
          return name;
        }),
      );
    // One row's versions and publishings, queued together under one priority.
    const row = Effect.runPromise(
      Effect.all(
        [request('versions', versions.promise), request('publishings', Promise.resolve())],
        {
          concurrency: 2,
        },
      ).pipe(
        withRequestPriority({
          kind: 'background',
          standing: () => (collapsed ? { kind: 'dropped' } : { kind: 'needed', rank: 0 }),
        }),
      ),
    );
    await vi.waitFor(() => expect(sent).toEqual(['versions']));
    collapsed = true;
    versions.resolve();

    expect(await row).toEqual(['versions', 'publishings']);
  });

  it('never executes cancelled queued work and releases active work on interruption', async () => {
    const budget = budgetWith({ takeSlot: memoryRequestSlots(1), intervalMs: 0 });
    const sent: string[] = [];
    const activeController = new AbortController();
    const active = Effect.runPromiseExit(
      budget.run('instances', () =>
        Effect.sync(() => sent.push('active')).pipe(Effect.andThen(Effect.never)),
      ),
      { signal: activeController.signal },
    );
    await vi.waitFor(() => expect(sent).toEqual(['active']));
    const queuedController = new AbortController();
    const queued = Effect.runPromiseExit(
      budget.run('instances', () => Effect.sync(() => sent.push('queued'))),
      { signal: queuedController.signal },
    );
    queuedController.abort();
    activeController.abort();
    for (const exit of [await queued, await active]) {
      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
    }
    await Effect.runPromise(budget.run('accounts', () => Effect.sync(() => sent.push('next'))));
    expect(sent).toEqual(['active', 'next']);
  });

  it('rejects paused queued work promptly, even while it waits for a shared slot', async () => {
    const budget = budgetWith({ takeSlot: memoryRequestSlots(1), intervalMs: 0 });
    const responseReady = deferred();
    const sent: string[] = [];
    const response = Effect.runPromise(
      budget.run('instances', (rateLimited) =>
        Effect.sync(() => sent.push('limited')).pipe(
          Effect.andThen(Effect.promise(() => responseReady.promise)),
          Effect.andThen(rateLimited(60_000)),
        ),
      ),
    );
    await vi.waitFor(() => expect(sent).toEqual(['limited']));
    const attempt = () => Effect.sync(() => sent.push('paused'));
    const queued = Effect.runPromise(budget.run('instances', attempt).pipe(Effect.flip));
    responseReady.resolve();
    const retryAt = await response;
    expect(await queued).toMatchObject({ kind: 'rate-limit', retryAt });
    expect(
      await Effect.runPromise(budget.run('instances', attempt).pipe(Effect.flip)),
    ).toMatchObject({ kind: 'rate-limit', retryAt });
    await Effect.runPromise(budget.run('accounts', () => Effect.sync(() => sent.push('other'))));
    expect(sent).toEqual(['limited', 'other']);
  });

  it('restores only cooldown deadlines on reload while another tab stays independent', async () => {
    const storage = memoryCooldownStorage();
    const takeSlot = memoryRequestSlots();
    const retryAt = await Effect.runPromise(
      budgetWith({ takeSlot, storage }).run('instances', (rateLimited) => rateLimited(60_000)),
    );
    expect(JSON.parse(storage.getItem('zesty-request-cooldowns') ?? 'null')).toEqual({
      instances: retryAt,
      accounts: 0,
      webengine: 0,
    });
    const load = (budget: RequestBudget) =>
      Effect.runPromise(
        budget.run('instances', () => Effect.succeed('loaded')).pipe(Effect.result),
      );
    expect(await load(budgetWith({ takeSlot, storage }))).toMatchObject({
      _tag: 'Failure',
      failure: { kind: 'rate-limit', retryAt },
    });
    expect(await load(budgetWith({ takeSlot }))).toMatchObject({
      _tag: 'Success',
      success: 'loaded',
    });
  });

  it('keeps the live cooldown when sessionStorage cannot save it', async () => {
    const budget = budgetWith({
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('storage denied');
        },
      },
    });
    const failure = await Effect.runPromise(
      budget.run('instances', (rateLimited) => rateLimited(60_000)).pipe(Effect.flip),
    );
    expect(failure.kind).toBe('rate-limit');
    expect(failure.message).toContain('Keep this tab open');
    expect(
      await Effect.runPromise(budget.run('instances', () => Effect.void).pipe(Effect.flip)),
    ).toMatchObject({ kind: 'rate-limit' });
    expect(await Effect.runPromise(budget.run('accounts', () => Effect.succeed('ok')))).toBe('ok');
  });

  it('never shortens a cooldown and uses the documented WebEngine ban when the header is hidden', async () => {
    const before = Date.now();
    const retryAt = await Effect.runPromise(
      budgetWith().run('webengine', (rateLimited) =>
        Effect.all({ long: rateLimited(undefined), short: rateLimited(1_000) }),
      ),
    );
    expect(retryAt.long).toBeGreaterThanOrEqual(before + 30 * 60_000);
    expect(retryAt.short).toBe(retryAt.long);
  });

  it.each([
    ['stored cooldowns are not JSON', { storage: storedCooldowns('not JSON') }],
    [
      'stored cooldowns are negative',
      { storage: storedCooldowns('{"instances":-1,"accounts":0,"webengine":0}') },
    ],
    [
      'the browser cannot acquire a slot',
      { takeSlot: () => Promise.reject(new Error('Web Locks unavailable')) },
    ],
  ])('fails without HTTP when %s', async (_, options: Partial<BudgetOptions>) => {
    const sent: string[] = [];
    const attempt = () => Effect.sync(() => sent.push('request'));
    expect(
      await Effect.runPromise(budgetWith(options).run('instances', attempt).pipe(Effect.flip)),
    ).toMatchObject({ kind: 'request-budget' });
    expect(sent).toEqual([]);
  });
});

function storedCooldowns(saved: string) {
  const storage = memoryCooldownStorage();
  storage.setItem('zesty-request-cooldowns', saved);
  return storage;
}

describe('Retry-After', () => {
  it('accepts seconds and HTTP dates, clamps past dates, and rejects invalid headers', () => {
    const now = Date.parse('Fri, 09 Oct 2026 12:00:00 GMT');
    expect(retryAfterMs(' 15 ', now)).toBe(15_000);
    expect(retryAfterMs('Fri, 09 Oct 2026 12:00:03 GMT', now)).toBe(3_000);
    expect(retryAfterMs('Fri, 09 Oct 2026 11:59:00 GMT', now)).toBe(0);
    for (const value of [undefined, '', '-1', '1.5', 'Infinity', 'tomorrow', '2026-10-09'])
      expect(retryAfterMs(value, now)).toBeUndefined();
  });
});
