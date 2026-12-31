import { useState } from 'react';
import type { CodeSelection, InstanceReference, SharedState } from '../../domain';
import { shareableFileFilter } from '../code-presentation';

export interface CodeTabState {
  readonly selection: CodeSelection;
  readonly select: (selection: CodeSelection) => void;
  readonly fileFilter: string;
  /** `inLink` is false for text that is not known to name a file, which may be code. */
  readonly setFileFilter: (fileFilter: string, inLink: boolean) => void;
  /** The part of the file filter that a shared link keeps. */
  readonly linkedFileFilter: string;
  /** Forgets the selection, file filter, and their instance, e.g. when the view is reset. */
  readonly reset: () => void;
  /** Identifies the selected instance, e.g. to remount the Code tab when it changes. */
  readonly instanceKey: string | undefined;
}

/**
 * The Code tab's file, code state, and file filter for the selected instance. Selecting a
 * different instance resets them. Losing the instance for a moment, e.g. while a token is
 * replaced, keeps them.
 */
export function useCodeTab(
  instance: InstanceReference | undefined,
  initial: Pick<SharedState, 'codeSelection' | 'codeFileFilter'> | undefined,
): CodeTabState {
  const [selection, select] = useState<CodeSelection>(
    initial?.codeSelection ?? { state: 'latest' },
  );
  const [filter, setFilter] = useState({ text: initial?.codeFileFilter ?? '', inLink: true });
  const instanceKey = instance ? `${instance.deployment}:${instance.instanceZuid}` : undefined;
  const [selectionKey, setSelectionKey] = useState(instanceKey);
  if (instanceKey && instanceKey !== selectionKey) {
    setSelectionKey(instanceKey);
    if (selectionKey) {
      select({ state: 'latest' });
      setFilter({ text: '', inLink: true });
    }
  }
  const reset = () => {
    select({ state: 'latest' });
    setFilter({ text: '', inLink: true });
    setSelectionKey(undefined);
  };
  return {
    selection,
    select,
    fileFilter: filter.text,
    setFileFilter: (text, inLink) => setFilter({ text, inLink }),
    linkedFileFilter: filter.inLink ? shareableFileFilter(filter.text) : '',
    reset,
    instanceKey,
  };
}
