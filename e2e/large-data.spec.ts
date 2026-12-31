import { expect, test } from '@playwright/test';
import { pasteUrl, signIn } from './helpers';
import { installLargeInstance, largeCollectionUrl, largeInstanceUrl } from './large-fixtures';

// Large tables and files render their first part at once and the rest right after. These tests
// press keys in between.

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

test('reaches the last row from the keyboard while a page of rows renders', async ({ page }) => {
  await installLargeInstance(page);
  await signIn(page);
  await pasteUrl(page, largeCollectionUrl);
  await page.getByRole('button', { name: /^Open (?!a collection$|URL$)/ }).click();
  const rows = page.locator('tbody > tr[data-grid-row]');
  await expect(rows).toHaveCount(100);
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('tbody > tr[aria-hidden]')) return;
      observer.disconnect();
      document.body.dataset['rowsAtKey'] =
        `${document.querySelectorAll('tbody > tr[data-grid-row]').length}`;
      const cell = document.querySelector<HTMLElement>('tbody > tr[data-grid-row] [tabindex]')!;
      cell.focus();
      cell.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'End',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    observer.observe(document.querySelector('tbody')!, { childList: true });
  });
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(rows).toHaveCount(100);
  await expect(rows.last().locator(':focus')).toHaveCount(1);
  await expect(page.locator('body')).toHaveAttribute('data-rows-at-key', '30');
});
