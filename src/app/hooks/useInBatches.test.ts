import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useInBatches } from './useInBatches';

describe('useInBatches', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const renderBatches = () =>
    renderHook(({ value, ...options }) => useInBatches(value, options), {
      initialProps: { value: 1, arriving: true, source: 'file' },
    });

  it('shows what arrived every half a second, and the rest once nothing more arrives', () => {
    const { result, rerender } = renderBatches();
    rerender({ value: 2, arriving: true, source: 'file' });
    rerender({ value: 3, arriving: true, source: 'file' });
    expect(result.current).toBe(1);
    act(() => void vi.advanceTimersByTime(500));
    expect(result.current).toBe(3);
    rerender({ value: 4, arriving: true, source: 'file' });
    expect(result.current).toBe(3);
    rerender({ value: 4, arriving: false, source: 'file' });
    expect(result.current).toBe(4);
  });

  it('never shows a value of another source', () => {
    const { result, rerender } = renderBatches();
    rerender({ value: 2, arriving: true, source: 'refreshed file' });
    expect(result.current).toBe(2);
  });
});
