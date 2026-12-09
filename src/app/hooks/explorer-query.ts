import { Effect, Result } from 'effect';
import type { ExplorerError } from '../../domain';

/** Carries a Zesty request failure through TanStack Query, which stores thrown errors. */
export class ExplorerQueryError extends Error {
  constructor(readonly failure: ExplorerError) {
    super(failure.message);
    this.name = 'ExplorerQueryError';
  }
}

/**
 * Runs a Zesty request inside a query function, throwing its failure as `ExplorerQueryError`.
 * Without a signal, nothing interrupts the request once it runs.
 */
export async function runExplorerQuery<Value>(
  request: Effect.Effect<Value, ExplorerError>,
  signal?: AbortSignal,
): Promise<Value> {
  const result = await Effect.runPromise(Effect.result(request), { signal });
  if (Result.isFailure(result)) throw new ExplorerQueryError(result.failure);
  return result.success;
}

/** The request failure behind a query error, or undefined for any other error. */
export function explorerFailure(error: Error | null): ExplorerError | undefined {
  return error instanceof ExplorerQueryError ? error.failure : undefined;
}
