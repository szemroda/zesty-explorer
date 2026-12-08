import { toast } from 'sonner';
import { expect, it, vi } from 'vitest';
import { copyText } from './copy-text';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// App.test.tsx covers a successful copy and its toast ("reveals and copies safe technical details").
it('reports a rejected clipboard write instead of throwing', async () => {
  const writeText = vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

  await expect(copyText('value', 'Copied')).resolves.toBeUndefined();

  expect(toast.error).toHaveBeenCalledWith('Could not copy to clipboard');
  expect(toast.success).not.toHaveBeenCalled();
});
