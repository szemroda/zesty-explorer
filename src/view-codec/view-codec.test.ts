import { afterEach, describe, expect, it } from 'vitest';
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import type { CollectionNode, NodePresentation, PersistedView, SharedState } from '../domain';
import { v1EmptyColumnsFragment } from './fixtures/v1-empty-columns-fragment';
import { v1Fragment } from './fixtures/v1-fragment';
import { createBrowserSessionTokenStore, ViewCodec } from './index';

const root = {
  id: 'node-root',
  name: 'Stories',
  reference: {
    instanceZuid: '8-abc123',
    modelZuid: '6-model123',
    deployment: 'production',
    area: 'content',
    apiBaseUrl: 'https://8-abc123.api.zesty.io/v1',
    managerBaseUrl: 'https://8-abc123.manager.zesty.io',
  },
  presentation: {
    visibleColumns: ['title', 'category'],
    columnWidths: { title: 320 },
    sort: { fieldPath: ['modified'], direction: 'desc' },
    filters: [],
    freeText: '',
  },
  children: [],
} as CollectionNode;

const view: PersistedView = { version: 2, root, contentState: 'latest', viewFilters: [] };

// The link for an Explorer view in the Explorer tab.
function shared(explorerView: PersistedView = view): SharedState {
  return {
    version: 3,
    instance: { instanceZuid: '8-abc123', deployment: 'production' },
    tab: 'explorer',
    view: explorerView,
  };
}

// The link for a view whose root node has these changes.
const withRoot = (changes: Partial<CollectionNode>) =>
  shared({ ...view, root: { ...root, ...changes } });
const withPresentation = (changes: Partial<NodePresentation> | Record<string, unknown>) =>
  withRoot({ presentation: { ...root.presentation, ...changes } });

const nativeChild = (relationship: unknown) =>
  ({ ...root, id: 'node-child', relationship }) as CollectionNode;

