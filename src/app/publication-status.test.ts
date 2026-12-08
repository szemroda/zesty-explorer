import { describe, expect, it } from 'vitest';
import type { ItemPublishing, ModelPublishing } from '../domain';
import { currentPublishings, publicationStatus } from './publication-status';

const now = new Date('2026-09-23T12:00:00Z');
const versions = (...numbers: number[]) => numbers.map((number) => ({ number }));

describe('publicationStatus', () => {
  it('identifies the latest, published, and next scheduled versions independently', () => {
    const publishings: ItemPublishing[] = [
      { version: 5, active: true },
      { version: 8, active: false, publishAt: '2026-10-05T12:00:00Z' },
      { version: 7, active: false, publishAt: '2026-10-01T12:00:00Z' },
    ];

    expect(publicationStatus(8, versions(5, 7, 8), publishings, now)).toEqual({
      latestSaved: 8,
      currentlyPublished: 5,
      nextScheduled: { version: 7, publishAt: '2026-10-01T12:00:00Z' },
    });
  });

  it('keeps matching saved and published versions distinct and omits absent publication', () => {
    expect(publicationStatus(8, versions(8), [{ version: 8, active: true }], now)).toEqual({
      latestSaved: 8,
      currentlyPublished: 8,
    });
    expect(publicationStatus(4, versions(4), [], now)).toEqual({ latestSaved: 4 });
  });
});

describe('currentPublishings', () => {
  it('keeps live and upcoming records per item, newest start first, and drops the ones that ended', () => {
    const record = (
      itemZuid: `7-${string}`,
      version: number,
      publishAt: string,
      unpublishAt?: string,
    ): ModelPublishing => ({
      itemZuid,
      version,
      publishAt,
      ...(unpublishAt ? { unpublishAt } : {}),
    });
    const publishings = currentPublishings(
      [
        // Republished: the first record ended when the second one started.
        record('7-republished', 1, '2026-01-01', '2026-02-01'),
        record('7-republished', 4, '2026-10-01'),
        record('7-republished', 3, '2026-02-01'),
        // Left open by mistake: an older start must not win over version 3.
        record('7-republished', 2, '2026-01-15'),
        record('7-taken-offline', 2, '2026-01-01', '2026-09-01'),
        record('7-ends-later', 5, '2026-01-01', '2026-12-01'),
      ],
      now,
    );

    expect(Object.fromEntries(publishings)).toEqual({
      '7-republished': [
        { version: 4, publishAt: '2026-10-01', active: false },
        { version: 3, publishAt: '2026-02-01', active: true },
        { version: 2, publishAt: '2026-01-15', active: true },
      ],
      '7-ends-later': [
        { version: 5, publishAt: '2026-01-01', unpublishAt: '2026-12-01', active: true },
      ],
    });
    expect(publicationStatus(4, [], publishings.get('7-republished')!, now)).toEqual({
      latestSaved: 4,
      currentlyPublished: 3,
      nextScheduled: { version: 4, publishAt: '2026-10-01' },
    });
  });
});
