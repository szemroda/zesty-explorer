import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import {
  blockExternalRequests,
  cors,
  fulfillPage,
  modelFields,
  pasteUrl,
  rawItem,
  signIn,
  syntheticToken,
} from './helpers';

const rootUrl = 'https://8-fixture.manager.zesty.io/content/6-rootmodel';
const childUrl = 'https://8-fixture.manager.zesty.io/content/6-childmodel';

interface FakeApiState {
  networkFailure: boolean;
  partialRoot: boolean;
  forbiddenModels: Set<string>;
  // Every request to Zesty or elsewhere, as `METHOD url`.
  requests: string[];
}

const childItems = Array.from({ length: 30 }, (_, index) =>
  rawItem(`7-child-${String(index).padStart(6, '0')}`, {
    title: `Child ${index}`,
    parentKey: 'root-0',
    parent: { zuid: '7-root-000000' },
    active: index % 2 === 0,
  }),
);

const longTitle = (index: number) =>
  `Story ${index} with a deliberately long title used to exercise the full-value popover and to overflow the item history header on a wide screen`;

const rootItems = Array.from({ length: 105 }, (_, index) =>
  rawItem(`7-root-${String(index).padStart(6, '0')}`, {
    title: index === 0 ? '<strong>First story</strong>' : longTitle(index),
    rootKey: `root-${index}`,
    // Zesty returns one_to_many values as one comma-separated ZUID string.
    primaryChild: index === 0 ? childItems.map((item) => item.meta.ZUID).join(',') : null,
    secondaryChild: index === 0 ? childItems[0]?.meta.ZUID : null,
    category: index % 2 ? 'news' : 'guide',
    score: index,
    body:
      index === 0
        ? '<p><strong>Banana on a</strong> <span style="text-decoration: underline;">tree</span>. ' +
          'This <em>is</em> a not-too-long text.</p><ul><li>First point</li><li>Second point</li></ul>'
        : null,
  }),
);

const fieldsByModel: Readonly<Record<string, readonly unknown[]>> = {
  '6-rootmodel': modelFields('root', [
    ['title', 'Title', 'text'],
    ['body', 'Body', 'wysiwyg_basic'],
    ['rootKey', 'Root key', 'text'],
    ['primaryChild', 'Primary child', 'relationship', '6-childmodel'],
    ['secondaryChild', 'Secondary child', 'relationship', '6-childmodel'],
    [
      'category',
      'Category',
      'dropdown',
      undefined,
      { settings: { options: { news: 'News', guide: 'Guide' } } },
    ],
    ['score', 'Score', 'number'],
  ]),
  '6-childmodel': modelFields('child', [
    ['title', 'Title', 'text'],
    ['parentKey', 'Parent key', 'text'],
    ['parent', 'Parent', 'relationship', '6-rootmodel'],
    ['active', 'Active', 'boolean'],
  ]),
};

// The saved version 2 of every item, published, by a user the accounts API names.
const archived = rawItem('7-root-000000', { title: 'Archived First story', rootKey: 'root-0' });
const versionTwo = {
  ...archived,
  meta: { ...archived.meta, updatedAt: '2026-09-22T12:35:00.000Z', version: 2 },
  web: {
    versionZUID: '9-version-two',
    createdAt: '2026-09-22T12:35:00.000Z',
    createdByUserZUID: '5-fixture-author',
  },
};

