import { Effect, Option } from 'effect';
import { FetchHttpClient, HttpClient, HttpClientResponse } from 'effect/http';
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
        return { status: response.status, headers: response.headers, body: null };
      }
      // The native body read keeps no cached copy of the bytes alive while the JSON is parsed.
      const web = HttpClientResponse.toWeb(response);
      const text = Option.isSome(web)
        ? yield* Effect.tryPromise(() => web.value.text())
        : yield* response.text;
      return { status: response.status, headers: response.headers, body: parseResponseBody(text) };
    }).pipe(
      Effect.scoped,
      Effect.mapError(() => ({ kind: 'network' as const })),
      // Zesty's preflight rejects Effect's default b3 and traceparent headers.
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.provide(FetchHttpClient.layer),
    ),
};
