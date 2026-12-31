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
import type { ViewPublications } from './useViewPublications';

interface ShownView {
  readonly rootId: CollectionNode['id'];
  readonly credentialRevision: string;
  readonly contentScope: ContentScope;
  readonly loadedView: LoadedView;
  readonly rootSchema: CollectionSchema;
  readonly rootSnapshot: CollectionSnapshot;
  readonly publications: ViewPublications;
  /** Another content state or language is loading and takes this view's place once it is whole. */
  readonly leaving: boolean;
}

/**
 * The view to show: the loaded one or, while the open root's other content state or language
 * loads, the one shown before, so the user keeps their place, the related tables, and the names.
 * A large view leaves at once, because holding two can exhaust the tab's memory, and so does one
 * read with another session token.
 */
export function useShownView(
  root: CollectionNode | undefined,
  loadedQuery: LoadedViewQueryResult,
  publications: ViewPublications,
  credentialRevision: string,
): ShownView | undefined {
  const { contentScope, loadedView, rootSchema, rootSnapshot, status } = loadedQuery;
  const [last, setLast] = useState<ShownView>();
  const kept =
    last &&
    last.rootId === root?.id &&
    last.credentialRevision === credentialRevision &&
    last.loadedView.snapshots.totalItems <= viewItemLimit / 2
      ? { ...last, leaving: true }
      : undefined;
  if (root && contentScope && loadedView && rootSchema && rootSnapshot) {
    if (kept && kept.contentScope !== contentScope && !loadedQuery.relatedSettled) return kept;
    const current = {
      rootId: root.id,
      credentialRevision,
      contentScope,
      loadedView,
      rootSchema,
      rootSnapshot,
      publications,
      leaving: false,
    };
    if (last?.loadedView !== loadedView || last.publications !== publications) setLast(current);
    return current;
  }
  if (last && !kept) setLast(undefined);
  return status.kind === 'loading-root' ? kept : undefined;
}
