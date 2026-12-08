import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { CollectionNode, ContentScope, InstanceZuid, ModelZuid } from '../domain';

// Latest saved content in English, the scope most view tests read.
export const latestScope: ContentScope = { state: 'latest', language: 'en-US' };

// A Production content collection node, by default in the synthetic `8-fixture-instance`, with
// default presentation.
export function collectionNode(
  id: CollectionNode['id'],
  modelZuid: ModelZuid,
  children: readonly CollectionNode[] = [],
  instanceZuid: InstanceZuid = '8-fixture-instance',
): CollectionNode {
  return {
    id,
    name: id,
    reference: {
      instanceZuid,
      modelZuid,
      deployment: 'production',
      area: 'content',
      apiBaseUrl: `https://${instanceZuid}.api.zesty.io/v1`,
      managerBaseUrl: `https://${instanceZuid}.manager.zesty.io`,
    },
    presentation: {
      visibleColumns: ['*'],
      columnWidths: {},
      sort: { fieldPath: ['modified'], direction: 'desc' },
      filters: [],
      freeText: '',
    },
    children,
  };
}

// A `renderHook` wrapper that provides the given query client.
export function queryClientWrapper(client: QueryClient) {
  return function QueryWrapper({ children }: { readonly children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}
