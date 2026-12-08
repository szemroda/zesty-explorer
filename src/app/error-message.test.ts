import { expect, it } from 'vitest';
import { describeExplorerError } from './error-message';

// Every kind has its own recovery by construction: `recoveryFor` switches over all of them.
it('keeps the message and points network failures at requests from the browser origin', () => {
  const origin = 'http://localhost:5173';
  const { message, recovery } = describeExplorerError(
    { kind: 'network', message: 'Offline' },
    origin,
  );

  expect(message).toBe('Offline');
  expect(recovery).toContain(origin);
});
