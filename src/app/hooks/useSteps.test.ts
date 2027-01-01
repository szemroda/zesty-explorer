import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSteps } from './useSteps';

const sizes = { total: 100, first: 30, step: 35 };

function renderSteps() {
  return renderHook(({ list }) => useSteps(list, sizes), { initialProps: { list: 'first list' } });
}

const nextStep = () =>
  act(() => {
    vi.advanceTimersToNextFrame().advanceTimersByTime(1);
  });

describe('useSteps', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('goes on to the end while other updates arrive, e.g. answers to requests', () => {
    const { result, rerender } = renderSteps();
    const counts = [result.current.count];
    for (let step = 0; step < 2; step += 1) {
      rerender({ list: 'first list' });
      nextStep();
      counts.push(result.current.count);
    }
    expect(counts).toEqual([30, 65, 100]);
  });

  it('starts again for another list', () => {
    const { result, rerender } = renderSteps();
    nextStep();
    rerender({ list: 'second list' });
    expect(result.current.count).toBe(30);
    nextStep();
    expect(result.current.count).toBe(65);
  });

  it('starts again on return to a list from one too short for steps', () => {
    const { result, rerender } = renderHook(
      ({ list, total }) => useSteps(list, { ...sizes, total }),
      { initialProps: { list: 'long', total: 100 } },
    );
    nextStep();
    nextStep();
    rerender({ list: 'short', total: 1 });
    rerender({ list: 'long', total: 100 });
    expect(result.current.count).toBe(30);
  });

  it('completes the list at once when a key needs a later item', () => {
    const { result } = renderSteps();
    act(() => result.current.complete());
    expect(result.current.count).toBeGreaterThanOrEqual(sizes.total);
  });
});
