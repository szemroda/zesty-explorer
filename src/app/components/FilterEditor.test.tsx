import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  collectionItemLimit,
  type CollectionNode,
  type CollectionSchema,
  type ContentItem,
  type ItemZuid,
  type ViewFilter,
} from '../../domain';
import { choose } from '../../test/app-helpers';
import { collectionNode, latestScope } from '../../test/fixtures';
import { buildLoadedViewGraph, rootLoadedView, type LoadedView } from '../load-view';
import { tableFilterContext } from '../table-filter-context';
import { AddFilterButton, FilterChipRow, SearchButton } from './FilterEditor';

const node = { ...collectionNode('node-articles', '6-articles'), name: 'Articles' };
const schema: CollectionSchema = {
  modelZuid: '6-articles',
  label: 'Articles',
  fields: [
    {
      id: '12-state',
      name: 'state',
      label: 'State',
      kind: 'text',
      options: [
        { value: 'draft', label: 'Draft' },
        { value: 'review', label: 'In review' },
      ],
    },
    { id: '12-score', name: 'score', label: 'Score', kind: 'number' },
    { id: '12-published', name: 'published', label: 'Published', kind: 'date' },
  ],
};
const items: readonly ContentItem[] = ['review', 'review', 'draft'].map((value, index) => ({
  id: `7-${index}` as ItemZuid,
  fields: { state: value },
  metadata: {},
  raw: {},
}));
const loadedView = rootLoadedView(node, latestScope, {
  schema,
  itemLimit: collectionItemLimit,
  snapshot: {
    id: 'snapshot-articles',
    instanceZuid: node.reference.instanceZuid,
    modelZuid: node.reference.modelZuid,
    state: 'latest',
    language: 'en-US',
    items,
    itemsById: new Map(items.map((item) => [item.id, item])),
    partial: false,
  },
});
const draftState: ViewFilter = {
  id: 'f1',
  nodePath: [],
  fieldPath: ['state'],
  operator: 'one-of',
  value: ['draft'],
};

interface ControlsProps {
  readonly freeText?: string;
  readonly filters?: readonly ViewFilter[];
  readonly onChange?: (freeText: string, filters: readonly ViewFilter[]) => void;
  readonly itemIds?: readonly ItemZuid[];
  readonly tree?: CollectionNode;
  readonly view?: LoadedView;
}

// Renders the "Add view filter" toolbar button, or the chip row, of the Articles view filters.
function renderControls(
  part: 'toolbarButton' | 'searchButton' | 'chipRow',
  {
    freeText = '',
    filters = [],
    onChange = vi.fn(),
    itemIds = items.map((item) => item.id),
    tree = node,
    view = loadedView,
  }: ControlsProps = {},
) {
  const context = tableFilterContext({
    node: tree,
    root: tree,
    label: 'View filter',
    subject: 'Articles',
    loadedView: view,
    contentScope: latestScope,
    graph: buildLoadedViewGraph(tree, view, latestScope),
    itemIds,
    freeText,
    filters,
    onChange,
  });
  const button = { current: null };
  render(
    part === 'searchButton' ? (
      <SearchButton {...context} searchLabel="Search Articles" shortcut />
    ) : part === 'toolbarButton' ? (
      <AddFilterButton {...context} addLabel="Add view filter" buttonRef={button} />
    ) : (
      <FilterChipRow {...context} heading="View filters" filterButton={button} />
    ),
  );
}

// Opens the toolbar editor and types `search` into its field picker.
async function searchFields(props: ControlsProps, search: string) {
  renderControls('toolbarButton', props);
  fireEvent.click(screen.getByRole('button', { name: 'Add view filter' }));
  fireEvent.change(await screen.findByRole('combobox', { name: 'View filter field' }), {
    target: { value: search },
  });
}

// Picks `field` in the toolbar editor the way a user does: type its label, choose it.
async function addFromToolbar(props: ControlsProps, field: string) {
  await searchFields(props, field);
  choose(await screen.findByRole('option', { name: new RegExp(`^${field}`) }));
}