// The `data` Zesty answers a GET with, or 'forbidden' for a 403.
function zestyData(url: URL, state: FakeApiState): readonly unknown[] | 'forbidden' {
  if (url.pathname === '/v1/instances') {
    return [{ ZUID: '8-fixture', name: 'Fixture site', domain: 'evil.example' }];
  }
  if (url.hostname === 'accounts.api.zesty.io') {
    return [{ ZUID: '5-fixture-author', firstName: 'Anna', lastName: 'Kowalska' }];
  }
  if (url.pathname.endsWith('/env/langs')) {
    return [
      { ID: 1, code: 'en-US', name: 'English (US)', active: true, default: true },
      { ID: 2, code: 'de-DE', name: 'German (Germany)', active: true, default: false },
      { ID: 3, code: 'fr-FR', name: 'French (France)', active: false, default: false },
    ];
  }
  if (url.pathname.endsWith('/content/models')) {
    return ['6-rootmodel', '6-childmodel'].map((ZUID) => ({
      ZUID,
      label: ZUID,
      name: ZUID.slice(2, -5),
      type: 'pageset',
    }));
  }
  const model = url.pathname.match(/models\/(6-[^/]+)/)?.[1];
  if (!model) throw new Error(`Unexpected fake API URL: ${url.toString()}`);
  const items = model === '6-childmodel' ? childItems : rootItems;
  if (url.pathname.endsWith('/versions')) return [versionTwo];
  // A model's bulk publishing list, one live v2 record for every item in every language.
  if (url.pathname.endsWith('/items/publishings')) {
    if (url.searchParams.get('page') !== '1') return [];
    return items
      .flatMap(({ meta }) => [meta.ZUID, meta.ZUID.replace('7-', '7-de-')])
      .map((itemZUID) => ({
        ZUID: `18-${itemZUID}`,
        itemZUID,
        version: 2,
        versionZUID: '9-version-two',
        publishAt: '2026-09-22T12:35:00Z',
        unpublishAt: null,
      }));
  }
  if (url.pathname.endsWith('/publishings')) {
    return [
      {
        ZUID: '25-active-version-two',
        version: 2,
        versionZUID: '9-version-two',
        publishAt: '2026-09-22T12:35:00.000Z',
        unpublishAt: null,
        _active: true,
      },
    ];
  }
  if (url.pathname.endsWith('/fields')) return fieldsByModel[model] ?? [];
  if (state.forbiddenModels.has(model)) return 'forbidden';
  const limit = Number(url.searchParams.get('limit') ?? 2_500);
  const page = Number(url.searchParams.get('page') ?? 1);
  // A partial root never runs out of pages, so the load stops at the collection limit.
  if (model === '6-rootmodel' && state.partialRoot) {
    return Array.from({ length: limit }, (_, index) => {
      const itemIndex = (page - 1) * limit + index;
      return rawItem(`7-partial-${String(itemIndex).padStart(6, '0')}`, {
        title: `Partial ${itemIndex}`,
      });
    });
  }
  // Each language version of an item has its own ZUID.
  const translated =
    url.searchParams.get('lang') === 'de-DE'
      ? items.map((item) =>
          rawItem(item.meta.ZUID.replace('7-', '7-de-'), {
            title: `DE ${String(item.data.title)}`,
          }),
        )
      : items;
  return translated.slice((page - 1) * limit, page * limit);
}

async function fulfillApi(route: Route, state: FakeApiState) {
  const request = route.request();
  state.requests.push(`${request.method()} ${request.url()}`);
  if (request.method() === 'OPTIONS') {
    await route.fulfill({ status: 204, headers: cors });
    return;
  }
  if (state.networkFailure) {
    await route.abort('failed');
    return;
  }
  expect(request.method()).toBe('GET');
  expect(request.headers().authorization).toBe(`Bearer ${syntheticToken}`);
  const url = new URL(request.url());
  const data = zestyData(url, state);
  if (data === 'forbidden') await route.fulfill({ status: 403, headers: cors, json: {} });
  else if (url.pathname.endsWith('/items')) await fulfillPage(route, data);
  else await route.fulfill({ headers: cors, json: { data } });
}

async function installFakeApi(page: Page): Promise<FakeApiState> {
  const state: FakeApiState = {
    networkFailure: false,
    partialRoot: false,
    forbiddenModels: new Set(),
    requests: [],
  };
  await blockExternalRequests(page, (request) =>
    state.requests.push(`${request.method()} ${request.url()}`),
  );
  for (const host of ['8-fixture', 'accounts']) {
    await page.route(`https://${host}.api.zesty.io/**`, (route) => fulfillApi(route, state));
  }
  return state;
}

// Picks the fixture instance from the list, then 6-rootmodel in the root picker.
async function chooseRoot(page: Page) {
  await page.getByLabel('Search instances by name or ZUID, or paste a Zesty URL').fill('Fixture');
  await page.getByRole('option', { name: /Fixture site.*8-fixture/ }).click();
  await page.getByLabel('Search collections by name or ZUID, or paste a Zesty URL').fill('root');
  await expect(page.getByRole('option', { name: '6-rootmodel', selected: true })).toBeVisible();
}

// Installs the fake API and opens 6-rootmodel the way a new user does.
async function openRoot(page: Page, { partialRoot = false } = {}): Promise<FakeApiState> {
  const state = await installFakeApi(page);
  state.partialRoot = partialRoot;
  await page.goto('/');
  await expect(
    page.getByRole('link', { name: 'Open your Production Zesty instances' }),
  ).toHaveAttribute('href', 'https://www.zesty.io/instances/');
  await page.getByLabel('Zesty session token').fill(syntheticToken);
  await page.getByRole('button', { name: 'Continue' }).click();
  await chooseRoot(page);
  await page.getByRole('button', { name: 'Open 6-rootmodel' }).click();
  await expect(page.getByRole('heading', { name: '6-rootmodel' })).toBeVisible({
    timeout: partialRoot ? 60_000 : 5_000,
  });
  return state;
}

