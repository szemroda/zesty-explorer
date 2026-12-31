import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// jsdom has no layout, so there is nothing to scroll. Tests that run in Node have no window.
if (typeof window !== 'undefined') {
  window.scrollTo = () => undefined;
  window.scrollBy = () => undefined;
  Element.prototype.scrollBy = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
  // Nor does it animate.
  Element.prototype.animate = () => ({}) as Animation;
}

// Vitest globals are off, so Testing Library cannot register its own cleanup.
afterEach(cleanup);
