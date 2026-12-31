import { useMemo, useReducer } from 'react';
import type { Deployment } from '../../domain';
import type { SessionTokenStore } from '../../view-codec/session-token-store';

export interface SessionTokens {
  /** Counts token changes. Each makes new tokens, so a memoized read reads again. */
  readonly writes: number;
  read(deployment: Deployment): string;
  save(deployment: Deployment, token: string): void;
  clear(deployment: Deployment): void;
}

/** App is the store's only writer, so each write is a complete change signal. */
export function useSessionTokens(store: SessionTokenStore): SessionTokens {
  const [writes, countWrite] = useReducer((count: number) => count + 1, 0);
  return useMemo(
    () => ({
      writes,
      read: (deployment) => store.read(deployment) ?? '',
      save: (deployment, token) => {
        store.set(deployment, token);
        countWrite();
      },
      clear: (deployment) => {
        store.clear(deployment);
        countWrite();
      },
    }),
    [store, writes],
  );
}