async function chooseSelectOption(page: Page, label: string, option: string) {
  await page.getByLabel(label).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

// Opens the dialog for 6-childmodel below a node, the root unless `parent` names one, and names
// the new node.
async function startChildNode(page: Page, name: string, parent?: string) {
  // Below the root, the + menu appears when its row is hovered.
  if (parent) {
    await page
      .getByRole('complementary', { name: 'Collection tree' })
      .getByText(parent, { exact: true })
      .hover();
  }
  await page
    .getByRole('button', {
      name: parent ? `Add related collections to ${parent}` : /^Add related collections to /,
    })
    .first()
    .click();
  await page.getByRole('button', { name: 'Other collection or custom relationship…' }).click();
  await page.getByLabel('Related collection URL').fill(childUrl);
  await page.getByLabel('Node name').fill(name);
}

// Adds 6-childmodel below the root through its Primary child field.
async function addNativeChild(page: Page, name = 'Children') {
  await startChildNode(page, name);
  await chooseSelectOption(page, 'Native field', 'Primary child');
  await page.getByRole('button', { name: 'Add collection node' }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}

const expandFirstRoot = (page: Page) =>
  page.getByRole('button', { name: 'Expand relationships for 7-root-000000' }).click();

const rootRows = (page: Page) => page.getByRole('grid').first().locator(':scope > tbody > tr');

const childrenRegion = (page: Page) =>
  page.getByRole('region', { name: 'Children related items', exact: true });

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

test('requests Zesty using only headers accepted by its CORS preflight', async ({ page }) => {
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    const captured = window as unknown as { __zestyRequestHeaders: string[][] };
    captured.__zestyRequestHeaders = [];
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (new URL(url).hostname.endsWith('.api.zesty.io')) {
        const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
        const safelisted = [
          'accept',
          'accept-language',
          'content-language',
          'content-type',
          'range',
        ];
        captured.__zestyRequestHeaders.push(
          [...headers.keys()].filter((name) => !safelisted.includes(name)),
        );
      }
      return originalFetch(input, init);
    };
  });
  const state = await openRoot(page);

  const requestHeaders = await page.evaluate(
    () => (window as unknown as { __zestyRequestHeaders: string[][] }).__zestyRequestHeaders,
  );
  expect(state.requests).toContain('GET https://accounts.api.zesty.io/v1/instances');
  // The instance's own domain is never contacted.
  expect(state.requests.some((request) => request.includes('evil.example'))).toBe(false);
  expect(requestHeaders.length).toBeGreaterThan(0);
  for (const headers of requestHeaders) expect(headers).toEqual(['authorization']);
});

test('formats rich text cells and previews their whole text and HTML', async ({ page }) => {
  await openRoot(page);

  const cell = page.getByRole('button', { name: /^Banana on a tree\. This is/ });
  await expect(cell.locator('strong')).toHaveText('Banana on a');
  await expect(cell.locator('u')).toHaveText('tree');
  await expect(cell.locator('li')).toHaveCount(0);

  await cell.hover();
  const preview = page.getByRole('dialog', { name: 'Rich text preview' });
  await expect(preview.getByRole('listitem')).toHaveText(['First point', 'Second point']);
  await preview.getByRole('button', { name: 'HTML' }).click();
  await expect(preview).toContainText('<li>Second point</li>');
});

test('reads the view in a language that keeps its picker width and survives a reload', async ({
  page,
}) => {
  await openRoot(page);
  const language = page.getByRole('combobox', { name: 'Content language' });
  await expect(language).toContainText('en-US');
  const width = (await language.boundingBox())?.width;
  await language.click();
  await expect(page.getByRole('option')).toHaveText([/English \(US\)/, /German \(Germany\)/]);
  await page.getByRole('option', { name: /German/ }).click();

  await expect(page.getByRole('gridcell', { name: 'DE Story 1 with', exact: false })).toBeVisible();
  await expect(language).toContainText('de-DE');
  expect((await language.boundingBox())?.width).toBe(width);

  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Content language' })).toContainText('de-DE');
});

