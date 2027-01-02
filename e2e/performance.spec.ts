import { expect, test, type Locator, type Page } from '@playwright/test';
import { pasteUrl, signIn } from './helpers';
import {
  installLargeInstance,
  largeCollectionUrl,
  largeInstanceUrl,
  longFileLines,
} from './large-fixtures';

interface BrowserMetrics {
  readonly longTasks: number[];
  readonly usedJSHeapSize?: number;
}

function percentile(samples: readonly number[], percentage: number): number {
  const sorted = [...samples].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * percentage) - 1)] ?? 0;
}

// Opens the root search in the filter editor: its chip once set, otherwise Filter → "Any field".
async function openSearch(page: Page): Promise<Locator> {
  const chip = page.getByRole('button', { name: /^Edit filter Search:/ });
  if ((await chip.count()) > 0) await chip.click();
  else {
    await page.getByRole('button', { name: 'Add view filter' }).click();
    await page.getByLabel('View filter field').press('Enter');
  }
  return page.getByLabel('View filter value');
}

// Submits a root search and times it until the collection count settles on `expectedCount`.
async function searchUntilPaint(
  page: Page,
  search: string,
  expectedCount: string,
): Promise<number> {
  const value = await openSearch(page);
  await value.fill(search);
  return value.evaluate(async (element, expected) => {
    const started = performance.now();
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    while (performance.now() - started < 2_000) {
      const settled = [...document.querySelectorAll('[aria-label$=" collection"]')].some(
        (collection) =>
          [...collection.querySelectorAll('span')].some(
            (candidate) => candidate.textContent === expected,
          ),
      );
      if (settled) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        return performance.now() - started;
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    throw new Error(`Search did not settle on ${expected}.`);
  }, expectedCount);
}

interface ChangeTiming {
  readonly painted: number;
  readonly settled: number;
}

/** Times a click to its first paint, and until `selector` matches `count` elements for good. */
async function changeTimingAfterClick(
  locator: Locator,
  selector: string,
  count: number,
): Promise<ChangeTiming> {
  return locator.evaluate(
    async (element, expected) => {
      const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const started = performance.now();
      (element as HTMLElement).click();
      await frame();
      await frame();
      const painted = performance.now() - started;
      while (document.querySelectorAll(expected.selector).length !== expected.count) {
        if (performance.now() - started > 5_000) throw new Error('The change did not settle.');
        await frame();
      }
      return { painted, settled: performance.now() - started };
    },
    { selector, count },
  );
}

function summarizeChanges(timings: readonly ChangeTiming[]) {
  const painted = timings.map((timing) => timing.painted);
  const settled = timings.map((timing) => timing.settled);
  return {
    p50: percentile(painted, 0.5),
    p95: percentile(painted, 0.95),
    settledP95: percentile(settled, 0.95),
  };
}

async function nextPaintAfterClick(locator: Locator): Promise<number> {
  return locator.evaluate(async (element) => {
    const started = performance.now();
    (element as HTMLElement).click();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    return performance.now() - started;
  });
}

/** Types `text` into the focused field and times each key press until its change is painted. */
async function keyPressTimings(page: Page, text: string): Promise<readonly number[]> {
  const samples: number[] = [];
  for (const key of text) {
    const painted = await page.evaluateHandle(() => {
      const timing = new Promise<number>((resolve) => {
        document.addEventListener(
          'keydown',
          // The event's own time counts what it waited for the page to answer.
          ({ timeStamp }) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => resolve(performance.now() - timeStamp)),
            ),
          { once: true, capture: true },
        );
      });
      return { timing };
    });
    await page.keyboard.press(key);
    samples.push(await painted.evaluate(({ timing }) => timing));
  }
  return samples;
}

