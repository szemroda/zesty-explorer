import { describe, expect, it } from 'vitest';
import { collectionNode, latestScope as latest } from '../test/fixtures';
import { snapshotQueryKey } from './snapshot-state';

describe('snapshotQueryKey', () => {
  it('separates deployment, content state and language, but not items of one collection', () => {
    const { reference } = collectionNode('node-root', '6-model');
    const key = snapshotQueryKey(reference, latest);

    const itemReference = { ...reference, itemZuid: '7-ignored' };
    expect(snapshotQueryKey(itemReference, latest)).toBe(key);
    const variants = [
      snapshotQueryKey({ ...reference, deployment: 'stage' }, latest),
      snapshotQueryKey(reference, { ...latest, state: 'published' }),
      snapshotQueryKey(reference, { ...latest, language: 'de-DE' }),
    ];
    expect(new Set([key, ...variants]).size).toBe(4);
  });
});
