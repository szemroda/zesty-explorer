import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { createScrollDock, dockBarHeight, ScrollDockContext, type DockBar } from '../scroll-dock';
import { TooltipTrigger } from './ui/tooltip';

interface ScrollDockProviderProps {
  readonly children: ReactNode;
  /** Whether the tables are on screen, not on a hidden tab. */
  readonly shown: boolean;
  /** The page's sticky header; table headers stick below it. */
  readonly pageHeader: RefObject<HTMLElement | null>;
  /** Height of what sticks to the window's bottom edge below the bars, or 0. */
  readonly bottomInset: number;
}

const noBars: readonly DockBar[] = [];

/**
 * Keeps every table's horizontal scrollbar and header row within reach. While a registered table
 * overflows sideways and its own scrollbar is below the window edge, a synced copy of that
 * scrollbar docks at the bottom of the window, aligned to the table. Nested tables' bars stack
 * above their parents' bars, in the same order as the tables' bottom edges. Header rows stick
 * below the page header the same way, nested tables' headers below their parents'.
 */
export function ScrollDockProvider({
  children,
  shown,
  pageHeader,
  bottomInset,
}: ScrollDockProviderProps) {
  const [measuredBars, setBars] = useState<readonly DockBar[]>([]);
  const [{ dock, start, setBottomInset }] = useState(() =>
    // Its height, not where it is: the end of a page that just got shorter pushes it off screen.
    createScrollDock(setBars, () => pageHeader.current?.getBoundingClientRect().height ?? 0),
  );

  const bars = shown ? measuredBars : noBars;
  useEffect(() => (shown ? start() : undefined), [shown, start]);
  useEffect(() => setBottomInset(bottomInset), [bottomInset, setBottomInset]);
  // Focus scrolls clear of what sticks to the window's edges, and notices stay above it.
  const covered = bottomInset + bars.length * dockBarHeight;
  useEffect(() => {
    const { style } = document.documentElement;
    style.scrollPaddingBottom = `${covered}px`;
    return () => void style.removeProperty('scroll-padding-bottom');
  }, [covered]);
  const noticeInset = Math.max(covered + 8, bottomInset > 0 ? 72 : 24);

  return (
    <ScrollDockContext value={dock}>
      {children}
      {/* Set on the elements that read them: on the page, a change would restyle every element. */}
      <style>
        {`[data-sticky-pagination] { --covered-bottom: ${covered}px; }
        [data-sonner-toaster] { --notice-inset: ${noticeInset}px; }`}
      </style>
      {bars.length > 0
        ? createPortal(
            <div
              className="pointer-events-none fixed inset-x-0 z-20 flex flex-col-reverse items-start"
              style={{ bottom: bottomInset }}
            >
              {bars.map((bar) => (
                <DockedScrollbar key={bar.entry.id} bar={bar} />
              ))}
            </div>,
            document.body,
          )
        : null}
    </ScrollDockContext>
  );
}

// A scrollbar-only copy of one table's scroller; scrolling either one moves the other.
function DockedScrollbar({ bar }: { readonly bar: DockBar }) {
  const proxy = useRef<HTMLDivElement>(null);
  const { scroller, label } = bar.entry;

  // Stops before the bar leaves the page: a removed bar scrolls to 0, which the table must not follow.
  useLayoutEffect(() => {
    const element = proxy.current;
    if (!element) return;
    const fromScroller = () => {
      if (Math.abs(element.scrollLeft - scroller.scrollLeft) >= 1) {
        element.scrollLeft = scroller.scrollLeft;
      }
    };
    const fromProxy = () => {
      if (Math.abs(element.scrollLeft - scroller.scrollLeft) >= 1) {
        scroller.scrollLeft = element.scrollLeft;
      }
    };
    scroller.addEventListener('scroll', fromScroller, { passive: true });
    element.addEventListener('scroll', fromProxy, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', fromScroller);
      element.removeEventListener('scroll', fromProxy);
    };
  }, [scroller]);

  // A new bar, or a resized table, starts the bar's thumb where the table is scrolled.
  useEffect(() => {
    if (proxy.current) proxy.current.scrollLeft = scroller.scrollLeft;
  }, [scroller, bar.width, bar.scrollWidth]);

  return (
    <TooltipTrigger
      text={`Scroll ${label} sideways`}
      render={
        <div
          ref={proxy}
          aria-hidden="true"
          tabIndex={-1}
          data-scroll-dock-bar={label}
          className="pointer-events-auto overflow-x-scroll overflow-y-hidden border-t border-divider-emphasis bg-panel-raised/95 shadow-[0_-6px_16px_rgb(0_0_0/0.35)] backdrop-blur-sm [scrollbar-color:var(--content-subtle)_transparent] [scrollbar-width:thin]"
          style={{ marginLeft: bar.left, width: bar.width, height: dockBarHeight }}
        />
      }
    >
      <div style={{ width: bar.scrollWidth, height: 1 }} />
    </TooltipTrigger>
  );
}