test('reports loaded-data browser p50 and p95 budgets', async ({ page }) => {
  await page.addInitScript(() => {
    const metrics = window as unknown as { __zestyMetrics: BrowserMetrics };
    metrics.__zestyMetrics = { longTasks: [] };
    new PerformanceObserver((entries) => {
      metrics.__zestyMetrics.longTasks.push(...entries.getEntries().map((entry) => entry.duration));
    }).observe({ type: 'longtask', buffered: true });
  });
  await installLargeInstance(page);
  await signIn(page);
  await pasteUrl(page, largeCollectionUrl);
  await page.getByRole('button', { name: /^Open (?!a collection$|URL$)/ }).click();
  await expect(page.getByText('10,000 items', { exact: true })).toBeVisible();

  const searches = ['8765', '765', '65', '5', '4321'];
  const expectedCounts = ['1', '11', '111', '1,111', '1'].map(
    (count) => `${count} of 10,000 items`,
  );
  const clearSearch = async () => {
    await page.getByRole('button', { name: /^Remove filter Search:/ }).click();
    await expect(page.getByText('10,000 items', { exact: true })).toBeVisible();
  };
  await searchUntilPaint(page, '"Performance item 9999"', '1 of 10,000 items');
  await clearSearch();
  const filterSamples: number[] = [];
  for (let index = 0; index < searches.length; index += 1) {
    filterSamples.push(
      await searchUntilPaint(page, `"Performance item ${searches[index]}"`, expectedCounts[index]),
    );
  }
  const filterTiming = {
    p50: percentile(filterSamples, 0.5),
    p95: percentile(filterSamples, 0.95),
    samples: filterSamples,
  };
  // Typing in the search editor while the filtered table stays on screen.
  const searchValue = await openSearch(page);
  const typingSamples: number[] = [];
  for (let index = 0; index < 5; index += 1) {
    typingSamples.push(
      await searchValue.evaluate(async (element) => {
        const started = performance.now();
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        return performance.now() - started;
      }),
    );
  }
  await page.keyboard.press('Escape');
  await clearSearch();
  await page.waitForTimeout(350);

  // Each sample opens the Score menu, then times the sort from the click to the next paint.
  const pageRows = 'tbody > tr[data-grid-row]';
  const sortSamples: ChangeTiming[] = [];
  for (let index = 0; index < 21; index += 1) {
    await page.getByRole('button', { name: /^Score/ }).click();
    const direction = index % 2 === 0 ? 'Sort ascending' : 'Sort descending';
    const sample = await changeTimingAfterClick(
      page.getByRole('button', { name: direction }),
      pageRows,
      100,
    );
    if (index > 0) sortSamples.push(sample);
  }
  const sortTiming = summarizeChanges(sortSamples);

  const pageSamples: ChangeTiming[] = [];
  for (let index = 0; index < 10; index += 1) {
    const nextPage = page.getByRole('button', { name: 'Next page' });
    pageSamples.push(await changeTimingAfterClick(nextPage, pageRows, 100));
  }
  const pageTiming = summarizeChanges(pageSamples);

  await page.getByRole('button', { name: /^Add related collections to / }).click();
  await page.getByRole('button', { name: 'Other collection or custom relationship…' }).click();
  await page
    .getByLabel('Related collection URL')
    .fill('https://8-performance.manager.zesty.io/content/6-performance-child');
  await page.getByLabel('Node name').fill('Performance child');
  await page.getByRole('button', { name: 'Add collection node' }).click();
  await expect(page.getByText('Performance child', { exact: true })).toBeVisible();
  const expand = page.getByRole('button', { name: /Expand relationships/ }).first();
  const itemId = (await expand.getAttribute('aria-label'))?.replace(
    'Expand relationships for ',
    '',
  );
  if (!itemId) throw new Error('The measured row needs an item identifier.');
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    (window as unknown as { __zestyMetrics: BrowserMetrics }).__zestyMetrics.longTasks.splice(0);
  });
  const expansionSamples: number[] = [];
  for (let index = 0; index < 5; index += 1) {
    expansionSamples.push(
      await nextPaintAfterClick(
        page.getByRole('button', {
          name: `Expand relationships for ${itemId}`,
          exact: true,
        }),
      ),
    );
    await expect(
      page.getByRole('region', { name: 'Performance child related items' }),
    ).toBeVisible();
    await page
      .getByRole('button', { name: `Collapse relationships for ${itemId}`, exact: true })
      .click();
    await expect(page.getByRole('region', { name: 'Performance child related items' })).toHaveCount(
      0,
    );
  }
  const expansionTiming = {
    p50: percentile(expansionSamples, 0.5),
    p95: percentile(expansionSamples, 0.95),
  };

  const metrics = await page.evaluate(() => {
    const measured = (window as unknown as { __zestyMetrics: BrowserMetrics }).__zestyMetrics;
    const memory = performance as Performance & { readonly memory?: { usedJSHeapSize: number } };
    return { ...measured, usedJSHeapSize: memory.memory?.usedJSHeapSize };
  });
  console.info('BROWSER PERF 10000 items', {
    filter: filterTiming,
    typing: { p50: percentile(typingSamples, 0.5), p95: percentile(typingSamples, 0.95) },
    sort: sortTiming,
    page: pageTiming,
    expansion: expansionTiming,
    longTaskP95: percentile(metrics.longTasks, 0.95),
    mountedRows: await page.locator('tbody > tr').count(),
    usedJSHeapMiB: metrics.usedJSHeapSize
      ? Number((metrics.usedJSHeapSize / 1024 / 1024).toFixed(1))
      : undefined,
  });

  expect(filterTiming.p95).toBeLessThan(250);
  expect(filterTiming.p95).toBeLessThan(600 * 2);
  expect(percentile(typingSamples, 0.95)).toBeLessThan(100);
  expect(percentile(typingSamples, 0.95)).toBeLessThan(12 * 2);
  expect(sortTiming.p50).toBeLessThan(80);
  expect(sortTiming.p95).toBeLessThan(100);
  expect(sortTiming.settledP95).toBeLessThan(400);
  expect(pageTiming.p95).toBeLessThan(100);
  expect(pageTiming.settledP95).toBeLessThan(400);
  expect(expansionTiming.p95).toBeLessThan(100);
  expect(expansionTiming.p95).toBeLessThan(40 * 2);
  expect(await page.locator('tbody > tr').count()).toBeLessThanOrEqual(100);
});

