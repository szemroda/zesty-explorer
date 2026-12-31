import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Effect } from 'effect';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  generateRelationshipGraph,
  safeRequestUrl,
  type CollectionNode,
  type CollectionSchema,
  type CollectionSnapshot,
  type ContentItem,
  type ExplorerError,
  type ItemZuid,
  type ViewFilter,
} from '../../domain';
import { collectionNode, latestScope } from '../../test/fixtures';
import { snapshotQueryKey } from '../../zesty-api';
import type { LoadedView } from '../load-view';
import { PublicationStatusProvider } from './PublicationStatusCell';
import { RootTable } from './RootTable';

const generated = generateRelationshipGraph(5);
const rootSchema: CollectionSchema = {
  modelZuid: '6-fixture-parents',
  label: 'Parents',
  fields: [
    { id: '12-title000', name: 'title', label: 'Title', kind: 'text' },
    { id: '12-child000', name: 'childKey', label: 'Child key', kind: 'text' },
  ],
};
const childSchema: CollectionSchema = {
  modelZuid: '6-fixture-children',
  label: 'Children',
  fields: [
    { id: '12-title111', name: 'title', label: 'Title', kind: 'text' },
    { id: '12-parent11', name: 'parentKey', label: 'Parent key', kind: 'text' },
  ],
};
const child: CollectionNode = {
  ...collectionNode('node-child', '6-fixture-children'),
  name: 'Children',
  relationship: { kind: 'custom', parentField: ['childKey'], childField: ['parentKey'] },
};
const root: CollectionNode = {
  ...collectionNode('node-root', '6-fixture-parents', [child]),
  name: 'Parents',
};

// A loaded view of the given nodes; an error in place of a schema or snapshot failed to load.
function viewOf(
  ...collections: (readonly [
    CollectionNode,
    CollectionSchema | ExplorerError,
    CollectionSnapshot | ExplorerError,
  ])[]
): LoadedView {
  return {
    snapshots: {
      snapshots: new Map(
        collections.map(([node, , loaded]) => [
          snapshotQueryKey(node.reference, latestScope),
          'items' in loaded
            ? { status: 'complete', snapshot: loaded }
            : { status: 'failed', error: loaded },
        ]),
      ),
      totalItems: 10,
    },
    schemas: new Map(
      collections.flatMap(([node, schema]) => ('fields' in schema ? [[node.id, schema]] : [])),
    ),
    schemaErrors: new Map(
      collections.flatMap(([node, schema]) => ('fields' in schema ? [] : [[node.id, schema]])),
    ),
  };
}
const loadedView = viewOf(
  [root, rootSchema, generated.parents],
  [child, childSchema, generated.children],
);

// `snapshot` with each item replaced by `change(item, index)`.
function mapItems(
  snapshot: CollectionSnapshot,
  change: (item: ContentItem, index: number) => ContentItem,
): CollectionSnapshot {
  const items = snapshot.items.map(change);
  return { ...snapshot, items, itemsById: new Map(items.map((item) => [item.id, item])) };
}

// A root table over the Parents → Children fixture; props override the defaults.
function rootTable(props: Partial<ComponentProps<typeof RootTable>> = {}) {
  return (
    <RootTable
      title={rootSchema.label}
      schema={rootSchema}
      snapshot={generated.parents}
      reference={root.reference}
      treeRoot={root}
      loadedView={loadedView}
      contentScope={latestScope}
      findingRelated={false}
      namesOffer={() => undefined}
      onOpenDetails={vi.fn()}
      onRetry={vi.fn()}
      onPresentationChange={vi.fn()}
      onViewFiltersChange={vi.fn()}
      pageHeader={{ current: null }}
      {...props}
    />
  );
}

const rootRegion = () => screen.getByRole('region', { name: 'Parents collection' });

// Expands the first parent and returns its Children table.
async function expandFirstParent() {
  fireEvent.click(
    screen.getByRole('button', {
      name: `Expand relationships for ${generated.parents.items[0]!.id}`,
    }),
  );
  return screen.findByRole('region', { name: 'Children related items' });
}

const headerNames = (table: HTMLElement) =>
  within(table)
    .getAllByRole('columnheader')
    .map((header) => header.textContent);

