import { expect, test } from '@playwright/test';
import { pasteUrl, signIn } from './helpers';
import {
  installLargeInstance,
  largeCollectionUrl,
  largeInstanceUrl,
  longFileLines,
} from './large-fixtures';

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
      steps[0].focus();
      steps[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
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
  // The last loop of the file, on its last step.
  await expect(page.locator('[data-entry]:focus')).toContainText('400.1');
  await expect(page.locator('[data-line][data-highlighted]').first()).toContainText('s399');
  await expect(page.locator('body')).toHaveAttribute('data-lines-at-focus', '100');
});

test('keeps the place in a long file between presentations, also with wrapped lines', async ({
  page,
}) => {
  await installLargeInstance(page);
  await signIn(page);
  await pasteUrl(page, largeInstanceUrl);
  await page.getByRole('tab', { name: 'Code' }).click();
  await page.getByRole('button', { name: /file-0\.html/ }).click();
  const source = page.getByTestId('code-lines');
  const lines = source.locator('[data-line]');
  await expect(lines).toHaveCount(longFileLines.formatted);
  const top = 1_200 * 24;
  await source.evaluate((element, to) => element.scrollTo({ top: to, behavior: 'instant' }), top);
  await page.getByRole('button', { name: 'As saved', exact: true }).click();
  await expect(lines).toHaveCount(longFileLines.saved);
  await page.getByRole('button', { name: 'Formatted', exact: true }).click();
  await expect(lines).toHaveCount(longFileLines.formatted);
  expect(await source.evaluate((element) => element.scrollTop)).toBe(top);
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

test('shows nothing of a table on the other tabs, and brings it back as it was', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await installLargeInstance(page);
  await signIn(page);
  await pasteUrl(page, largeCollectionUrl);
  await page.getByRole('button', { name: /^Open (?!a collection$|URL$)/ }).click();
  const tab = (name: string) => page.getByRole('tab', { name });
  const dockedScrollbar = page.locator('[data-scroll-dock-bar]');
  await expect(page.locator('tbody > tr[data-grid-row]')).toHaveCount(100);
  await page.evaluate(() => window.scrollTo({ top: 1_000, behavior: 'instant' }));
  await expect(dockedScrollbar).toBeVisible();

  await tab('Code').click();
  await expect(page.getByRole('navigation', { name: 'Code files' })).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(dockedScrollbar).toHaveCount(0);
  // The Code tab is as high as the window, so a hidden table would make the page scroll.
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
  ).toBe(0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+C');
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return (await item.getType('text/html')).text();
  });
  expect(copied).toContain('file-499.');
  expect(copied).not.toContain('<tr');

  await tab('Explorer').click();
  await expect(dockedScrollbar).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(1_000);
});
