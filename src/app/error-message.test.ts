import { expect, it } from 'vitest';
import { describeExplorerError } from './error-message';

// `recoveryFor` fails to compile when an error kind has no case of its own.
it('keeps the message and points network failures at requests from the browser origin', () => {
  const origin = 'http://localhost:5173';
  const { message, recovery } = describeExplorerError(
    { kind: 'network', message: 'Offline' },
    origin,
  );

  expect(message).toBe('Offline');
  expect(recovery).toContain(origin);
});
