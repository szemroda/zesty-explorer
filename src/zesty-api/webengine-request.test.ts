import { Effect, Exit } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  immediateRequestBudget,
  memoryCooldownStorage,
  memoryRequestSlots,
} from '../test/request-budget';
import { createRequestBudget, type RequestBudget } from './request-budget';
import { requestEndpoint, type EndpointRequestOptions } from './webengine-request';

afterEach(() => vi.unstubAllGlobals());

const request = (url: string, options: EndpointRequestOptions = {}) =>
  requestEndpoint(url, { budget: immediateRequestBudget(), ...options });

// Answers every fetch with `respond` and records each request's init.
function stubFetch(respond: () => Promise<Response>) {
  const calls: RequestInit[] = [];
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    calls.push(init);
    return respond();
  });
  return calls;
}

const reply = (body: BodyInit, init?: ResponseInit) => () =>
  Promise.resolve(new Response(body, init));

const deniedStorage = {
  getItem: () => null,
  setItem: () => {
    throw new Error('storage denied');
  },
};

describe('requestEndpoint', () => {
  it('sends an anonymous GET and reports the response', async () => {
    const calls = stubFetch(
      reply('{"ok":true}', {
        status: 201,
        statusText: 'Created',
        headers: { 'content-type': 'application/json' },
      }),
    );
    expect(await Effect.runPromise(request('https://site.test/a.json'))).toMatchObject({
      status: 201,
      statusText: 'Created',
      contentType: 'application/json',
      body: '{"ok":true}',
      bytes: 11,
      truncated: false,
    });
    const [{ signal, ...init }] = calls as [RequestInit];
    expect(init).toEqual({ credentials: 'omit' });
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('stops reading at the size limit and keeps what arrived', async () => {
    stubFetch(reply('0123456789'));
    expect(
      await Effect.runPromise(request('https://site.test/big', { limitBytes: 4 })),
    ).toMatchObject({ body: '0123', bytes: 4, truncated: true });
  });

  it('reports an unreadable response without guessing its status', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await Effect.runPromiseExit(request('https://site.test/error'))).toEqual(
      Exit.fail({ kind: 'unreadable' }),
    );
  });

  it('times out and aborts the request', async () => {
    const calls = stubFetch(() => new Promise<never>(() => {}));
    expect(
      await Effect.runPromiseExit(request('https://site.test/slow', { timeoutMs: 10 })),
    ).toEqual(Exit.fail({ kind: 'timeout' }));
    expect(calls[0]?.signal?.aborted).toBe(true);
  });

  it('aborts HTTP if saving a cooldown stalls after the 429 headers arrive', async () => {
    const admission = immediateRequestBudget();
    const budget: RequestBudget = {
      run: (service, attempt) => admission.run(service, () => attempt(() => Effect.never)),
    };
    const calls = stubFetch(reply('slow down', { status: 429 }));
    expect(
      await Effect.runPromiseExit(request('https://site.test/pause', { budget, timeoutMs: 10 })),
    ).toEqual(Exit.fail({ kind: 'timeout' }));
    expect(calls[0]?.signal?.aborted).toBe(true);
  });

  it('times out stalled body reading, cancels the stream, and frees its shared slot', async () => {
    const budget = createRequestBudget({
      takeSlot: memoryRequestSlots(1),
      storage: memoryCooldownStorage(),
      intervalMs: 0,
    });
    const cancelled: unknown[] = [];
    const stream = new ReadableStream<Uint8Array>({
      cancel: (reason) => void cancelled.push(reason),
    });
    const responses = [new Response(stream), new Response('next response')];
    stubFetch(() => Promise.resolve(responses.shift()!));
    expect(
      await Effect.runPromiseExit(request('https://site.test/stalled', { budget, timeoutMs: 10 })),
    ).toEqual(Exit.fail({ kind: 'timeout' }));
    expect(cancelled).toHaveLength(1);
    expect(await Effect.runPromise(request('https://site.test/next', { budget }))).toMatchObject({
      status: 200,
      body: 'next response',
    });
  });

  it('preserves an actual 429 body, never replays it, and restores its pause on reload', async () => {
    const storage = memoryCooldownStorage();
    const calls = stubFetch(reply('Too many requests', { status: 429 }));
    const reloaded = () => createRequestBudget({ takeSlot: memoryRequestSlots(), storage });
    const before = Date.now();
    const response = await Effect.runPromise(
      request('https://site.test/limited', { budget: reloaded() }),
    );
    expect(response).toMatchObject({ status: 429, body: 'Too many requests' });
    expect(
      response.rateLimit?.kind === 'cooldown' && response.rateLimit.retryAt,
    ).toBeGreaterThanOrEqual(before + 30 * 60_000);
    expect(
      await Effect.runPromise(
        request('https://other-site.test/limited', { budget: reloaded() }).pipe(Effect.flip),
      ),
    ).toMatchObject({ kind: 'rate-limit' });
    expect(calls).toHaveLength(1);
  });

  it('keeps the raw 429 visible when its cooldown cannot be saved', async () => {
    const budget = createRequestBudget({ takeSlot: memoryRequestSlots(), storage: deniedStorage });
    const calls = stubFetch(reply('slow down', { status: 429, headers: { 'retry-after': '2' } }));
    expect(await Effect.runPromise(request('https://site.test/limited', { budget }))).toMatchObject(
      { status: 429, body: 'slow down', rateLimit: { kind: 'unavailable' } },
    );
    expect(
      await Effect.runPromise(request('https://site.test/limited', { budget }).pipe(Effect.flip)),
    ).toMatchObject({ kind: 'rate-limit' });
    expect(calls).toHaveLength(1);
  });
});