test('keeps typing and switching quick beside a long code file', async ({ page }) => {
  await installLargeInstance(page);
  await signIn(page);
  await pasteUrl(page, largeInstanceUrl);
  await page.getByRole('tab', { name: 'Code' }).click();
  await page.getByRole('button', { name: /file-0\.html/ }).click();
  const source = page.getByTestId('code-lines');
  await expect(source.locator('[data-line]')).not.toHaveCount(0);
  const lastLine = source.locator('[data-line]').last();
  await expect(lastLine).toContainText('end-each');

  await page.getByPlaceholder('Filter by name or URL').focus();
  const filterSamples = await keyPressTimings(page, 'file-12');

  const presentation = page.getByRole('group', { name: 'Source presentation' });
  const lineCounts = { 'As saved': longFileLines.saved, Formatted: longFileLines.formatted };
  const presentationSamples: ChangeTiming[] = [];
  for (const name of ['As saved', 'Formatted', 'As saved', 'Formatted'] as const) {
    presentationSamples.push(
      await changeTimingAfterClick(
        presentation.getByRole('button', { name }),
        '[data-line]',
        lineCounts[name],
      ),
    );
  }

  await page.getByRole('button', { name: 'Add a query parameter' }).click();
  await page.getByLabel('Parameter name').last().focus();
  const parameterSamples = await keyPressTimings(page, 'category');

  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  const tabSamples: number[] = [];
  for (let index = 0; index < 5; index += 1) {
    await page.getByRole('tab', { name: 'Explorer' }).click();
    tabSamples.push(await nextPaintAfterClick(page.getByRole('tab', { name: 'Code' })));
  }

  const timings = {
    fileFilter: percentile(filterSamples, 0.95),
    presentation: summarizeChanges(presentationSamples),
    parameter: percentile(parameterSamples, 0.95),
    tabOnSlowComputer: percentile(tabSamples, 0.5),
  };
  console.info(
    'BROWSER PERF code tab',
    timings,
    'lines',
    await source.locator('[data-line]').count(),
  );
  expect(timings.fileFilter).toBeLessThan(60);
  // The first paint already shows the start of the other presentation.
  expect(timings.presentation.p95).toBeLessThan(100);
  expect(timings.presentation.settledP95).toBeLessThan(1_500);
  expect(timings.parameter).toBeLessThan(60);
  expect(timings.tabOnSlowComputer).toBeLessThan(200);
});

test('shows a long response quickly in both presentations', async ({ page }) => {
  await installLargeInstance(page);
  await signIn(page);
  await pasteUrl(page, largeInstanceUrl);
  await page.getByRole('tab', { name: 'Code' }).click();
  await page.getByRole('button', { name: /file-0\.html/ }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('response-body')).toContainText('Alpine lake review 1299');
  const presentation = page.getByRole('group', { name: 'Response presentation' });
  const samples: number[] = [];
  for (const name of ['As received', 'Formatted', 'As received', 'Formatted']) {
    samples.push(await nextPaintAfterClick(presentation.getByRole('button', { name })));
    await expect(page.getByTestId('response-body')).toContainText('Alpine lake review 1299');
  }
  const painted = percentile(samples, 0.95);
  console.info('BROWSER PERF response presentation', { painted });
  expect(painted).toBeLessThan(150);
});

test('finishes a page of rows on a slow computer while requests are answered', async ({ page }) => {
  await installLargeInstance(page, { otherModels: 200 });
  await signIn(page);
  await pasteUrl(page, largeCollectionUrl);
  await page.getByRole('checkbox', { name: 'Add related collections' }).check();
  await page.getByRole('button', { name: /^Open (?!a collection$|URL$)/ }).click();
  const rows = 'tbody > tr[data-grid-row]';
  await expect(page.locator(rows)).toHaveCount(100);
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  const samples: ChangeTiming[] = [];
  for (let index = 0; index < 5; index += 1) {
    const nextPage = page.getByRole('button', { name: 'Next page' });
    samples.push(await changeTimingAfterClick(nextPage, rows, 100));
  }
  await expect(page.getByText('501–600 of 10,000', { exact: true })).toBeVisible();
  await expect(page.getByText('Finding related collections…')).toBeVisible();
  const timing = summarizeChanges(samples);
  console.info('BROWSER PERF page while requests are answered', timing);
  expect(timing.settledP95).toBeLessThan(2_500);
});
