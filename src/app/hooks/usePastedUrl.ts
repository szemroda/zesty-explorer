import { useState } from 'react';

export interface UrlRefusal {
  readonly problem: string;
  /** Counts the tries, so pressing Enter again announces the problem again. */
  readonly attempt: number;
}

/**
 * Opens the URL a picker's search holds, and keeps what was wrong with it until the text changes.
 */
export function usePastedUrl(onPasteUrl: (url: string) => string | undefined) {
  const [refusal, setRefusal] = useState<UrlRefusal>();
  return {
    refusal,
    clearRefusal: () => setRefusal(undefined),
    /** True once the URL opened. */
    openUrl: (url: string): boolean => {
      const problem = onPasteUrl(url);
      setRefusal(problem ? { problem, attempt: (refusal?.attempt ?? 0) + 1 } : undefined);
      return !problem;
    },
  };
}
