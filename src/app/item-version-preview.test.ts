import { describe, expect, it } from 'vitest';
import { fixtureItem, type ContentItemVersion } from '../domain';
import {
  buildVersionPreviewOptions,
  searchVersionOptions,
  type BuildVersionPreviewOptionsInput,
} from './item-version-preview';

const item = (version: number, title: string) =>
  fixtureItem('7-versioned-item', { title }, { version, modified: `2026-09-2${version}T10:00Z` });
const version = (number: number, authorZuid: `5-${string}`): ContentItemVersion => ({
  number,
  savedAt: `2026-09-2${number}T10:00Z`,
  authorZuid,
  item: item(number, `Version ${number}`),
});
const [two, three] = [version(2, '5-author-two'), version(3, '5-author-three')];

const build = (input: Partial<BuildVersionPreviewOptionsInput>) =>
  buildVersionPreviewOptions({
    currentItem: item(3, 'Version 3'),
    versions: [three],
    publishings: [],
    users: [
      { id: '5-author-two', firstName: 'Taylor', lastName: 'Ng', email: 't@example.test' },
      // Only part of a name, so the email names the author.
      { id: '5-author-three', firstName: 'Morgan', email: 'editor@example.test' },
    ],
    usersState: 'ready',
    now: new Date('2026-09-24T12:00Z'),
    ...input,
  });

describe('item version preview', () => {
  it('builds one enriched, descending history and preserves the current table version', () => {
    const options = build({
      currentItem: item(1, 'Current table content'),
      versions: [two, three],
      publishings: [
        { version: 2, active: true },
        { version: 3, active: false, publishAt: '2026-10-03T12:00Z' },
        { version: 3, active: false, publishAt: '2026-10-01T12:00Z' },
        { version: 3, active: false, publishAt: '2026-10-02T12:00Z', unpublishAt: '2026-10-04' },
        { version: 1, active: false, publishAt: '2026-01-01T12:00Z' },
      ],
    });

    expect(options).toMatchObject([
      {
        number: 3,
        author: 'editor@example.test',
        authorState: 'resolved',
        latestSaved: true,
        currentlyPublished: false,
        scheduledAt: '2026-10-01T12:00Z',
        additionalSchedules: 2,
        currentInView: false,
      },
      { number: 2, author: 'Taylor Ng', currentlyPublished: true, latestSaved: false },
      {
        number: 1,
        savedAt: '2026-09-21T10:00Z',
        currentInView: true,
        authorState: 'unavailable',
        additionalSchedules: 0,
        item: { fields: { title: 'Current table content' } },
      },
    ]);
  });

  it('keeps the version response authoritative when the table row has the same version number', () => {
    expect(build({ currentItem: item(3, 'Current table content') })).toMatchObject([
      {
        savedAt: '2026-09-23T10:00Z',
        item: { fields: { title: 'Version 3' } },
        currentInView: true,
      },
    ]);
  });

  it('marks unresolved authors as loading and searches numbers, authors, and statuses', () => {
    const [option] = build({
      publishings: [{ version: 3, active: false, publishAt: '2026-10-03T12:00Z' }],
      users: [],
      usersState: 'loading',
    });
    const matches = (query: string) => searchVersionOptions([option!], query).length > 0;

    expect(option?.authorState).toBe('loading');
    expect(['version 3', 'latest', 'scheduled', 'published'].map(matches)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(searchVersionOptions([{ ...option!, author: 'Morgan Lee' }], 'morgan')).toHaveLength(1);
  });

  it('finds an exact version number first, or alone when it is written as a version', () => {
    const options = build({
      versions: [17, 7, 3].map((number) => version(number, '5-author-two')),
    });
    const found = (query: string) =>
      searchVersionOptions(options, query).map((option) => option.number);

    expect(found('7')).toEqual([7, 17]);
    expect(found('v7')).toEqual([7]);
    expect(found('Version 17')).toEqual([17]);
  });
});