test('opens and renames a root with the keyboard alone', async ({ page }) => {
  await installFakeApi(page);
  await page.goto('/');
  await page.getByLabel('Zesty session token').fill(syntheticToken);
  await page.keyboard.press('Enter');

  // Each search takes focus as it opens, and Enter takes the highlighted match.
  const instances = page.getByRole('combobox', {
    name: 'Search instances by name or ZUID, or paste a Zesty URL',
  });
  await expect(instances).toBeFocused();
  await page.keyboard.type('Fixture');
  await expect(page.getByRole('option', { name: /Fixture site/, selected: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('combobox', {
      name: 'Search collections by name or ZUID, or paste a Zesty URL',
    }),
  ).toBeFocused();
  await page.keyboard.type('root');
  await expect(page.getByRole('option', { name: '6-rootmodel', selected: true })).toBeVisible();
  await page.keyboard.press('Enter');
  // Opening hands focus to the collection that opened.
  await expect(page.getByRole('heading', { name: '6-rootmodel' })).toBeFocused();

  await page.getByRole('button', { name: 'Actions for 6-rootmodel' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Rename' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Rename 6-rootmodel' })).toBeFocused();
  await page.keyboard.type('Stories');
  await page.keyboard.press('Enter');
  const actions = page.getByRole('button', { name: 'Actions for Stories' });
  await expect(actions).toBeFocused();

  // Escape cancels: the typed name is dropped.
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Rename' }).press('Enter');
  await page.keyboard.type('Discarded');
  await page.keyboard.press('Escape');
  await expect(actions).toBeFocused();
});

test('opens item details in the version search, copies its title, and Escape steps back out', async ({
  page,
}) => {
  await openRoot(page);
  const trigger = page.getByRole('button', { name: 'Open details for First story' });
  await trigger.focus();
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'First story' });
  const versionSearch = dialog.getByRole('searchbox', { name: 'Search saved versions' });
  await expect(versionSearch).toBeFocused();
  // The version list joins versions, publishings and authors from two APIs.
  const versionTwo = dialog.getByRole('radio', { name: /Version 2/ });
  await expect(versionTwo).toContainText('Currently published');
  await expect(versionTwo).toContainText('Anna Kowalska');

  await dialog.getByRole('button', { name: 'Copy title' }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('First story');

  // Escape clears a search before it closes the dialog, which hands focus back.
  await versionSearch.fill('v2');
  await versionSearch.press('Escape');
  await expect(versionSearch).toHaveValue('');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('reports the browser origin without claiming that CORS caused a network failure', async ({
  page,
}) => {
  const state = await installFakeApi(page);
  state.networkFailure = true;
  await signIn(page);
  await pasteUrl(page, rootUrl);
  await page.getByRole('button', { name: 'Open 6-rootmodel' }).click();

  const alert = page.getByRole('alert');
  await expect(alert).toContainText('The Zesty request could not reach the server.');
  await expect(alert).toContainText('http://localhost:5173');
  await expect(alert).toContainText('CORS may be the cause');
});

test('joins native and custom nodes, flags a stale field path, and reads statuses in bulk', async ({
  page,
}) => {
  const state = await openRoot(page);
  await addNativeChild(page);
  await startChildNode(page, 'Custom children');
  await chooseSelectOption(page, 'Relationship type', 'Custom equality');
  await page.getByLabel('Parent field path').fill('rootKey');
  await page.getByLabel('Child field path').fill('parentKey');
  await page.getByRole('button', { name: 'Add collection node' }).click();
  await expect(page.getByText('Custom children', { exact: true })).toBeVisible();
  // Both nodes show one collection, so its items load once.
  await expect
    .poll(
      () =>
        state.requests.filter((request) =>
          /^GET .*6-childmodel\/items\?.*\bpage=1(&|$)/.test(request),
        ).length,
    )
    .toBe(1);

  const editCustomPath = async (path: string) => {
    await page.getByLabel('Actions for Custom children').click();
    await page.getByRole('menuitem', { name: 'Edit relationship for Custom children' }).click();
    await page.getByLabel('Parent field path').fill(path);
    await page.getByRole('button', { name: 'Save relationship' }).click();
  };
  await editCustomPath('legacy.path');
  await expandFirstRoot(page);
  await expect(page.getByText(/field path that is no longer/i)).toBeVisible();
  await editCustomPath('rootKey');
  await expect(page.getByText(/field path that is no longer/i)).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: 'Custom children related items' }).getByText('Child 0'),
  ).toBeVisible();

  const children = childrenRegion(page);
  await children.getByRole('button', { name: 'Next page' }).click();
  await expect(children.getByRole('group', { name: /pages$/ })).toContainText('26–');

  // Every badge of the latest view, row 40 far below the screen included, comes from one
  // publishing request per model, never one per item.
  const published = { name: 'Currently published version v2' };
  await expect(children.getByRole('img', published).first()).toBeVisible();
  await expect(rootRows(page).nth(40).getByRole('img', published)).toBeAttached();
  const gets = state.requests.filter((request) => request.startsWith('GET '));
  expect(gets.filter((request) => /\/items\/[^/?]+\/(versions|publishings)/.test(request))).toEqual(
    [],
  );
  expect(
    gets
      .filter((request) => request.includes('/items/publishings'))
      .map((request) => new URL(request.slice(4)).pathname)
      .toSorted(),
  ).toEqual([
    '/v1/content/models/6-childmodel/items/publishings',
    '/v1/content/models/6-rootmodel/items/publishings',
  ]);
});

test('keeps the root usable when a descendant fails, and Retry recovers it', async ({ page }) => {
  const state = await openRoot(page);
  state.forbiddenModels.add('6-childmodel');
  await addNativeChild(page);
  await expandFirstRoot(page);
  await expect(page.getByRole('alert')).toContainText('Ask a Zesty administrator for read access');
  await expect(page.getByRole('heading', { name: '6-rootmodel' })).toBeVisible();

  state.forbiddenModels.clear();
  await page.getByRole('alert').getByRole('button', { name: 'Retry' }).click();
  await expect(childrenRegion(page)).toBeVisible();
});