// The resize handle is a mouse-only affordance hidden from assistive technology.
function resizeHandle(table: HTMLElement, column: string): HTMLElement {
  const handle = within(table)
    .getByRole('columnheader', { name: new RegExp(`^${column}`) })
    .querySelector<HTMLElement>('[data-slot="column-resize-handle"]');
  if (!handle) throw new Error(`No resize handle for ${column}`);
  return handle;
}

// Drags a resize handle far past the minimum width. jsdom has no layout, so every drag starts
// from a zero width and only the clamp to the minimum is observable here.
function dragBelowMinimumWidth(handle: HTMLElement) {
  fireEvent.mouseDown(handle, { clientX: 300 });
  fireEvent.mouseMove(document, { clientX: -1000 });
  fireEvent.mouseUp(document);
}

// Picks `action` from the column's header menu, e.g. "Sort ascending" or "Pin column".
async function columnAction(table: HTMLElement, column: string, action: string) {
  fireEvent.click(within(table).getByRole('button', { name: new RegExp(`^${column}`) }));
  fireEvent.click(await screen.findByRole('button', { name: action }));
}

describe('recursive collection tables', () => {
  it('shows Status in older explicit column selections and preserves a later hide', async () => {
    const onPresentationChange = vi.fn();
    const explicit = { ...root.presentation, visibleColumns: ['title'] };
    const first = render(
      rootTable({ treeRoot: { ...root, presentation: explicit }, onPresentationChange }),
    );

    expect(within(rootRegion()).getByRole('columnheader', { name: 'Status' })).toBeVisible();
    fireEvent.click(within(rootRegion()).getByRole('button', { name: 'Choose visible columns' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Status' }));
    expect(onPresentationChange).toHaveBeenLastCalledWith(
      root.id,
      expect.objectContaining({ statusColumnHidden: true }),
    );

    first.unmount();
    render(
      rootTable({
        treeRoot: { ...root, presentation: { ...explicit, statusColumnHidden: true } },
      }),
    );
    expect(screen.queryByRole('columnheader', { name: 'Status' })).not.toBeInTheDocument();
  });

  it('shows publication status in root and expanded nested tables', async () => {
    const api = {
      loadItemVersions: ({ itemZuid }: { readonly itemZuid: ItemZuid }) => {
        const item =
          generated.parents.itemsById.get(itemZuid) ?? generated.children.itemsById.get(itemZuid)!;
        return Effect.succeed([{ number: Number(item.metadata.version), item }]);
      },
      loadModelPublishings: () => Effect.succeed([]),
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PublicationStatusProvider
          api={api}
          sessionToken="token"
          credentialRevision="revision"
          contentState="published"
        >
          {rootTable()}
        </PublicationStatusProvider>
      </QueryClientProvider>,
    );

    expect(
      await within(rootRegion()).findAllByRole('img', { name: /Latest saved version/ }),
    ).toHaveLength(5);
    const nested = await expandFirstParent();
    expect(within(nested).getByRole('columnheader', { name: 'Status' })).toBeVisible();
    expect(
      await within(nested).findAllByRole('img', { name: /Latest saved version/ }),
    ).toHaveLength(1);
  });

  it('copies the focused cell, leaving selected text and blank cells to the browser', () => {
    render(rootTable());
    const copyFrom = (element: HTMLElement) => {
      const setData = vi.fn();
      fireEvent.copy(element, { clipboardData: { setData } });
      return setData.mock.calls;
    };
    const name = within(rootRegion()).getAllByRole('button', { name: /^Parent/ })[0]!;
    expect(copyFrom(name)).toEqual([['text/plain', name.textContent]]);
    expect(copyFrom(screen.getAllByRole('button', { name: /^Open details/ })[0]!)).toEqual([]);

    window.getSelection()?.selectAllChildren(name);
    expect(copyFrom(name)).toEqual([]);
    window.getSelection()?.removeAllRanges();
  });

  it('mounts related rows only after their parent expands', async () => {
    const onOpenDetails = vi.fn();
    render(rootTable({ onOpenDetails }));

    expect(screen.queryByRole('region', { name: 'Children related items' })).toBeNull();
    await expandFirstParent();
    fireEvent.click(screen.getByRole('button', { name: 'Open details for Child 0' }));
    expect(onOpenDetails).toHaveBeenCalledWith(
      generated.children.items[0],
      expect.any(HTMLElement),
    );
  });

  it('preserves nested expansion while a filter temporarily hides every row', async () => {
    const grandchild: CollectionNode = {
      ...child,
      id: 'node-grandchild',
      name: 'Grandchildren',
      relationship: { kind: 'custom', parentField: ['title'], childField: ['title'] },
    };
    render(
      rootTable({
        treeRoot: { ...root, children: [{ ...child, children: [grandchild] }] },
        loadedView: viewOf(
          [root, rootSchema, generated.parents],
          [child, childSchema, generated.children],
          [grandchild, childSchema, generated.children],
        ),
      }),
    );

    const nestedTable = await expandFirstParent();
    fireEvent.click(
      within(nestedTable).getByRole('button', {
        name: `Expand relationships for ${generated.children.items[0]!.id}`,
      }),
    );
    await screen.findByRole('region', { name: 'Grandchildren related items' });

    fireEvent.click(within(nestedTable).getByRole('button', { name: 'Add Children filter' }));
    // Enter on the empty picker takes its first field, "Any field".
    fireEvent.keyDown(
      await screen.findByRole('combobox', { name: 'Children table filter field' }),
      { key: 'Enter' },
    );
    const value = await screen.findByRole('textbox', { name: 'Children table filter value' });
    fireEvent.change(value, { target: { value: 'no matching child' } });
    fireEvent.keyDown(value, { key: 'Enter' });
    expect(await screen.findByText('No related items match these filters.')).toBeVisible();
    expect(within(nestedTable).getByText(/^0 of \d+ related items?$/)).toBeVisible();
    fireEvent.click(
      within(within(nestedTable).getByRole('group', { name: 'Table filters' })).getByRole(
        'button',
        { name: 'Remove filter Search: no matching child' },
      ),
    );

    expect(
      await screen.findByRole('region', { name: 'Grandchildren related items' }),
    ).toBeInTheDocument();
  });

  it('lists a view filter on a related field with the view filters, not in the nested table', async () => {
    const childTitle: ViewFilter = {
      id: 'child-title',
      nodePath: [child.id],
      fieldPath: ['title'],
      operator: 'contains',
      value: 'Child',
    };
    render(rootTable({ viewFilters: [childTitle] }));
    const nestedTable = await expandFirstParent();

    expect(
      within(screen.getByRole('group', { name: 'View filters' })).getByRole('button', {
        name: 'Edit filter Children: Title contains “Child”',
      }),
    ).toBeVisible();
    expect(within(nestedTable).queryByRole('button', { name: /^Edit filter Children/ })).toBeNull();
  });

  it('explains an empty root result and clears its search and view filters', () => {
    const onPresentationChange = vi.fn();
    const onViewFiltersChange = vi.fn();
    render(
      rootTable({
        treeRoot: { ...root, presentation: { ...root.presentation, freeText: 'Parent' } },
        viewFilters: [{ ...titleIs('nothing matches'), nodePath: [root.id] }],
        onPresentationChange,
        onViewFiltersChange,
      }),
    );

    expect(within(rootRegion()).getByText('No items match your search or filters.')).toBeVisible();
    fireEvent.click(within(rootRegion()).getByRole('button', { name: 'Clear search and filters' }));
    expect(onPresentationChange).toHaveBeenLastCalledWith(
      root.id,
      expect.objectContaining({ freeText: '' }),
    );
    expect(onViewFiltersChange).toHaveBeenLastCalledWith([]);
  });

  it('says it cannot tell what matches while a collection the filter reads is missing', async () => {
    const failure: ExplorerError = { kind: 'network', message: 'No answer.' };
    const onRetry = vi.fn(() => Promise.resolve());
    const failedView = viewOf([root, rootSchema, generated.parents], [child, failure, failure]);
    const childFilter = { ...titleIs('Child 1'), nodePath: [child.id] };
    const table = { loadedView: failedView, onRetry };
    const { rerender } = render(rootTable({ ...table, viewFilters: [childFilter] }));

    expect(within(rootRegion()).getByText('Can’t tell which items match')).toBeVisible();
    expect(within(rootRegion()).queryByText(/No items match/)).toBeNull();
    fireEvent.click(within(rootRegion()).getAllByRole('button', { name: 'Retry' }).at(-1)!);
    expect(onRetry).toHaveBeenCalledOnce();

    // Rows that the search did find may not be all of them, in a file either.
    const search = { ...root, presentation: { ...root.presentation, freeText: 'Parent' } };
    rerender(rootTable({ ...table, treeRoot: search }));
    expect(within(rootRegion()).getByText(/results may be inaccurate/)).toBeVisible();
    fireEvent.click(within(rootRegion()).getByRole('button', { name: /^Export/ }));
    expect(await screen.findByText(/^Children couldn’t load\. The file may miss/)).toBeVisible();
  });

  it('moves between cells with arrow keys, as one tab stop per table', async () => {
    render(
      rootTable({
        treeRoot: {
          ...root,
          presentation: {
            ...root.presentation,
            sort: { fieldPath: ['fields', 'title'], direction: 'asc' as const },
          },
        },
      }),
    );
    const nested = await expandFirstParent();
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    const inTabOrder = (table: HTMLElement) =>
      [...table.querySelectorAll('button, a, [tabindex]')].filter(
        (element) =>
          element.closest('[role="grid"]') === table &&
          element.closest('[data-grid-row]') &&
          element.getAttribute('tabindex') !== '-1',
      );
    const [rootGrid] = within(rootRegion()).getAllByRole('grid');

    within(rootGrid!)
      .getAllByRole('button', { name: /^Title/ })[0]!
      .focus();
    press('ArrowDown');
    expect(document.activeElement).toHaveTextContent(/^Parent 0$/);
    press('ArrowLeft');
    expect(document.activeElement).toHaveAccessibleName('Open Parent 0 in Zesty Manager');
    press('ArrowLeft');
    // The next row is Parent 1; the related tables between them are left to Tab.
    press('ArrowDown');
    expect(document.activeElement).toHaveAccessibleName('Open details for Parent 1');
    expect(inTabOrder(rootGrid!)).toEqual([document.activeElement]);
    // Nothing to stop at in the header over the row actions.
    press('PageUp');
    expect(document.activeElement).toHaveAccessibleName(/^Title/);

    within(nested)
      .getByRole('button', { name: /^Title/ })
      .focus();
    press('ArrowDown');
    expect(document.activeElement).toHaveTextContent(/^Child 0$/);
    press('Escape');
    expect(document.activeElement).toHaveAccessibleName(/^Collapse relationships/);
  });

  it('opens item details from the name', () => {
    const onOpenDetails = vi.fn();
    render(rootTable({ onOpenDetails }));
    const name = screen.getByRole('button', { name: 'Parent 1' });
    fireEvent.click(name);
    expect(onOpenDetails).toHaveBeenCalledWith(generated.parents.items[1], name);
  });

  it('keeps the open page when data reloads, and falls back to the last page left', () => {
    const long = generateRelationshipGraph(130);
    const table = (snapshot: CollectionSnapshot) =>
      rootTable({ snapshot, loadedView: viewOf([root, rootSchema, snapshot]) });
    const { rerender } = render(table(long.parents));
    const pages = () => screen.getByRole('group', { name: 'Parents pages' });

    fireEvent.click(within(pages()).getByRole('button', { name: 'Next page' }));
    expect(pages()).toHaveTextContent('101–130 of 130');
    expect(screen.getByText('Parents, items 101–130 of 130')).toHaveAttribute('role', 'status');

    rerender(table(mapItems(long.parents, (item) => ({ ...item }))));
    expect(pages()).toHaveTextContent('101–130 of 130');

    rerender(table(generateRelationshipGraph(40).parents));
    expect(pages()).toHaveTextContent('1–40 of 40');
  });

  it('sorts root and nested collections from their column headers', async () => {
    const onPresentationChange = vi.fn();
    render(rootTable({ onPresentationChange }));

    await columnAction(rootRegion(), 'Title', 'Sort ascending');
    expect(within(rootRegion()).getAllByRole('row')[1]).toHaveTextContent('Parent 0');

    await columnAction(await expandFirstParent(), 'Title', 'Sort ascending');
    expect(onPresentationChange).toHaveBeenLastCalledWith(
      child.id,
      expect.objectContaining({ sort: { fieldPath: ['fields', 'title'], direction: 'asc' } }),
    );
  });

  it('says where a search found an item when its row does not show it', () => {
    const search = (freeText: string, visibleColumns = ['*']) =>
      rootTable({
        treeRoot: { ...root, presentation: { ...root.presentation, freeText, visibleColumns } },
      });
    const name = () => within(rootRegion()).getByRole('button', { name: 'Parent 1' });

    const { rerender, unmount } = render(search('Parent 1'));
    expect(name()).not.toHaveAccessibleDescription();

    rerender(search('"Child 1"'));
    expect(name()).toHaveAccessibleDescription('Found in Children › Title');

    rerender(search('Parent value-1', ['title']));
    expect(name()).toHaveAccessibleDescription('Found in optional');

    // On show, but past the edge of a narrow table.
    unmount();
    const narrow = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(300);
    render(search('Parent value-1', ['title', 'optional']));
    expect(name()).toHaveAccessibleDescription('Found in optional');
    narrow.mockRestore();
  });

  it('adds a filter on a column from its header menu', async () => {
    const onViewFiltersChange = vi.fn();
    render(rootTable({ onViewFiltersChange }));

    await columnAction(rootRegion(), 'Title', 'Filter by this column…');
    const value = await screen.findByRole('textbox', { name: 'View filter value' });
    fireEvent.change(value, { target: { value: 'Parent 1' } });
    fireEvent.keyDown(value, { key: 'Enter' });

    expect(onViewFiltersChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ fieldPath: ['title'], operator: 'contains', value: 'Parent 1' }),
    ]);
  });

  it('sorts a nullable numeric field named id instead of the technical ZUID', async () => {
    const values = [null, 123_456, '', 999, 123.123] as const;
    const snapshot = mapItems(generated.parents, (item, index) => ({
      ...item,
      fields: { id: values[index] },
    }));
    const idSchema: CollectionSchema = {
      ...rootSchema,
      fields: [{ id: '12-id000000', name: 'id', label: 'Id', kind: 'number' }],
    };
    const leaf = { ...root, children: [] };
    render(
      rootTable({
        schema: idSchema,
        snapshot,
        treeRoot: leaf,
        loadedView: viewOf([leaf, idSchema, snapshot]),
      }),
    );

    const rowItemIndexes = () =>
      within(rootRegion())
        .getAllByRole('row')
        .slice(1)
        .map((row) => snapshot.items.findIndex((item) => row.textContent?.includes(item.id)));
    await columnAction(rootRegion(), 'Id', 'Sort descending');
    expect(rowItemIndexes()).toEqual([1, 3, 4, 0, 2]);
    await columnAction(rootRegion(), 'Id', 'Sort ascending');
    expect(rowItemIndexes()).toEqual([4, 3, 1, 0, 2]);
  });

  it('restores a nested technical metadata sort in its column header', async () => {
    const onPresentationChange = vi.fn();
    const snapshot = mapItems(generated.children, (item) => ({
      ...item,
      metadata: { ...item.metadata, workflowStatus: 'ready' },
    }));
    const metadataChild: CollectionNode = {
      ...child,
      presentation: {
        ...child.presentation,
        visibleColumns: ['$id', '$meta.workflowStatus'],
        sort: { fieldPath: ['metadata', 'workflowStatus'], direction: 'asc' },
      },
    };
    render(
      rootTable({
        treeRoot: { ...root, children: [metadataChild] },
        loadedView: viewOf(
          [root, rootSchema, generated.parents],
          [metadataChild, childSchema, snapshot],
        ),
        onPresentationChange,
      }),
    );

    await columnAction(await expandFirstParent(), 'workflowStatus', 'Sort descending');
    expect(onPresentationChange).toHaveBeenLastCalledWith(
      metadataChild.id,
      expect.objectContaining({
        sort: { fieldPath: ['metadata', 'workflowStatus'], direction: 'desc' },
      }),
    );
  });

  it('clamps root and nested column resizes to the minimum width', async () => {
    const onPresentationChange = vi.fn();
    render(rootTable({ onPresentationChange }));

    dragBelowMinimumWidth(resizeHandle(rootRegion(), 'Title'));
    await waitFor(() =>
      expect(onPresentationChange).toHaveBeenLastCalledWith(root.id, {
        ...root.presentation,
        columnWidths: { title: 90 },
      }),
    );

    dragBelowMinimumWidth(resizeHandle(await expandFirstParent(), 'Title'));
    await waitFor(() =>
      expect(onPresentationChange).toHaveBeenLastCalledWith(child.id, {
        ...child.presentation,
        visibleColumns: ['title', '$id', '$status', 'parentKey'],
        statusColumnHidden: false,
        columnWidths: { title: 90 },
        pinnedColumns: ['title'],
      }),
    );
  });

  it('shows a column resize at once and saves its width once', async () => {
    const onPresentationChange = vi.fn<ComponentProps<typeof RootTable>['onPresentationChange']>();
    // Spelled as the table saves it, so the table has no sort of its own to save.
    const sort = { fieldPath: ['metadata', 'modified'], direction: 'desc' } as const;
    const treeRoot = { ...root, presentation: { ...root.presentation, sort } };
    render(rootTable({ treeRoot, onPresentationChange }));
    const widths = () => [...document.querySelectorAll('col')].map((col) => col.style.width);
    const before = widths();
    fireEvent.mouseDown(resizeHandle(rootRegion(), 'Title'), { clientX: 300 });
    for (const clientX of [280, 260, 240]) fireEvent.mouseMove(document, { clientX });
    fireEvent.mouseUp(document, { clientX: 240 });
    expect(widths()).not.toEqual(before);
    expect(onPresentationChange).not.toHaveBeenCalled();
    await waitFor(() => expect(onPresentationChange).toHaveBeenCalledOnce());
    expect(onPresentationChange.mock.calls[0]?.[1].columnWidths).toHaveProperty('title');
  });

  it('checks publication status again for a new version, not for a column resize', () => {
    const publishedVersion = vi.fn(() => 1);
    const viewFilters = [
      {
        id: 'f',
        nodePath: [],
        fieldPath: ['$publication'],
        operator: 'one-of',
        value: ['published'],
      },
    ] as const;
    const publications = { publishedVersion, failedModels: new Set<never>() };
    const { rerender } = render(rootTable({ publications, viewFilters }));
    const checks = publishedVersion.mock.calls.length;
    expect(checks).toBeGreaterThan(0);

    const resized = {
      ...root,
      presentation: { ...root.presentation, columnWidths: { title: 90 } },
    };
    rerender(rootTable({ publications, viewFilters, treeRoot: resized }));
    expect(publishedVersion).toHaveBeenCalledTimes(checks);
  });

  it('hides metadata columns that appear with newly loaded items', () => {
    const { rerender } = render(rootTable());
    const snapshot = mapItems(generated.parents, (item) => ({
      ...item,
      metadata: { ...item.metadata, publishAt: '2026-01-01' },
    }));
    rerender(rootTable({ snapshot }));
    expect(headerNames(rootRegion())).not.toContain('publishAt');
  });

  it('pins the name until told otherwise, and remembers root and nested pins', async () => {
    const onPresentationChange = vi.fn();
    render(rootTable({ onPresentationChange }));
    const collection = rootRegion();

    await columnAction(collection, 'Child key', 'Pin column');
    expect(onPresentationChange).toHaveBeenLastCalledWith(root.id, {
      ...root.presentation,
      pinnedColumns: ['title', 'childKey'],
    });
    await columnAction(collection, 'Title', 'Unpin column');
    expect(onPresentationChange).toHaveBeenLastCalledWith(root.id, {
      ...root.presentation,
      pinnedColumns: ['childKey'],
    });
    expect(headerNames(collection)).toEqual([
      'Item actions',
      'Child key',
      'Title',
      'ZUID',
      'Status',
    ]);
    const pinnedHeader = within(collection).getByRole('columnheader', { name: /^Child key/ });
    expect(pinnedHeader.style.left).toBe('var(--pinned-start-1)');
    // The row actions of an expandable table with Manager links are 108px wide.
    expect(within(collection).getByRole('grid').style.getPropertyValue('--pinned-start-1')).toBe(
      '108px',
    );

    const nestedTable = await expandFirstParent();
    await columnAction(nestedTable, 'Title', 'Unpin column');
    expect(onPresentationChange).toHaveBeenLastCalledWith(
      child.id,
      expect.objectContaining({ pinnedColumns: [] }),
    );

    await columnAction(collection, 'Child key', 'Unpin column');
    expect(onPresentationChange).toHaveBeenLastCalledWith(root.id, {
      ...root.presentation,
      pinnedColumns: [],
    });
    expect(headerNames(collection).slice(0, 2)).toEqual(['Item actions', 'Title']);
  });

  it('restores pinned columns saved for a nested collection', async () => {
    const pinnedChild = {
      ...child,
      presentation: { ...child.presentation, pinnedColumns: ['parentKey'] },
    };
    render(rootTable({ treeRoot: { ...root, children: [pinnedChild] } }));
    expect(headerNames(await expandFirstParent()).slice(0, 3)).toEqual([
      'Item actions',
      'Parent key',
      'Title',
    ]);
  });

  it('keeps a nested load failure local and reveals its technical details', async () => {
    const failure: ExplorerError = {
      kind: 'decoding',
      message: 'Zesty returned model fields in an unsupported shape.',
      diagnostic: {
        operation: 'load-collection-schema',
        requestUrl: safeRequestUrl(
          'https://8-fixture-instance.api.zesty.io/v1/content/models/6-fixture-children/fields?lang=en-US',
        ),
        responseStatus: 200,
        issues: [{ path: '$.data', expected: 'array', received: 'object' }],
      },
    };
    const { rerender } = render(
      rootTable({
        loadedView: viewOf([root, rootSchema, generated.parents], [child, failure, failure]),
      }),
    );
    fireEvent.click(screen.getAllByRole('button', { name: /^Expand relationships for/ })[0]!);

    expect(await screen.findByText(/Children: Zesty returned model fields/)).toBeVisible();
    expect(screen.queryByText('Loading collection schema')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Technical details' }));
    const technicalDetails = screen.getByLabelText('Technical error details');
    expect(technicalDetails).toHaveTextContent('Loading collection schema');
    expect(technicalDetails).toHaveTextContent('$.data');

    expect(within(rootRegion()).getByText('Children couldn’t load.')).toBeVisible();
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Retry' }));
    rerender(rootTable());
    const nested = screen.getByRole('region', { name: 'Children related items' });
    expect(document.activeElement).toContainElement(nested);
    expect(rootRegion()).toContainElement(document.activeElement as HTMLElement);
  });

  it('shows the name first, then the ZUID, in root and nested tables, and lets the user hide it', async () => {
    render(rootTable());

    expect(headerNames(rootRegion()).slice(1)).toEqual(['Title', 'ZUID', 'Status', 'Child key']);
    const columnsButton = within(rootRegion()).getByRole('button', {
      name: 'Choose visible columns',
    });
    fireEvent.click(columnsButton);
    const zuid = await screen.findByRole('option', { name: 'ZUID' });
    expect(zuid).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(zuid);
    expect(within(rootRegion()).queryByRole('columnheader', { name: 'ZUID' })).toBeNull();
    expect(columnsButton).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(columnsButton);

    const nestedTable = await expandFirstParent();
    expect(headerNames(nestedTable).slice(1)).toEqual(['Title', 'ZUID', 'Status', 'Parent key']);
    fireEvent.click(within(nestedTable).getByRole('button', { name: 'Choose Children columns' }));
    expect((await screen.findAllByRole('option'))[0]).toHaveAccessibleName('Title');
  });

  it('keeps the column search while its matches are toggled', async () => {
    render(rootTable());
    fireEvent.click(screen.getByRole('button', { name: 'Choose visible columns' }));
    const search = await screen.findByRole('combobox', { name: 'Search columns' });
    // Any word order, over labels and API names.
    fireEvent.change(search, { target: { value: 'key child' } });
    const option = await screen.findByRole('option', { name: 'Child key' });
    fireEvent.click(option);
    expect(option).toHaveAttribute('aria-selected', 'false');
    expect(search).toHaveValue('key child');
    expect(screen.getAllByRole('option')).toEqual([option]);
  });

  it('preserves an explicit choice to hide every data column', async () => {
    render(
      rootTable({
        treeRoot: { ...root, presentation: { ...root.presentation, visibleColumns: [] } },
      }),
    );
    expect(screen.queryByRole('columnheader', { name: 'Title' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Choose visible columns' }));
    expect(await screen.findByRole('option', { name: 'Title' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(screen.getByRole('option', { name: 'ZUID' })).toHaveAttribute('aria-selected', 'false');
  });

  it('does not guess a Manager item URL for an unrecognized collection type', () => {
    const otherReference = { ...root.reference, area: 'other' as const };
    render(
      rootTable({
        reference: otherReference,
        treeRoot: { ...root, reference: otherReference, children: [] },
      }),
    );

    expect(screen.getAllByRole('button', { name: /Open details for/ })).toHaveLength(5);
    expect(screen.queryByRole('link', { name: /in Zesty Manager/ })).not.toBeInTheDocument();
  });

  it('exports the root table with a related collection summed up in each row', async () => {
    render(rootTable());

    fireEvent.click(within(rootRegion()).getByRole('button', { name: 'Export Parents' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Children' }));
    const file = await savedFile(() =>
      fireEvent.click(screen.getByRole('button', { name: 'Download CSV' })),
    );

    expect(file.name).toMatch(/^parents_latest_en-us_\d{4}-\d{2}-\d{2}\.csv$/);
    expect(file.text).toBe(
      [
        'Title,ZUID,Child key,Children',
        ...[4, 3, 2, 1, 0].map(
          (n) => `Parent ${n},${generated.parents.items[n]!.id},group-00${n},Child ${n}`,
        ),
        '',
      ].join('\r\n'),
    );
  });

  it('keeps Export in its place, disabled with a reason, until a file can be right', () => {
    const { rerender } = render(rootTable({ waitingFor: 'related collections' }));
    const button = within(rootRegion()).getByRole('button', { name: 'Export Parents' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription('Export waits for the related collections to load.');
    fireEvent.click(button);
    expect(screen.queryByRole('dialog', { name: 'Export Parents' })).toBeNull();

    rerender(rootTable());
    fireEvent.click(button);
    expect(screen.getByRole('dialog', { name: 'Export Parents' })).toBeInTheDocument();
  });

  it("exports a nested table across every root item, naming each row's parent", async () => {
    render(rootTable({ viewFilters: [titleIs('Parent 1')] }));

    const parent = generated.parents.items[1]!;
    fireEvent.click(screen.getByRole('button', { name: `Expand relationships for ${parent.id}` }));
    const nested = await screen.findByRole('region', { name: 'Children related items' });
    fireEvent.click(within(nested).getByRole('button', { name: 'Export Children' }));
    fireEvent.click(await screen.findByRole('button', { name: 'All parents' }));
    const file = await savedFile(() =>
      fireEvent.click(screen.getByRole('button', { name: 'Download CSV' })),
    );

    expect(file.text).toBe(
      [
        'Parents ZUID,Parents,Title,ZUID,Parent key',
        `${parent.id},Parent 1,Child 1,${generated.children.items[1]!.id},group-001`,
        '',
      ].join('\r\n'),
    );
  });
});

function titleIs(title: string): ViewFilter {
  return { id: 'title', nodePath: [], fieldPath: ['title'], operator: 'equals', value: title };
}

// Runs `download` and returns the file it handed to the browser to save.
async function savedFile(download: () => void): Promise<{ name: string; text: string }> {
  let blob: Blob | undefined;
  let name = '';
  // jsdom has no object URLs, so the test lends them and takes them back.
  URL.createObjectURL = (object: Blob | MediaSource) => {
    if (object instanceof Blob) blob = object;
    return 'blob:export';
  };
  URL.revokeObjectURL = () => undefined;
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    name = this.download;
  });
  try {
    download();
    await vi.waitFor(() => expect(blob, 'the downloaded file').toBeDefined());
  } finally {
    click.mockRestore();
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
  if (!blob) throw new Error('Nothing was downloaded');
  return { name, text: await blob.text() };
}
