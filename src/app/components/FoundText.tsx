import { useMemo, useRef, type ReactNode } from 'react';
import { termsPattern } from '../picker-list';
import { useTextHighlight } from '../hooks/useTextHighlight';

/** Tints the searched `words` in its text: all of it, or only in elements that match `selector`. */
export function FoundText({
  words,
  selector = '[data-found-text]',
  className,
  children,
}: {
  readonly words: readonly string[];
  readonly selector?: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const pattern = useMemo(() => (words.length > 0 ? termsPattern(words) : undefined), [words]);
  useTextHighlight(container, selector, pattern);
  return (
    <div ref={container}>
      <div data-found-text="" className={className}>
        {children}
      </div>
    </div>
  );
}