test('exports the root table with its related collection as an Excel workbook', async ({
  page,
}) => {
  await openRoot(page);
  await addNativeChild(page);

  await page.getByRole('button', { name: 'Export 6-rootmodel' }).click();
  await page.getByRole('checkbox', { name: 'Children' }).click();
  await page.getByRole('button', { name: 'Excel', exact: true }).click();
  await expect(page.getByText('105 rows, 9 columns')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download Excel' }).click(),
  ]);

  expect(download.suggestedFilename()).toMatch(/^6-rootmodel_latest_en-us_[\d-]+\.xlsx$/);
  const workbook = unzipSync(await readFile(await download.path()));
  const sheet = strFromU8(workbook['xl/worksheets/sheet1.xml']);
  expect(sheet.match(/<row /g)).toHaveLength(106);
  expect(sheet).toContain('<t xml:space="preserve">Children</t>');
  expect(sheet).toContain('<t xml:space="preserve">Child 0; Child 1; Child 2;');
});

test('loads saved versions of a published view, expanded rows first, then the rest without repeats', async ({
  page,
}) => {
  // Saved versions arrive through paced requests for 15 seconds or more.
  test.slow();
  const statusRequest = /\/items\/[^/]+\/(versions|publishings)$/;
  const sent: string[] = [];
  const failed: string[] = [];
  page.on('request', (request) => {
    if (statusRequest.test(request.url())) sent.push(request.url());
  });
  page.on('requestfailed', (request) => {
    if (statusRequest.test(request.url())) failed.push(request.url());
  });
  await openRoot(page);
  await addNativeChild(page);
  // A fresh load of the published view, so no row arrives with saved versions a latest view
  // already recorded.
  await page.getByRole('button', { name: 'Published' }).click();
  await page.getByRole('button', { name: 'Copy link' }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto('about:blank');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: '6-rootmodel' })).toBeVisible();

  // The root page's 100 saved versions take about 15 seconds of paced requests, so they are still
  // loading when the expanded row's children have theirs.
  await expandFirstRoot(page);
  await expect(
    childrenRegion(page)
      .getByRole('img', { name: 'Version v2 is the latest saved and currently published version' })
      .first(),
  ).toBeVisible({ timeout: 15_000 });
  // The last root row is still waiting for its saved versions.
  await expect(
    rootRows(page).last().getByRole('status', { name: 'Loading publication status' }),
  ).toBeAttached();

  for (let pass = 0; pass < 3; pass += 1) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(150);
  }
  // A root row far below the screen loads while the user stays at the top.
  const offScreenRow = rootRows(page).nth(40);
  await expect(offScreenRow).not.toBeInViewport();
  await expect(offScreenRow.getByRole('img', { name: /version v\d+/i }).first()).toBeAttached({
    timeout: 30_000,
  });
  expect(failed).toEqual([]);
  expect(sent.length).toBeGreaterThan(40);
  expect(new Set(sent).size).toBe(sent.length);
});

test('uses descendant filters and restores a non-secret link in another tab', async ({
  page,
  context,
}) => {
  await openRoot(page);
  await addNativeChild(page);
  await page.getByRole('button', { name: 'Add view filter' }).click();
  await page.getByLabel('View filter field').fill('Active');
  await page.getByRole('option', { name: /Active/ }).click();
  await page.getByRole('checkbox', { name: /^Yes/ }).click();
  await page.getByRole('button', { name: /Add filter/ }).click();
  await expect(page.getByText('1 of 105 items')).toBeVisible();

  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByText('Link copied')).toBeAttached();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('#view=');
  expect(copied).not.toContain(syntheticToken);
  // The token lives in one tab's session storage, so another tab asks for it.
  const restored = await context.newPage();
  await installFakeApi(restored);
  await restored.goto(copied);
  await expect(
    restored.getByRole('heading', { name: 'Enter your Production session token' }),
  ).toBeVisible();
  await restored.getByLabel('Zesty session token').fill(syntheticToken);
  await restored.getByRole('button', { name: 'Continue' }).click();
  await expect(restored.getByText('1 of 105 items')).toBeVisible();
  await expect(
    restored.getByRole('button', { name: 'Edit filter Children: Active is Yes' }),
  ).toBeVisible();
  await restored.close();
});