describe('table filter controls', () => {
  it('adds a filter on a picked option, counting only the rows of its own table', async () => {
    const onChange = vi.fn();
    // Leaves out the only draft row, so Draft is still offered with no rows.
    await addFromToolbar({ onChange, itemIds: ['7-0', '7-1'] }, 'State');

    const review = await screen.findByRole('checkbox', { name: 'In review (2)' });
    expect(screen.getByRole('checkbox', { name: 'Draft (0)' })).toBeInTheDocument();
    expect(screen.getByText('Across 2 items')).toBeInTheDocument();
    fireEvent.click(review);
    fireEvent.keyDown(review, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('', [
      expect.objectContaining({
        nodePath: [],
        fieldPath: ['state'],
        operator: 'one-of',
        value: ['review'],
      }),
    ]);
  });

  it('keeps a typed value when the field changes only if the new field can hold it', async () => {
    await addFromToolbar({}, 'Published');
    fireEvent.change(screen.getByLabelText('View filter value'), {
      target: { value: '2026-01-31' },
    });
    const pick = async (field: string) => {
      const picker = screen.getByRole('combobox', { name: 'View filter field' });
      fireEvent.click(screen.getByRole('button', { name: 'Show fields' }));
      fireEvent.change(picker, { target: { value: field } });
      choose(await screen.findByRole('option', { name: new RegExp(`^${field}`) }));
    };

    await pick('Score');
    expect(screen.getByLabelText('View filter value')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('View filter value'), { target: { value: '12' } });
    await pick('Any field');
    expect(screen.getByLabelText('View filter value')).toHaveValue('12');
  });

  it('edits the search from the Search button', async () => {
    const onChange = vi.fn();
    renderControls('searchButton', { freeText: 'bottom', filters: [draftState], onChange });
    fireEvent.keyDown(document.body, { key: '/' });

    const value = await screen.findByRole('textbox', { name: 'View filter value' });
    expect(value).toHaveValue('bottom');
    expect(screen.getByRole('button', { name: 'Update search' })).toBeVisible();
    fireEvent.change(value, { target: { value: 'top' } });
    fireEvent.keyDown(value, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('top', [draftState]);
  });

  it('clears the search when its text is emptied', async () => {
    const onChange = vi.fn();
    renderControls('searchButton', { freeText: 'bottom', filters: [draftState], onChange });
    fireEvent.keyDown(document.body, { key: '/' });
    const value = await screen.findByRole('textbox', { name: 'View filter value' });
    fireEvent.change(value, { target: { value: ' ' } });
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeVisible();
    fireEvent.keyDown(value, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('', [draftState]);
  });

  it('counts beside the search and the other filters, not the one being edited', async () => {
    const noScore: ViewFilter = {
      id: 'f2',
      nodePath: [],
      fieldPath: ['score'],
      operator: 'is-empty',
    };
    renderControls('chipRow', { freeText: 'review', filters: [draftState, noScore] });
    fireEvent.click(screen.getByRole('button', { name: 'Edit filter State is Draft' }));

    expect(await screen.findByRole('checkbox', { name: 'Draft (0)' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'In review (2)' })).toBeInTheDocument();
    expect(screen.getByText('Across 2 items matching the other filters')).toBeInTheDocument();
  });

  it('edits a chip filter in place instead of adding another', async () => {
    const onChange = vi.fn();
    renderControls('chipRow', { filters: [draftState], onChange });
    fireEvent.click(screen.getByRole('button', { name: 'Edit filter State is Draft' }));

    expect(await screen.findByRole('checkbox', { name: 'Draft (1)' })).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: 'In review (2)' }));
    fireEvent.click(screen.getByRole('button', { name: /Update/ }));

    expect(onChange).toHaveBeenCalledWith('', [{ ...draftState, value: ['draft', 'review'] }]);
  });

  it('removes a chip with Delete or Backspace, moving focus to the chip beside it', () => {
    const onChange = vi.fn();
    const second = { ...draftState, id: 'f2', value: ['review'] };
    renderControls('chipRow', { filters: [draftState, second], onChange });
    const remove = (state: string) =>
      screen.getByRole('button', { name: `Remove filter State is ${state}` });

    fireEvent.keyDown(remove('Draft'), { key: 'Delete', repeat: true });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(remove('Draft'), { key: 'Delete' });
    expect(onChange).toHaveBeenLastCalledWith('', [second]);
    expect(remove('In review')).toHaveFocus();
    fireEvent.keyDown(remove('In review'), { key: 'Backspace' });
    expect(onChange).toHaveBeenLastCalledWith('', [draftState]);
    expect(remove('Draft')).toHaveFocus();
  });

  it('lists the search as the first chip; removing it clears only the search, Clear all clears both', () => {
    const onChange = vi.fn();
    renderControls('chipRow', { freeText: 'bottom', filters: [draftState], onChange });

    expect(
      screen
        .getAllByRole('button', { name: /^Edit filter/ })
        .map((chip) => chip.getAttribute('aria-label')),
    ).toEqual(['Edit filter Any field contains “bottom”', 'Edit filter State is Draft']);
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove filter Any field contains “bottom”' }),
    );
    expect(onChange).toHaveBeenLastCalledWith('', [draftState]);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(onChange).toHaveBeenLastCalledWith('', []);
  });

  it('saves "Any field" from the toolbar as the search, keeping the filters', async () => {
    const onChange = vi.fn();
    renderControls('toolbarButton', { filters: [draftState], onChange });
    fireEvent.click(screen.getByRole('button', { name: 'Add view filter' }));
    // Enter on the empty picker takes its first field, "Any field".
    fireEvent.keyDown(await screen.findByRole('combobox', { name: 'View filter field' }), {
      key: 'Enter',
    });
    const value = await screen.findByRole('textbox', { name: 'View filter value' });
    fireEvent.change(value, { target: { value: 'bottom' } });
    fireEvent.keyDown(value, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('bottom', [draftState]);
  });

  it('finds fields by every typed word, own names before collection names', async () => {
    const sections = { ...collectionNode('node-sections', '6-sections'), name: 'Sections' };
    const tree = { ...node, children: [sections] };
    const view: LoadedView = {
      ...loadedView,
      schemas: new Map([
        [
          node.id,
          {
            ...schema,
            fields: [
              { id: '12-count', name: 'sectionCount', label: 'Section count', kind: 'number' },
            ],
          },
        ],
        [
          sections.id,
          {
            modelZuid: '6-sections',
            label: 'Sections',
            fields: [{ id: '12-heading', name: 'heading', label: 'Heading', kind: 'text' }],
          },
        ],
      ]),
    };
    await searchFields({ tree, view }, 'section');
    const options = () => screen.getAllByRole('option').map((option) => option.textContent);

    await waitFor(() =>
      expect(options()).toEqual(['Section countnumber', 'Sections › Headingtext']),
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'View filter field' }), {
      target: { value: ' head  sect' },
    });
    await waitFor(() => expect(options()).toEqual(['Sections › Headingtext']));
  });

  it('opens a legacy date "equals" filter as "on" with its timestamp editable as text', () => {
    const legacy: ViewFilter = {
      id: 'd1',
      nodePath: [],
      fieldPath: ['published'],
      operator: 'equals',
      value: '2026-01-31 12:00:00',
    };
    renderControls('chipRow', { filters: [legacy] });
    fireEvent.click(
      screen.getByRole('button', { name: 'Edit filter Published on 2026-01-31 12:00:00' }),
    );

    expect(screen.getByRole('combobox', { name: 'View filter condition' })).toHaveTextContent('on');
    const value = screen.getByRole('textbox', { name: 'View filter value' });
    expect(value).toHaveValue('2026-01-31 12:00:00');
    expect(value).toHaveAttribute('type', 'text');
  });

  it('reports a missing upper bound on the upper input and focuses it', async () => {
    await addFromToolbar({}, 'Score');
    fireEvent.click(screen.getByRole('combobox', { name: 'View filter condition' }));
    choose(await screen.findByRole('option', { name: 'between' }));
    const lower = screen.getByRole('textbox', { name: 'View filter lower value' });
    fireEvent.change(lower, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /Add filter/ }));

    const upper = screen.getByRole('textbox', { name: 'View filter upper value' });
    expect(screen.getByRole('alert')).toHaveTextContent('Enter an upper value.');
    expect(upper).toHaveFocus();
    expect(upper).toHaveAttribute('aria-invalid', 'true');
    expect(lower).not.toHaveAttribute('aria-invalid');
  });
});
