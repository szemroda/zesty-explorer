import { useCallback, useEffect, useRef, useState } from 'react';
import type { Deployment, InstanceList } from '../../domain';
import type { InstanceApi } from '../../zesty-api';
import { explorerFailure, runExplorerQuery } from './explorer-query';

/** A token Zesty accepted, with the instances it listed for it. */
export interface CheckedToken {
  readonly deployment: Deployment;
  readonly sessionToken: string;
  readonly list: InstanceList;
}

/**
 * Asks Zesty whether it accepts a token before the app uses it, so a wrong token never leaves the
 * form or replaces a working one. Any failure other than a rejection lets the token through: the
 * app shows such failures where they matter.
 */
export function useTokenCheck(api: InstanceApi) {
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<CheckedToken>();
  const running = useRef<AbortController>(undefined);
  const cancel = useCallback(() => {
    running.current?.abort();
    setChecking(false);
  }, []);
  useEffect(() => () => running.current?.abort(), []);

  /** `patience`, in milliseconds, lets a token through when Zesty is slow to answer. */
  async function check(
    { deployment, sessionToken }: Omit<CheckedToken, 'list'>,
    answer: { readonly onAccept: () => void; readonly onReject: () => void },
    patience?: number,
  ) {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    const settle = (next: () => void) => {
      if (controller.signal.aborted) return;
      controller.abort();
      setChecking(false);
      next();
    };
    setChecking(true);
    if (patience !== undefined) window.setTimeout(() => settle(answer.onAccept), patience);
    try {
      const list = await runExplorerQuery(
        api.loadInstances(deployment, sessionToken),
        controller.signal,
      );
      settle(() => {
        setChecked({ deployment, sessionToken, list });
        answer.onAccept();
      });
    } catch (error) {
      const rejected = error instanceof Error && explorerFailure(error)?.kind === 'authentication';
      settle(rejected ? answer.onReject : answer.onAccept);
    }
  }

  return { checking, checked, check, cancel };
}