test('warns when the view link may be too long for some tools', async ({ page }) => {
  await openRoot(page);
  // Pseudo-random text, so the link cannot compress it away.
  let seed = 2_026;
  const longText = Array.from({ length: 14_000 }, () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return String.fromCharCode(33 + (seed % 90));
  }).join('');
  // Enter in the empty field picker takes its first field, "Any field".
  await page.getByRole('button', { name: 'Add view filter' }).click();
  await page.getByLabel('View filter field').press('Enter');
  await page.getByLabel('View filter value').fill(longText);
  await page.getByLabel('View filter value').press('Enter');
  await expect(page.getByText(/may be too long for some tools/i)).toBeVisible();
});

test('marks a root that reaches the collection limit as partial', async ({ page }) => {
  test.slow();
  await openRoot(page, { partialRoot: true });
  await expect(page.getByText(/loaded only in part because of the item limit/i)).toBeVisible();
  await expect(page.getByText('200,000 items', { exact: true })).toBeVisible();
});

test.describe('laptop layout', () => {
  test.skip(({ viewport }) => viewport?.width !== 1280, 'Checks the laptop layout.');

  // The element's top and bottom edges in the viewport.
  async function verticalEdges(locator: Locator) {
    const box = await locator.boundingBox();
    if (!box) throw new Error('The element is not on the page.');
    return { top: box.y, bottom: box.y + box.height };
  }

  // The text of each on-screen cell of the row that something outside the row paints over.
  function coveredCells(row: Locator) {
    return row.locator(':scope > th, :scope > td').evaluateAll((cells) =>
      cells.flatMap((cell) => {
        const { left, right, top, bottom } = cell.getBoundingClientRect();
        // Cells past the table's own horizontal scroller are clipped, not covered.
        const scroller = cell.closest('[class*="overflow-x-auto"]');
        const edge = Math.min(
          window.innerWidth,
          scroller?.getBoundingClientRect().right ?? Infinity,
        );
        if (left >= edge) return [];
        const x = (left + Math.min(right, edge)) / 2;
        const hit = document.elementFromPoint(x, (top + bottom) / 2);
        return hit && cell.parentElement?.contains(hit) ? [] : [cell.textContent];
      }),
    );
  }

  test('pins a nested table sideways and sticks its expanded row over the headers', async ({
    page,
  }) => {
    await openRoot(page);
    await addNativeChild(page);
    await expandFirstRoot(page);
    const children = childrenRegion(page);
    await expect(children).toBeVisible();

    // Sideways: the root table is the first table on the page, inside its horizontal scroller.
    const rootTable = page.getByRole('grid').first();
    const scroller = rootTable.locator('..');
    expect(await scroller.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(
      true,
    );
    const pinnedLeft = (await children.boundingBox())?.x;
    await scroller.evaluate((element) => {
      element.scrollLeft = 200;
    });
    await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBe(200);
    expect((await children.boundingBox())?.x).toBe(pinnedLeft);
    // A hundred rows put the root table's own scrollbar far below the window, so a dock stands in.
    const scrollbarTop = await scroller.evaluate(
      (element) => element.getBoundingClientRect().bottom,
    );
    expect(scrollbarTop).toBeGreaterThan(page.viewportSize()?.height ?? 0);
    const dock = page.locator('[data-scroll-dock-bar="6-rootmodel"]');
    await expect(dock).toBeVisible();
    await dock.evaluate((element) => {
      element.scrollLeft = 40;
    });
    await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBe(40);

    // Down: the expanded row sticks over the root header, the nested header below it.
    const rootHead = rootTable.locator(':scope > thead > tr');
    const itemRow = rootRows(page).first();
    const childTable = children.getByRole('grid');
    const edges = async () => ({
      pageHeader: await verticalEdges(page.locator('main > header')),
      rootHead: await verticalEdges(rootHead),
      itemRow: await verticalEdges(itemRow),
      expansion: await verticalEdges(itemRow.locator('xpath=following-sibling::tr[1]')),
      child: await verticalEdges(childTable),
      childHead: await verticalEdges(childTable.locator(':scope > thead')),
    });
    // Each is -1 while its row is stuck where it belongs, tucked 1px under the row above: the item
    // row over the root header under the page header, and the nested header under the item row.
    // `childEnd` is 0 while the nested header leaves with its table's last row.
    const gaps = async () => {
      const { pageHeader, rootHead, itemRow, child, childHead } = await edges();
      return {
        rootHead: rootHead.top - pageHeader.bottom,
        itemRow: itemRow.top - pageHeader.bottom,
        childHead: childHead.top - itemRow.bottom,
        childEnd: child.bottom - childHead.bottom,
      };
    };
    await page.mouse.move(800, 400);

    // Into the nested table, past its first rows.
    const before = await edges();
    await page.mouse.wheel(0, before.child.top - before.pageHeader.bottom + 200);
    await expect.poll(gaps).toMatchObject({
      rootHead: expect.closeTo(-1),
      itemRow: expect.closeTo(-1),
      childHead: expect.closeTo(-1),
    });
    // The item row stands in for the root header, pinned actions included.
    expect(await coveredCells(itemRow)).toEqual([]);
    expect(await coveredCells(rootHead)).not.toEqual([]);

    // Its last row 10px below the item row.
    const inside = await edges();
    await page.mouse.wheel(0, inside.child.bottom - inside.itemRow.bottom - 10);
    await expect
      .poll(gaps)
      .toMatchObject({ itemRow: expect.closeTo(-1), childEnd: expect.closeTo(0) });

    // Past the expanded row, the root header is back on top.
    const leaving = await edges();
    await page.mouse.wheel(0, leaving.expansion.bottom - leaving.pageHeader.bottom + 100);
    await expect.poll(gaps).toMatchObject({ rootHead: expect.closeTo(-1) });
    expect((await edges()).itemRow.bottom).toBeLessThan(leaving.pageHeader.bottom);
    expect(await coveredCells(rootHead)).toEqual([]);
  });

  // How many pixels of the screenshot clip are red. The PNG is decoded in the page.
  async function redPixels(
    page: Page,
    clip: { x: number; y: number; width: number; height: number },
  ) {
    const png = (await page.screenshot({ clip })).toString('base64');
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      let red = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index] > 100 && pixels[index + 1] < 60) red++;
      }
      return red;
    }, png);
  }

  test('shows no content through the edge of a stuck header', async ({ page }) => {
    await openRoot(page);
    // Red rows make any sliver of them between the page header and the stuck header countable.
    await page.addStyleTag({ content: 'tbody td { background: rgb(255 0 0) !important; }' });
    const line = await page
      .locator('main > header')
      .evaluate((header) => header.getBoundingClientRect().bottom);
    // The table sits at a fractional offset, so some of these leave the stuck header off by a
    // fraction of a pixel once the compositor rounds it.
    for (let scrollY = 100; scrollY <= 400; scrollY += 13) {
      await page.evaluate((y) => window.scrollTo(0, y), scrollY);
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const clip = { x: 300, y: line, width: 900, height: 1 };
      expect(await redPixels(page, clip), `at ${scrollY}`).toBe(0);
    }
  });

  test('stacks expanded rows three tables deep through sorting, paging, and collapsing', async ({
    page,
  }) => {
    await openRoot(page);
    await addNativeChild(page);
    // No native relationship joins the child collection to itself, so the dialog asks for paths.
    await startChildNode(page, 'Grandchildren', 'Children');
    await page.getByLabel('Parent field path').fill('parentKey');
    await page.getByLabel('Child field path').fill('parentKey');
    await page.getByRole('button', { name: 'Add collection node' }).click();
    await expandFirstRoot(page);
    const children = childrenRegion(page);
    await children.getByRole('button', { name: 'Expand relationships for 7-child-000000' }).click();
    const grandchildren = children.getByRole('region', {
      name: 'Grandchildren related items',
      exact: true,
    });
    await expect(grandchildren.getByRole('grid')).toBeVisible();
    // Scrolls the table's first rows under the stuck rows.
    const scrollIntoBody = (table: Locator) =>
      table.evaluate((element) => {
        const pageHeader = document.querySelector('main > header')!.getBoundingClientRect();
        window.scrollBy(0, element.getBoundingClientRect().top - pageHeader.bottom + 80);
      });
    // The distance of each expanded row, then the deepest table's header, from the bottom of the
    // one above it, the page header first: -1 while each is stuck, tucked under the one above.
    const gaps = () =>
      page.evaluate(() => {
        let bottom = document.querySelector('main > header')!.getBoundingClientRect().bottom;
        const expanded = [...document.querySelectorAll('[aria-label^="Collapse relationships"]')];
        const rows = expanded.map((button) => button.closest('tr')!);
        return [...rows, ...[...document.querySelectorAll('thead')].slice(-1)].map((row) => {
          const rect = row.getBoundingClientRect();
          const gap = rect.top - bottom;
          bottom = rect.bottom;
          return Math.round(gap) || 0;
        });
      });

    await scrollIntoBody(grandchildren.getByRole('grid'));
    await expect.poll(gaps).toEqual([-1, -1, -1]);

    // Sorting moves the expanded rows, and the tables inside them, without resizing anything.
    await page
      .getByRole('grid')
      .first()
      .getByRole('button', { name: /^Category/ })
      .click();
    await page.getByRole('button', { name: 'Sort descending', exact: true }).click();
    await scrollIntoBody(grandchildren.getByRole('grid'));
    await expect.poll(gaps).toEqual([-1, -1, -1]);

    await grandchildren.getByRole('button', { name: 'Next page' }).click();
    await expect(grandchildren.getByRole('group', { name: /pages$/ })).toContainText('26–');
    await scrollIntoBody(grandchildren.getByRole('grid'));
    await expect.poll(gaps).toEqual([-1, -1, -1]);

    await children
      .getByRole('button', { name: 'Collapse relationships for 7-child-000000' })
      .click();
    await expect(grandchildren).toHaveCount(0);
    await scrollIntoBody(children.getByRole('grid'));
    await expect.poll(gaps).toEqual([-1, -1]);
  });

  test('reads a cut off cell from the keyboard, scrolled clear of the pinned actions', async ({
    page,
  }) => {
    await openRoot(page);
    await page.getByRole('button', { name: 'Choose visible columns' }).click();
    await page.getByRole('option', { name: 'Raw JSON' }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Export 6-rootmodel' }).focus();

    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('End');
    const cell = page.locator('td:focus');
    await expect(cell).toContainText('{');
    await expect(cell).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Enter');
    const preview = page.getByRole('dialog', { name: 'Cell preview' });
    await expect(preview).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(cell).toContainText('{');

    // The last row brings the table's own scrollbar into view, which its docked copy gives way to.
    await page.keyboard.press('Control+End');
    await expect(page.locator('[data-scroll-dock-bar]')).toHaveCount(0);
    await expect(cell).toBeInViewport({ ratio: 1 });

    // Every other control of the table is an arrow key away, so Tab leaves it.
    await page.keyboard.press('Tab');
    await expect(page.locator('[role="grid"] :focus')).toHaveCount(0);
  });

  test('starts at the first row when fewer items per page shorten the page', async ({ page }) => {
    await openRoot(page);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const size = page.getByRole('combobox', { name: 'Items per page' });
    await size.click();
    await page.getByRole('option', { name: '25', exact: true }).click();
    await expect(rootRows(page)).toHaveCount(25);
    await expect(size).toBeFocused();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const header = document.querySelector('thead')!.getBoundingClientRect();
          return Math.round(
            document.querySelector('tbody tr')!.getBoundingClientRect().top - header.bottom,
          );
        }),
      )
      .toBe(0);
  });

  test('keeps pinned columns in place while the table scrolls sideways', async ({ page }) => {
    await openRoot(page);
    const table = page.getByRole('grid').first();
    const scroller = table.locator('..');
    const actions = page.getByRole('group', { name: 'Item actions' }).first();
    // Each data column's header is its menu button; the row actions header has none.
    const left = async (name: string) =>
      (await table.getByRole('button', { name, exact: true }).boundingBox())?.x;
    const scrollTo = async (scrollLeft: number) => {
      await scroller.evaluate((element, value) => {
        element.scrollLeft = value;
      }, scrollLeft);
      await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBe(scrollLeft);
    };

    await table.getByRole('button', { name: /^Category/ }).click();
    await page.getByRole('button', { name: 'Pin column' }).click();
    // Opening Category's menu scrolled the table to reach it.
    await scrollTo(0);
    const actionsLeft = (await actions.boundingBox())?.x;
    const titleLeft = await left('Title pinned');
    const categoryLeft = await left('Category pinned');
    const zuidLeft = (await left('ZUID')) ?? 0;

    await scrollTo(300);
    expect((await actions.boundingBox())?.x).toBe(actionsLeft);
    expect(await left('Category pinned')).toBe(categoryLeft);
    expect(await left('Title pinned')).toBe(titleLeft);
    expect(await left('ZUID')).toBe(zuidLeft - 300);

    await page.reload();
    await expect(table.getByRole('button', { name: 'Category pinned', exact: true })).toBeVisible();
  });
});

