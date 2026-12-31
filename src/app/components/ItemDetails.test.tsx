import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Effect } from 'effect';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { CollectionSchema, ContentItem } from '../../domain';
import { choose, itemReference } from '../../test/app-helpers';
import type { ItemVersionApi } from '../../zesty-api';
import { ItemDetails } from './ItemDetails';

const currentItem: ContentItem = {
  id: '7-item',
  fields: { title: 'Current title' },
  metadata: { version: 1 },
  raw: { title: 'Current raw title' },
};

const schema: CollectionSchema = {
  modelZuid: '6-model',
  label: 'Articles',
  fields: [
    { id: '12-author', name: 'author', label: 'Written by', kind: 'relationship' },
    // Names the item, so it leads the fields as it leads the table.
    { id: '12-title', name: 'title', label: 'Title', kind: 'text' },
  ],
};

// A saved version of the item with `title` and `raw` content.
const version = (number: number, title = `Title ${number}`, raw: ContentItem['raw'] = {}) => ({
  number,
  item: { ...currentItem, fields: { title }, metadata: { version: number }, raw },
});

// Both version selects keep their lists mounted, so options are looked up in the opened one.
async function openVersionList(select: 'Before' | 'After') {
  const trigger = screen.getByRole('combobox', { name: select });
  fireEvent.click(trigger);
  await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'));
  const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
  if (!list) throw new Error(`The ${select} version list did not open`);
  return list;
}

// Renders the details of `currentItem`; each API source succeeds empty unless overridden.
function renderDetails(api: Partial<ItemVersionApi>, onAuthenticationFailure = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ItemDetails
        api={{
          loadItemVersions: () => Effect.succeed([]),
          loadItemPublishings: () => Effect.succeed([]),
          loadInstanceUsers: () => Effect.succeed([]),
          ...api,
        }}
        reference={itemReference('7-item')}
        sessionToken="session-token"
        credentialRevision="test-credentials"
        item={currentItem}
        schema={schema}
        searchedWords={[]}
        loadedItems={() =>
          new Map([['7-ada', { ...currentItem, id: '7-ada', fields: { name: 'Ada' } }]])
        }
        finalFocus={createRef<HTMLElement>()}
        onClose={vi.fn()}
        onAuthenticationFailure={onAuthenticationFailure}
      />
    </QueryClientProvider>,
  );
}

