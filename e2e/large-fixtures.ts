// A fictional instance with large data, for performance budgets and what happens while it renders.
import type { Page } from '@playwright/test';
import { blockExternalRequests, cors, fulfillPage, modelFields, rawItem } from './helpers';

export const largeInstanceUrl = 'https://8-performance.manager.zesty.io/';
export const largeCollectionUrl = `${largeInstanceUrl}content/6-performance-root`;

// Text columns that make the table as wide as those of real collections.
const extraFieldNames = Array.from({ length: 12 }, (_, index) => `extra_${index}`);

const rootItems = Array.from({ length: 10_000 }, (_, index) => ({
  ...rawItem(`7-performance-${String(index).padStart(6, '0')}`, {
    title: `Performance item ${index}`,
    score: (index * 7_919) % 10_000,
    childRef: '7-performance-child',
    ...Object.fromEntries(extraFieldNames.map((name) => [name, `Value of ${name}`])),
  }),
  meta: {
    ZUID: `7-performance-${String(index).padStart(6, '0')}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: `2026-02-${String((index % 28) + 1).padStart(2, '0')}T00:00:00.000Z`,
    version: 1,
  },
}));
const childItems = [rawItem('7-performance-child', { title: 'Performance child' })];
const model = (ZUID: string) => ({ ZUID, label: ZUID, name: ZUID.slice(2), type: 'pageset' });
const models = ['6-performance-root', '6-performance-child'].map(model);
const rootFields = modelFields('root', [
  ['title', 'Title', 'text'],
  ['score', 'Score', 'number'],
  ['childRef', 'Child', 'relationship', '6-performance-child'],
  ...extraFieldNames.map((name) => [name, name, 'text'] as const),
]);
const childFields = modelFields('child', [['title', 'Title', 'text']]);

// A long endpoint with loops, conditions, and includes, and enough other files to fill the list.
// Formatting moves each `end-each` to a line of its own. As saved, the headings wrap.
export const longFileLines = { saved: 2_000, formatted: 2_400 };

const longClass = 'title '.repeat(50).trim();
const longEndpoint = Array.from(
  { length: 400 },
  (_, index) => `{{each stories as s${index} where s${index}.score > ${index} limit 3}}
  <article class="card {{if {s${index}.score} = 1}}first{{end-if}}">
    <h2 class="${longClass}">{{s${index}.title}}</h2>
    <a href="/more?page={get_var.page}">{{s${index}.childRef.title}}</a>
  </article>{{end-each}}`,
).join('\n');
const codeFiles = Array.from({ length: 500 }, (_, index) => ({
  ZUID: `11-performance-${String(index).padStart(6, '0')}`,
  type: 'ajax-json',
  fileName: `/api/file-${index}.html`,
  code: index === 0 ? longEndpoint : '{{this.title}}',
  version: 1,
  contentModelZUID: null,
  updatedAt: '2026-02-01T00:00:00Z',
}));

/** What endpoints answer: an item a line, and just short enough to be colored once formatted. */
export const longAnswer = `[\n${Array.from({ length: 1_300 }, (_, id) =>
  JSON.stringify({
    id,
    title: `Alpine lake review ${id}`,
    url: `/stories/${id}`,
    tags: ['lake', 'summer'],
    featured: true,
  }),
).join(',\n')}\n]`;

/**
 * Answers for an instance with a wide collection of 10,000 items and a long code file. The app reads
 * the fields of each of the `otherModels` in the background, one request every 150 ms.
 */
export async function installLargeInstance(page: Page, { otherModels = 0 } = {}) {
  const others = Array.from({ length: otherModels }, (_, index) => model(`6-other-${index}`));
  await blockExternalRequests(page);
  await page.route('https://accounts.api.zesty.io/**', async (route) => {
    const isInstance = new URL(route.request().url()).pathname.endsWith('/instances/8-performance');
    const data = isInstance ? { randomHashID: 'performance' } : [];
    await route.fulfill({ headers: cors, json: { data } });
  });
  await page.route('https://performance-dev.webengine.zesty.io/**', async (route) => {
    await route.fulfill({ headers: cors, contentType: 'application/json', body: longAnswer });
  });
  await page.route('https://8-performance.api.zesty.io/**', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/content/models')) {
      await route.fulfill({ headers: cors, json: { data: [...models, ...others] } });
      return;
    }
    const child = url.pathname.includes('6-performance-child');
    if (url.pathname.endsWith('/fields')) {
      await route.fulfill({ headers: cors, json: { data: child ? childFields : rootFields } });
      return;
    }
    const limit = Number(url.searchParams.get('limit') ?? 2_500);
    const pageNumber = Number(url.searchParams.get('page') ?? 1);
    const data = child ? childItems : rootItems;
    await fulfillPage(route, data.slice((pageNumber - 1) * limit, pageNumber * limit));
  });
  await page.route('https://8-performance.api.zesty.io/v1/web/views*', async (route) => {
    const status = new URL(route.request().url()).searchParams.get('status');
    await route.fulfill({
      headers: cors,
      json: { data: codeFiles.map((file) => ({ ...file, status })) },
    });
  });
}
