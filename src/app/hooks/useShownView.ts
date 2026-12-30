import { useState } from 'react';
import {
  viewItemLimit,
  type CollectionNode,
  type CollectionSchema,
  type CollectionSnapshot,
  type ContentScope,
} from '../../domain';
import type { LoadedView } from '../load-view';
import type { LoadedViewQueryResult } from './useLoadedView';

interface ShownView {
  readonly rootId: CollectionNode['id'];
  readonly contentScope: ContentScope;
  readonly loadedView: LoadedView;
  readonly rootSchema: CollectionSchema;
  readonly rootSnapshot: CollectionSnapshot;
}

/**
 * The view to show: the loaded one or, while the open root's other content state or language
 * loads, the one shown before, so the user keeps their place. A large view leaves at once, because
 * holding two can exhaust the tab's memory.
 */
export function useShownView(
  root: CollectionNode | undefined,
  { contentScope, loadedView, rootSchema, rootSnapshot, status }: LoadedViewQueryResult,
): ShownView | undefined {
  const [last, setLast] = useState<ShownView>();
  if (root && contentScope && loadedView && rootSchema && rootSnapshot) {
    const current = { rootId: root.id, contentScope, loadedView, rootSchema, rootSnapshot };
    if (last?.loadedView !== loadedView) setLast(current);
    return current;
  }
  const keepsLast =
    last !== undefined &&
    last.rootId === root?.id &&
    last.loadedView.snapshots.totalItems <= viewItemLimit / 2;
  if (last && !keepsLast) setLast(undefined);
  return keepsLast && status.kind === 'loading-root' ? last : undefined;
}
