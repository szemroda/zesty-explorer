import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog, DialogContent, DialogTitle } from './dialog';
import { SharedTooltip, TooltipTrigger } from './tooltip';

function page({ copied = false, removable = true } = {}) {
  return (
    <>
      <TooltipTrigger text={copied ? 'Copied' : 'Copy'}>copy</TooltipTrigger>
      {removable ? <span data-tooltip="A loop">each</span> : null}
      <TooltipTrigger text={undefined}>silent</TooltipTrigger>
      <p>plain</p>
      <SharedTooltip />
    </>
  );
}

const point = (name: string) => fireEvent.pointerOver(screen.getByText(name));
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
// Mutation observers report in a microtask.
const observed = (change: () => void) =>
  act(() => {
    change();
    return Promise.resolve();
  });
const shownTooltip = () => document.querySelector('[data-slot="tooltip-content"]')?.textContent;

describe('SharedTooltip', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens after a pause, moves to the next trigger at once, and leaves with the pointer', () => {
    render(page());
    point('copy');
    wait(200);
    expect(shownTooltip()).toBeUndefined();
    wait(100);
    expect(shownTooltip()).toBe('Copy');
    point('each');
    wait(0);
    expect(shownTooltip()).toBe('A loop');
    point('plain');
    wait(100);
    expect(shownTooltip()).toBeUndefined();
  });

  it('leaves when the trigger is pressed, and shows nothing for a trigger without text', () => {
    render(page());
    point('copy');
    wait(300);
    fireEvent.pointerDown(document.querySelector('[data-slot="tooltip-content"]')!);
    expect(shownTooltip()).toBe('Copy');
    fireEvent.pointerDown(screen.getByText('copy'));
    expect(shownTooltip()).toBeUndefined();
    point('silent');
    wait(300);
    expect(shownTooltip()).toBeUndefined();
  });

  it('follows the text of its trigger, and leaves when the trigger does', async () => {
    const { rerender } = render(page());
    point('copy');
    wait(300);
    await observed(() => rerender(page({ copied: true })));
    expect(shownTooltip()).toBe('Copied');
    point('each');
    wait(0);
    expect(shownTooltip()).toBe('A loop');
    await observed(() => rerender(page({ removable: false })));
    expect(shownTooltip()).toBeUndefined();
  });

  it('shows text that its trigger gets as it is focused, as a cut file name does', () => {
    function MeasuredName() {
      const [cut, setCut] = useState(false);
      return (
        <TooltipTrigger text={cut ? 'The whole name' : undefined} onFocus={() => setCut(true)}>
          name
        </TooltipTrigger>
      );
    }
    render(
      <>
        <MeasuredName />
        <SharedTooltip />
      </>,
    );
    act(() => screen.getByText('name').focus());
    expect(shownTooltip()).toBe('The whole name');
  });

  it('opens at once on keyboard focus, and leaves on use and on blur', () => {
    render(page());
    const trigger = screen.getByText('copy');
    act(() => trigger.focus());
    expect(shownTooltip()).toBe('Copy');
    // Enter and Space click without a pointer.
    fireEvent.click(trigger);
    expect(shownTooltip()).toBeUndefined();
    act(() => trigger.blur());
    act(() => trigger.focus());
    expect(shownTooltip()).toBe('Copy');
    act(() => trigger.blur());
    expect(shownTooltip()).toBeUndefined();
  });

  it('takes the first Escape, and leaves the next one to the dialog around its trigger', () => {
    const onOpenChange = vi.fn();
    render(
      <>
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent>
            <DialogTitle>History</DialogTitle>
            <TooltipTrigger text="Copy">copy</TooltipTrigger>
          </DialogContent>
        </Dialog>
        <SharedTooltip />
      </>,
    );
    const trigger = screen.getByText('copy');
    act(() => trigger.focus());
    expect(shownTooltip()).toBe('Copy');
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(shownTooltip()).toBeUndefined();
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledOnce();
  });
});