function gzipFragment(value: unknown): string {
  return `#view=${base64Url(gzipSync(strToU8(JSON.stringify(value)), { mtime: 0 }))}`;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

const roundTrip = (state: SharedState) => ViewCodec.decode(ViewCodec.encode(state).fragment);

describe('ViewCodec', () => {
  it('encodes canonically and reports the fragment length', () => {
    const encoded = ViewCodec.encode(shared());
    expect(encoded.fragment).toMatch(/^#view=/);
    expect(encoded.length).toBe(encoded.fragment.length);
    expect(ViewCodec.encode(shared())).toEqual(encoded);
  });

  it.each<[string, SharedState]>([
    ['an Explorer view', shared()],
    ['the content language', shared({ ...view, language: 'de-DE' })],
    [
      'the Code tab without an Explorer view',
      {
        version: 3,
        instance: { instanceZuid: '8-abc123', deployment: 'stage' },
        tab: 'code',
        codeSelection: { state: 'published', fileId: '11-endpoint01' },
        codeFileFilter: '/api/',
      },
    ],
    ['the Code tab with an Explorer view', { ...shared(), codeSelection: { state: 'latest' } }],
    ['the Import check tab', { ...shared(), tab: 'import', importModelZuid: '6-stores00001' }],
    [
      'an unrecognized collection type without a Manager area',
      withRoot({ reference: { ...root.reference, area: 'other' } }),
    ],
    ['pinned columns', withPresentation({ pinnedColumns: ['title'] })],
    [
      'widths of fields named like ephemeral state',
      withPresentation({ columnWidths: { page: 180, token: 240 } }),
    ],
  ])('round-trips %s', (_, state) => {
    expect(roundTrip(state)).toEqual({ ok: true, state });
  });

  it.each<[string, unknown]>([
    ['a malformed language code', shared({ ...view, language: 'de DE' })],
    ['an unknown tab', { ...shared(), tab: 'settings' }],
    [
      'an Import check model that is not a model',
      { ...shared(), tab: 'import', importModelZuid: '7-item' },
    ],
    ['a code file path', { ...shared(), codeSelection: { state: 'latest', fileId: '../etc' } }],
    ['a code file filter that is not text', { ...shared(), codeFileFilter: 1 }],
  ])('rejects a link with %s', (_, state) => {
    expect(ViewCodec.decode(gzipFragment(state))).toMatchObject({ ok: false });
  });

  it.each<[string, SharedState]>([
    [
      'from another instance',
      { ...shared(), instance: { instanceZuid: '8-other1', deployment: 'production' } },
    ],
    [
      'on an unsafe host',
      withRoot({ reference: { ...root.reference, apiBaseUrl: 'https://example.com/v1' } }),
    ],
    ['with a negative column width', withPresentation({ columnWidths: { title: -1 } })],
    ['pinning a column that is not a name', withPresentation({ pinnedColumns: [1] })],
    ['pinning a column twice', withPresentation({ pinnedColumns: ['title', 'title'] })],
    [
      'relating through an empty field',
      withRoot({
        children: [
          nativeChild({
            kind: 'native',
            fieldSide: 'child',
            field: [],
            relatedModelZuid: root.reference.modelZuid,
          }),
        ],
      }),
    ],
  ])('refuses to encode a view %s', (_, state) => {
    expect(() => ViewCodec.encode(state)).toThrow(/valid, settled/i);
  });

  it('refuses secrets and ephemeral state at runtime', () => {
    for (const extra of [
      { sessionToken: 'secret' },
      { expandedRows: ['7-a'] },
      { columnWidths: { token: 'secret' } },
    ])
      expect(() => ViewCodec.encode(shared({ ...view, ...extra }))).toThrow(
        /non-secret view state/i,
      );
  });

  it('preserves corrupt raw data for recovery', () => {
    expect(ViewCodec.decode('#view=not-valid')).toEqual({
      ok: false,
      raw: 'not-valid',
      reason: 'The shared view is invalid or truncated.',
    });
  });

  it('rejects oversized encoded and decompressed payloads', () => {
    expect(ViewCodec.decode(`#view=${'a'.repeat(100_001)}`).ok).toBe(false);
    const compressedBomb = gzipSync(strToU8('a'.repeat(1_000_001)), { mtime: 0 });
    compressedBomb.fill(0, compressedBomb.length - 4);
    compressedBomb[compressedBomb.length - 4] = 1;
    expect(ViewCodec.decode(`#view=${base64Url(compressedBomb)}`).ok).toBe(false);
  });
});

describe('older links', () => {
  it('decodes the version-one golden link fixture', () => {
    expect(ViewCodec.decode(v1Fragment)).toEqual({ ok: true, state: shared() });
  });

  it('migrates version-one default columns without losing their meaning', () => {
    expect(ViewCodec.decode(v1EmptyColumnsFragment)).toMatchObject({
      ok: true,
      state: { view: { version: 2, root: { presentation: { visibleColumns: ['*'] } } } },
    });
  });

  it('restores a version-two view link in the Explorer tab', () => {
    expect(ViewCodec.decode(gzipFragment(view))).toEqual({ ok: true, state: shared() });
  });

  it('folds the former whole-view search and root table filters into the root search and view filters', () => {
    const viewFilter = {
      id: 'view',
      nodePath: [],
      fieldPath: ['title'],
      operator: 'contains',
      value: 'a',
    } as const;
    const rootFilter = { ...viewFilter, id: 'root', value: 'b' };
    const decoded = ViewCodec.decode(
      gzipFragment({
        ...view,
        root: { ...root, presentation: { ...root.presentation, filters: [rootFilter] } },
        viewFilters: [viewFilter],
        globalFreeText: 'story',
      }),
    );

    expect(decoded).toEqual({
      ok: true,
      state: shared({
        ...view,
        root: { ...root, presentation: { ...root.presentation, freeText: 'story' } },
        viewFilters: [viewFilter, rootFilter],
      }),
    });
  });

  it('writes an empty whole-view search, so older releases can still open new links', () => {
    const payload = ViewCodec.encode(shared()).fragment.slice('#view='.length);
    const bytes = Uint8Array.from(atob(payload.replaceAll('-', '+').replaceAll('_', '/')), (char) =>
      char.charCodeAt(0),
    );
    expect(JSON.parse(strFromU8(gunzipSync(bytes)))).toMatchObject({
      view: { globalFreeText: '' },
    });
  });

  it('migrates the previous native relationship representation', () => {
    const legacy = nativeChild({
      kind: 'native',
      parentField: ['article'],
      targetModelZuid: root.reference.modelZuid,
    });
    const decoded = ViewCodec.decode(
      gzipFragment({ ...view, root: { ...root, children: [legacy] } }),
    );

    expect(decoded.ok && decoded.state.view?.root.children[0]?.relationship).toEqual({
      kind: 'native',
      fieldSide: 'parent',
      field: ['article'],
      relatedModelZuid: root.reference.modelZuid,
    });
  });
});

describe('session token store', () => {
  afterEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it('keeps one trimmed, non-empty token per deployment in sessionStorage only', () => {
    const store = createBrowserSessionTokenStore();
    store.set('production', '  production-token  ');
    store.set('stage', 'stage-token');
    expect(() => store.set('development', '   ')).toThrow(/empty/);

    const freshStore = createBrowserSessionTokenStore();
    expect(freshStore.read('production')).toBe('production-token');
    expect(freshStore.read('development')).toBeNull();
    expect(window.sessionStorage).toHaveLength(2);
    expect(window.localStorage).toHaveLength(0);

    store.clear('production');
    expect(store.read('production')).toBeNull();
    expect(store.read('stage')).toBe('stage-token');
  });
});
