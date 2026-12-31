import { expect, test } from '@playwright/test';
import { pasteUrl, signIn } from './helpers';
import { installLargeInstance, largeInstanceUrl } from './large-fixtures';

// A long file renders its first part at once and the rest right after. Keys are pressed in between.

test('reaches the last line from the keyboard while a long file renders', async ({ page }) => {
  await installLargeInstance(page);
  await signIn(page);
  await pasteUrl(page, largeInstanceUrl);
  await page.getByRole('tab', { name: 'Code' }).click();
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const steps = document.querySelectorAll<HTMLElement>(
        '[aria-label="How it works"] [data-entry]',
      );
      if (steps.length === 0) return;
      observer.disconnect();
      document.body.dataset['linesAtFocus'] = `${document.querySelectorAll('[data-line]').length}`;
      steps[steps.length - 1].focus();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole('button', { name: /file-0\.html/ }).click();
  // Not `toBeInViewport`, which holds up the page's own work while it waits for the line.
  await page.waitForFunction(() => {
    const source = document.querySelector('[data-testid="code-lines"]')?.getBoundingClientRect();
    const line = document.querySelector('[data-line][data-highlighted]')?.getBoundingClientRect();
    return source && line && line.top >= source.top && line.bottom <= source.bottom;
  });
  await expect(page.locator('body')).toHaveAttribute('data-lines-at-focus', '100');
});