describe('ItemDetails', () => {
  it('previews the current item and links it to Zesty Manager while history loads', () => {
    renderDetails({ loadItemVersions: () => Effect.never });

    const history = screen.getByRole('region', { name: 'Saved versions' });
    expect(within(history).getByRole('status')).toHaveTextContent('Loading saved versions');
    expect(within(history).queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Version 1' })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Open in Zesty Manager' });
    expect(link).toHaveAttribute(
      'href',
      'https://8-fixture-instance.manager.zesty.io/content/6-model/7-item',
    );
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('switches fields and raw JSON together and shows enriched version statuses', async () => {
    renderDetails({
      loadItemVersions: () =>
        Effect.succeed([
          {
            ...version(2, 'Historical title', { title: 'Historical raw title' }),
            savedAt: '2026-09-22T12:35:00.000Z',
            authorZuid: '5-author',
          },
        ]),
      loadItemPublishings: () =>
        Effect.succeed([
          { version: 2, active: true },
          { version: 2, active: false, publishAt: '2099-09-26T07:30:00.000Z' },
        ]),
      loadInstanceUsers: () =>
        Effect.succeed([{ id: '5-author', firstName: 'Anna', lastName: 'Kowalska' }]),
    });

    const versionTwo = await screen.findByRole('radio', { name: /Version 2/ });
    for (const text of ['Latest saved', 'Currently published', 'Scheduled', /Anna Kowalska/]) {
      expect(within(versionTwo).getByText(text)).toBeInTheDocument();
    }

    fireEvent.click(versionTwo);
    expect(screen.getByRole('heading', { name: 'Version 2' })).toBeInTheDocument();
    expect(screen.getByText('Historical title')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Raw JSON' }));
    expect(screen.getByText(/Historical raw title/)).toBeInTheDocument();
    expect(screen.queryByText(/Current raw title/)).not.toBeInTheDocument();
  });

  it('names, orders, and shows fields like the table, in one version and in a comparison', async () => {
    const saved = (number: number, author: string) => {
      const { item, ...rest } = version(number);
      return { ...rest, item: { ...item, fields: { legacy: 'x', author, title: 'Same' } } };
    };
    renderDetails({
      loadItemVersions: () => Effect.succeed([saved(3, '7-ada'), saved(2, '7-gone')]),
    });
    fireEvent.click(await screen.findByRole('radio', { name: /Version 3/ }));

    const terms = () => screen.getAllByRole('term').map((term) => term.textContent);
    expect(terms().slice(0, 3)).toEqual(['Titletitle', 'Written byauthor', 'legacy']);
    expect(screen.getByText('7-ada').parentElement).toHaveTextContent('Ada 7-ada');
    expect(screen.getByRole('button', { name: 'Copy Written by ZUID' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    expect(terms()[0]).toBe('Written byauthor');
    expect(screen.getByRole('region', { name: 'Content fields' })).toHaveTextContent(
      'v27-gonev3Ada 7-ada',
    );
  });

  it('shows safe diagnostics for a failed source and reports authentication failures', async () => {
    const onAuthenticationFailure = vi.fn();
    renderDetails(
      {
        loadInstanceUsers: () =>
          Effect.fail({
            kind: 'authentication',
            status: 401,
            message: 'The session expired.',
            diagnostic: { operation: 'load-instance-users', responseStatus: 401 },
          }),
      },
      onAuthenticationFailure,
    );

    expect(await screen.findByText('Authors could not load.')).toBeInTheDocument();
    expect(
      screen.getByText('Copy a fresh deployment-specific cookie from Zesty Manager.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Technical details' }));
    expect(screen.getByLabelText('Technical error details')).toHaveTextContent('HTTP status: 401');
    await waitFor(() => expect(onAuthenticationFailure).toHaveBeenCalled());
  });

  it('keeps focus through Retry and says what a search cannot check yet', async () => {
    let online = false;
    renderDetails({
      loadItemVersions: () =>
        Effect.suspend(() =>
          online
            ? Effect.succeed([version(3), version(2)])
            : Effect.fail({ kind: 'network' as const, message: 'Offline.' }),
        ),
      loadItemPublishings: () => Effect.never,
      loadInstanceUsers: () =>
        Effect.suspend(() =>
          online
            ? Effect.succeed([])
            : Effect.fail({ kind: 'network' as const, message: 'Offline.' }),
        ),
    });
    // One notice and one Retry for both failures.
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Saved versions and authors could not load.',
      ),
    );

    online = true;
    const retry = screen.getByRole('button', { name: 'Retry' });
    retry.focus();
    fireEvent.click(retry);
    expect(retry).toHaveTextContent('Retrying…');
    expect(retry).toHaveFocus();
    const search = screen.getByRole('searchbox', { name: 'Search saved versions' });
    await waitFor(() => expect(search).toHaveFocus());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    expect(screen.getByText('Checking publication status…')).toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'published' } });
    expect(
      screen.getByText('No match yet. Still checking publication status…'),
    ).toBeInTheDocument();
  });

  it('lists saved versions before their statuses load and moves through them with arrow keys from one Tab stop', async () => {
    renderDetails({
      loadItemVersions: () => Effect.succeed([version(3), version(2)]),
      loadItemPublishings: () => Effect.never,
      loadInstanceUsers: () => Effect.never,
    });
    const versions = await screen.findByRole('radiogroup', { name: 'Saved versions' });
    const cards = await within(versions).findAllByRole('radio');
    // The version in view, the oldest here, is the one Tab stop.
    expect(cards.map((card) => card.tabIndex)).toEqual([-1, -1, 0]);

    cards[2]!.focus();
    fireEvent.keyDown(cards[2]!, { key: 'ArrowUp' });
    expect(screen.getByRole('heading', { name: 'Version 2' })).toBeInTheDocument();
    expect(screen.getByText('Title 2')).toBeInTheDocument();
    expect(within(versions).getByRole('radio', { name: /Version 2/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(screen.getByRole('heading', { name: 'Version 3' })).toBeInTheDocument();

    const search = screen.getByRole('searchbox', { name: 'Search saved versions' });
    search.focus();
    fireEvent.change(search, { target: { value: 'v2' } });
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(screen.getByRole('heading', { name: 'Version 2' })).toBeInTheDocument();
    expect(search).toHaveFocus();
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(within(versions).getByRole('radio', { name: /Version 2/ })).toHaveFocus();
  });

  it('compares two saved versions as changed fields and a raw JSON diff', async () => {
    const raw = { title: 'Revised raw title' };
    renderDetails({
      loadItemVersions: () =>
        Effect.succeed([
          version(3, 'Revised title', { ...raw, published: true }),
          version(2, 'Revised title', raw),
        ]),
      loadItemPublishings: () => Effect.succeed([{ version: 1, active: true }]),
    });
    await screen.findByRole('radio', { name: /Version 3/ });

    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    const comparison = screen.getByRole('region', { name: 'Version comparison' });
    expect(screen.getByRole('heading', { name: 'Version 1 → 2' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Before' })).toHaveTextContent('Version 1');
    expect(comparison).toHaveTextContent('1 content field differs');
    expect(comparison).not.toHaveTextContent('technical metadata value');
    expect(screen.getByRole('button', { name: 'Copy Title from v1' })).toBeInTheDocument();
    expect(comparison).toHaveTextContent('Current title');
    expect(comparison).toHaveTextContent('Revised title');

    choose(within(await openVersionList('After')).getByRole('option', { name: /Version 3/ }));
    choose(within(await openVersionList('Before')).getByRole('option', { name: /Version 2/ }));
    expect(await screen.findByRole('heading', { name: 'Version 2 → 3' })).toBeInTheDocument();
    // An After that is not newer than Before moves Before along.
    choose(within(await openVersionList('After')).getByRole('option', { name: /Version 2/ }));
    expect(await screen.findByRole('heading', { name: 'Version 1 → 2' })).toBeInTheDocument();
    const beforeList = await openVersionList('Before');
    expect(within(beforeList).queryByRole('option', { name: /Version 3/ })).toBeNull();
    choose(within(beforeList).getByRole('option', { name: /Version 2/ }));
    expect(await screen.findByRole('heading', { name: 'Version 2 → 3' })).toBeInTheDocument();
    expect(comparison).toHaveTextContent('No content field differences');

    fireEvent.click(screen.getByRole('tab', { name: 'Raw JSON' }));
    const rawDiff = screen.getByRole('table', { name: 'Raw JSON comparison' });
    expect(rawDiff).toHaveTextContent('Before · version 2');
    expect(rawDiff).toHaveTextContent('After · version 3');
    expect(rawDiff).toHaveTextContent('"published": true');

    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    expect(screen.getByRole('heading', { name: 'Version 1' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    expect(screen.getByRole('heading', { name: 'Version 2 → 3' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Compare published with latest' }));
    expect(screen.getByRole('heading', { name: 'Version 1 → 3' })).toBeInTheDocument();
  });

  it('shows and hides unchanged lines without losing focus', async () => {
    const raw = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 };
    renderDetails({
      loadItemVersions: () =>
        Effect.succeed([version(3, 'Title', { ...raw, z: 1 }), version(2, 'Title', raw)]),
    });
    fireEvent.click(await screen.findByRole('radio', { name: /Version 3/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Raw JSON' }));

    const diff = screen.getByRole('table', { name: 'Raw JSON comparison' });
    const toggle = screen.getByRole('button', { name: /Show \d+ unchanged lines/ });
    expect(diff).not.toHaveTextContent('"a": 1');
    toggle.focus();
    fireEvent.click(toggle);
    expect(diff).toHaveTextContent('"a": 1');
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveTextContent(/Hide \d+ unchanged lines/);
    fireEvent.click(toggle);
    expect(diff).not.toHaveTextContent('"a": 1');
  });
});
