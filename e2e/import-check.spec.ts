import { expect, test, type Page } from '@playwright/test';
import { pasteUrl, signIn } from './helpers';
import { installImportFixture, instanceUrl, storesCsv } from './import-check-fixtures';

async function checkStoresCsv(page: Page, csv = storesCsv()): Promise<readonly string[]> {
  const requests = await installImportFixture(page);
  await signIn(page);
  await pasteUrl(page, instanceUrl);
  await page.getByRole('tab', { name: 'Import check' }).click();
  await expect(page.getByRole('combobox', { name: 'Collection to import into' })).toHaveValue(
    'Store locations',
  );
  await page.getByLabel('CSV file to check').setInputFiles({
    name: 'stores.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf8'),
  });
  return requests;
}

const summary = (page: Page) => page.getByRole('navigation', { name: 'Summary' });
const lines = (page: Page) => page.getByRole('region', { name: 'Lines of stores.csv' });

test('explains why 300 lines become 260 items without writing to Zesty', async ({ page }) => {
  const requests = await checkStoresCsv(page);

  await expect(summary(page)).toContainText('260 items expected');
  await expect(summary(page)).toContainText(
    '300 lines after the header − 28 won’t import − 12 not rows',
  );
  await expect(summary(page).getByRole('heading', { name: /Won’t import/ })).toContainText('−28');
  await expect(
    summary(page).getByRole('heading', { name: /Lines that aren’t rows/ }),
  ).toContainText('−12');

  await summary(page)
    .getByRole('button', { name: /Same URL as an earlier row/ })
    .click();
  await expect(lines(page).getByRole('row')).toHaveCount(9);
  await lines(page)
    .getByRole('button', { name: /^Line 158, row 151:/ })
    .click();
  const details = page.getByRole('complementary', { name: 'Line details' });
  await expect(details).toContainText('“BERLIN-OLD-TOWN” becomes “berlin-old-town”, like row 6.');
  await details.getByRole('button', { name: 'Go to line 7 · row 6' }).click();
  await expect(details.getByRole('heading', { level: 3 })).toHaveText('Line 7 · row 6');
  await expect(lines(page).getByRole('button', { name: /, row 6:/ })).toBeInViewport();

  // Back returns to the line and the reason it was followed from.
  await details.getByRole('button', { name: 'Back to line 158' }).click();
  await expect(details.getByRole('heading', { level: 3 })).toHaveText('Line 158 · row 151');
  await expect(lines(page).getByRole('row')).toHaveCount(9);
  const reason = summary(page).getByRole('button', { name: /Same URL as an earlier row/ });
  await expect(reason).toHaveAttribute('aria-pressed', 'true');

  // The open details follow the arrow keys; Escape closes them, then the reason.
  await expect(lines(page).getByRole('button', { name: /^Line 158,/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(lines(page).getByRole('button', { name: /^Line 170,/ })).toBeFocused();
  await expect(details.getByRole('heading', { level: 3 })).toHaveText(/^Line 170 ·/);
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(reason).toBeFocused();
  await expect(reason).toHaveAttribute('aria-pressed', 'false');

  await page.getByRole('searchbox', { name: 'Search the file' }).fill('line 11');
  await expect(page.getByText('1 match for “line 11”')).toBeVisible();
  await expect(lines(page).getByRole('button', { name: /^Lines 10–11, row 9:/ })).toBeVisible();

  const before = requests.length;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(() => requests.length).toBeGreaterThan(before);
  await expect(summary(page)).toContainText('260 items expected');

  expect(requests.filter((request) => !request.startsWith('GET '))).toEqual([]);
});

test('closes line details when a filter hides their line', async ({ page }) => {
  await checkStoresCsv(page);
  await summary(page).getByRole('button', { name: 'internal_notes' }).click();
  await lines(page)
    .getByRole('button', { name: /^Line 2, row 1:/ })
    .click();
  const details = page.getByRole('complementary', { name: 'Line details' });
  await expect(details.getByRole('heading', { level: 3 })).toHaveText('Line 2 · row 1');

  // Back in Needs attention, line 2 is not listed, so neither are its details.
  await page.getByRole('button', { name: 'Back to the overview' }).click();
  await expect(details).toBeHidden();
  await expect(summary(page).getByRole('button', { name: 'internal_notes' })).toBeFocused();
});

test('shows a long file in pages and opens the page of a line it jumps to', async ({ page }) => {
  const rows = Array.from({ length: 450 }, (_, index) => `Store ${index},Berlin`);
  // The last row gets the URL of row 1.
  await checkStoresCsv(
    page,
    ['name,slug', ...rows.map((row, i) => row.replace('Berlin', `s-${i}`)), 'Again,s-0'].join('\n'),
  );
  await page.getByRole('button', { name: /^All lines/ }).click();
  await expect(lines(page).getByRole('button', { name: /^Line \d+, row/ })).toHaveCount(200);

  const pages = page.getByRole('navigation', { name: 'Pages of lines' });
  await pages.getByRole('button', { name: 'Next' }).click();
  await pages.getByRole('button', { name: 'Next' }).click();
  await expect(pages).toContainText('Page 3 of 3');
  await lines(page)
    .getByRole('button', { name: /^Line 452, row 451:/ })
    .click();
  const details = page.getByRole('complementary', { name: 'Line details' });
  await details.getByRole('button', { name: 'Go to line 2 · row 1' }).click();
  await expect(pages).toContainText('Page 1 of 3');
  await expect(lines(page).getByRole('button', { name: /^Line 2, row 1:/ })).toBeFocused();
  await details.getByRole('button', { name: 'Back to line 452' }).click();
  await expect(pages).toContainText('Page 3 of 3');
});

test('says so when no line needs attention', async ({ page }) => {
  await checkStoresCsv(page, 'name,slug\r\nNew Store,new-store\r\nOther Store,other-store\r\n');
  await expect(summary(page)).toContainText('2 items expected');
  await expect(summary(page)).toContainText('A prediction, not a guarantee');

  await page.getByRole('button', { name: 'Needs attention' }).click();
  await expect(lines(page)).toContainText('Nothing needs attention');
  await lines(page).getByRole('button', { name: 'Show all 2 lines' }).click();
  await expect(lines(page).getByRole('button', { name: /, row 2:/ })).toBeVisible();
});

test('checks the file with the columns mapped like in Zesty', async ({ page }) => {
  await checkStoresCsv(page, storesCsv().replace('name,slug,', 'Store,Link,'));
  await expect(summary(page)).toContainText('0 items expected');
  await expect(summary(page)).toContainText('Store name has no column');

  await page.getByRole('combobox', { name: 'Field for column Store', exact: true }).click();
  await page.getByRole('option', { name: 'Store name' }).click();
  await page.getByRole('combobox', { name: 'Path part column' }).click();
  await page.getByRole('option', { name: 'Link' }).click();

  await expect(summary(page)).toContainText('260 items expected');
  await expect(
    page.getByRole('combobox', { name: 'Field for column Store', exact: true }),
  ).toContainText('Store name');
});

test('keeps the check while another tab is open, and the checked collection in the link', async ({
  page,
}) => {
  await checkStoresCsv(page);
  await expect(summary(page)).toContainText('260 items expected');
  await page.getByRole('tab', { name: 'Explorer' }).click();
  await expect(summary(page)).toBeHidden();
  await page.getByRole('tab', { name: 'Import check' }).click();
  await expect(summary(page)).toContainText('260 items expected');

  const picker = page.getByRole('combobox', { name: 'Collection to import into' });
  await page.getByRole('button', { name: 'Change' }).click();
  await picker.fill('Articles');
  await page.getByRole('option', { name: /^Articles/ }).click();
  await expect(page).toHaveURL(/#view=/);
  await page.reload();
  await expect(picker).toHaveValue('Articles');
});

test('checks a corrected file against the same collection, keeping the mapping', async ({
  page,
}) => {
  await checkStoresCsv(page);
  const city = page.getByRole('combobox', { name: 'Field for column city', exact: true });
  await city.click();
  await page.getByRole('option', { name: 'None' }).click();

  const drop = (name: string, text: string) =>
    page.evaluate(
      ([fileName, content]) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([content], fileName));
        const init = { dataTransfer, bubbles: true, cancelable: true };
        document.body.dispatchEvent(new DragEvent('dragover', init));
        document.body.dispatchEvent(new DragEvent('drop', init));
      },
      [name, text] as const,
    );
  // A file that isn't CSV leaves the results as they are.
  await drop('stores.xlsx', 'PK\u0003\u0004');
  await expect(page.getByText('stores.xlsx isn’t a CSV file.')).toBeVisible();
  await expect(summary(page)).toContainText('260 items expected');

  await drop('stores.csv', storesCsv().split('\r\n').slice(0, 3).join('\r\n'));
  await expect(summary(page)).toContainText('2 items expected');
  await expect(city).toContainText('None');

  // Cancel goes back to the collection and mapping that Change came from.
  const change = page.getByRole('button', { name: 'Change collection' });
  await change.click();
  await page.getByRole('combobox', { name: 'Collection to import into' }).fill('Articles');
  await page.getByRole('option', { name: /^Articles/ }).click();
  await page.keyboard.press('Escape');
  await expect(change).toBeFocused();
  await expect(city).toContainText('None');
});
