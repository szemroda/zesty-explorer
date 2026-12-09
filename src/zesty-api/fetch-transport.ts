import { Effect } from 'effect';
import { FetchHttpClient, HttpClient } from 'effect/http';
import type { ZestyTransport } from './types';

function parseResponseBody(text: string): unknown {
  if (!text) return text;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export const fetchZestyTransport: ZestyTransport = {
  request: (request) =>
    Effect.gen(function* () {
      const client = (yield* HttpClient.HttpClient).pipe(HttpClient.withScope);
      const response = yield* client.get(request.url, { headers: request.headers });
      // A 429's headers establish the pause even when its unused body stalls or fails.
      if (response.status === 429) {
        return { status: response.status, headers: response.headers, text: null };
      }
      return { status: response.status, headers: response.headers, text: yield* response.text };
    }).pipe(
      Effect.scoped,
      // Parsing after the scope closes lets the response's cached bytes be collected first.
      Effect.map(({ status, headers, text }) => ({
        status,
        headers,
        body: text === null ? null : parseResponseBody(text),
      })),
      Effect.mapError(() => ({ kind: 'network' as const })),
      // Zesty's preflight rejects Effect's default b3 and traceparent headers.
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.provide(FetchHttpClient.layer),
    ),
};
