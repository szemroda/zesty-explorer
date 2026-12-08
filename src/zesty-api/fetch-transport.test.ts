import { Effect } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseInstanceReference } from '../collection-reference';
import { memoryCooldownStorage, memoryRequestSlots } from '../test/request-budget';
import { fetchZestyTransport } from './fetch-transport';
import { createRequestBudget } from './request-budget';
import { createZestyApi } from './zesty-api';

afterEach(() => vi.unstubAllGlobals());

describe('authenticated HTTP rate limits', () => {
  it.each(['stalled', 'broken'] as const)(
    'handles a 429 before reading its %s body, closes HTTP and keeps the cooldown',
    async (bodyState) => {
      const parsed = parseInstanceReference('https://8-abc123.manager.zesty.io/');
      if (!parsed.ok) throw new Error('Test instance must parse');
      const signals: AbortSignal[] = [];
      vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
        signals.push(init.signal!);
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            if (bodyState === 'broken') controller.error(new Error('body failed'));
          },
        });
        return Promise.resolve(
          new Response(stream, { status: 429, headers: { 'retry-after': '60' } }),
        );
      });
      const budget = createRequestBudget({
        takeSlot: memoryRequestSlots(1),
        storage: memoryCooldownStorage(),
        intervalMs: 0,
      });
      const api = createZestyApi(fetchZestyTransport, {
        budget,
        timeoutMs: 100,
        retryDelaysMs: [0, 0, 0],
      });
      const load = () =>
        Effect.runPromise(api.loadCollectionCatalog(parsed.value, 'token').pipe(Effect.flip));

      expect(await load()).toMatchObject({
        kind: 'rate-limit',
        diagnostic: { responseStatus: 429 },
      });
      expect(signals.map((signal) => signal.aborted)).toEqual([true]);
      expect(await load()).toMatchObject({ kind: 'rate-limit' });
      expect(signals).toHaveLength(1);
      expect(await Effect.runPromise(budget.run('accounts', () => Effect.succeed('freed')))).toBe(
        'freed',
      );
    },
  );
});