// Pixels a dialog's content sticks out past its sides; focus can scroll a clipped dialog sideways.
function horizontalOverflow(dialog: Locator) {
  return dialog.evaluate((element) => element.scrollWidth - element.clientWidth);
}

test('truncates a long item title inside the history header', async ({ page }) => {
  await openRoot(page);
  const title = longTitle(1);
  await page.getByRole('button', { name: `Open details for ${title}` }).click();
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog.getByRole('link', { name: 'Open in Zesty Manager' })).toBeVisible();

  expect(await horizontalOverflow(dialog)).toBe(0);
  const heading = dialog.getByRole('heading', { name: title, exact: true });
  expect(await heading.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
});

test('wraps a long unbroken node name inside dialogs', async ({ page }) => {
  const name = 'homepage_hero_carousel_items_with_localized_content_and_regional_fallbacks_v2';
  await openRoot(page);
  await addNativeChild(page, name);

  // The new node offers its own + menu once its schema loads.
  await page
    .getByRole('complementary', { name: 'Collection tree' })
    .getByText(name, { exact: true })
    .hover();
  await page.getByRole('button', { name: `Add related collections to ${name}` }).click();
  await page.getByRole('button', { name: 'Other collection or custom relationship…' }).click();
  const add = page.getByRole('dialog', { name: `Add below ${name}` });
  await expect(add).toBeVisible();
  expect(await horizontalOverflow(add)).toBe(0);
});
