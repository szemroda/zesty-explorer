import { describe, expect, it } from 'vitest';
import { stickyColumnCount } from './content-table-model';

describe('stickyColumnCount', () => {
  it.each([
    { scroller: 640, count: 3, because: 'exactly 240px stay free' },
    { scroller: 639, count: 2, because: 'the last pin would leave 239px' },
    { scroller: 200, count: 1, because: 'the row actions always stick' },
    { scroller: undefined, count: 3, because: 'the width is not known yet' },
  ])('sticks $count of 3 columns in $scroller px, as $because', ({ scroller, count }) => {
    expect(stickyColumnCount([100, 200, 100], scroller)).toBe(count);
  });

  it('stops at the first pin that does not fit, so no later one sticks past a gap', () => {
    expect(stickyColumnCount([100, 500, 50], 600)).toBe(1);
  });
});
