import { Result } from 'effect';
import { describe, expect, it } from 'vitest';
import { decodeCollectionPage, decodeItemVersions, fixtureCollectionPage } from './index';

const [first] = fixtureCollectionPage.data;

describe('collection snapshot contracts', () => {
  it('decodes content fields separately from technical metadata', () => {
    expect(decodeCollectionPage(fixtureCollectionPage)).toMatchObject(
      Result.succeed({
        items: [
          {
            id: '7-000000-aaaaaa',
            fields: first.data,
            metadata: {
              created: '2026-01-01T12:00:00.000Z',
              modified: '2026-02-01T12:00:00.000Z',
              version: 2,
              workflowStatus: 'ready',
            },
            raw: first,
          },
          { id: '7-000000-bbbbbb' },
        ],
      }),
    );
  });

  it('keeps Zesty timestamps in Created and Modified when metadata repeats those names', () => {
    const meta = { ...first.meta, created: 'extra created', modified: 'extra modified' };
    const [item] = Result.getOrThrow(decodeCollectionPage({ data: [{ ...first, meta }] })).items;

    expect(item!.metadata).toMatchObject({ created: meta.createdAt, modified: meta.updatedAt });
    expect(item!.raw).toMatchObject({ meta });
  });

  it('accepts the empty page Zesty returns past the end of a collection', () => {
    const decoded = decodeCollectionPage({
      data: [],
      _meta: { totalResults: 0, start: 0, offset: 0, limit: 0 },
    });
    expect(decoded).toEqual(Result.succeed({ items: [] }));
  });

  it('returns a typed decoding error for malformed API data without its content', () => {
    const decoded = decodeCollectionPage({
      data: [{ data: { secret: 'private-content-value' }, meta: { ZUID: 4 } }],
      _meta: {},
    });

    const error = Result.flip(decoded).pipe(Result.getOrThrow);

    expect(error.kind).toBe('decoding');
    expect(error.diagnostic?.issues?.[0]).toEqual({
      path: '$.data[0].meta.ZUID',
      expected: 'string',
      received: 'number',
    });
    expect(JSON.stringify(decoded)).not.toContain('private-content-value');
  });

  it('rejects malformed item ZUIDs before branding them', () => {
    const decoded = decodeCollectionPage({
      data: [{ ...first, meta: { ...first.meta, ZUID: 'wrong' } }],
      _meta: {},
    });
    expect(decoded).toMatchObject(Result.fail({ kind: 'decoding' }));
  });

  it('keeps version history usable when an author is null', () => {
    const decoded = decodeItemVersions({
      data: [
        {
          data: { title: 'Saved title' },
          meta: {
            ZUID: '7-versioned-item',
            createdAt: '2026-01-01T12:00:00Z',
            updatedAt: '2026-01-02T12:00:00Z',
            version: 1,
          },
          web: {
            versionZUID: '9-version-one',
            createdAt: '2026-01-02T12:00:00Z',
            createdByUserZUID: null,
          },
        },
      ],
    });

    expect(decoded).toMatchObject(
      Result.succeed([
        { number: 1, savedAt: '2026-01-02T12:00:00Z', item: { fields: { title: 'Saved title' } } },
      ]),
    );
    expect(Result.getOrThrow(decoded)[0]).not.toHaveProperty('authorZuid');
  });
});
