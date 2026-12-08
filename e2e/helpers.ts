// Setup shared by the browser tests: fake Zesty responses and the token and URL steps users take.
import type { Page, Request, Route } from '@playwright/test';

export const syntheticToken = 'synthetic-session-token';

// The CORS headers Zesty answers the app's origin with.
export const cors = {
  'access-control-allow-origin': 'http://localhost:5173',
  'access-control-allow-headers': 'authorization,content-type',
  'access-control-allow-methods': 'GET,OPTIONS',
};

/** A Zesty content item with fixed timestamps. */
export function rawItem(ZUID: string, data: Readonly<Record<string, unknown>>) {
  return {
    data,
    meta: {
      ZUID,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
      version: 1,
    },
  };
}

// A field as name, label, datatype, then the related model ZUID and any other properties.
type FieldSpec = readonly [
  name: string,
  label: string,
  datatype: string,
  relatedModelZUID?: string,
  extra?: Readonly<Record<string, unknown>>,
];

/** The fields of a content model, with valid ZUIDs made from the model key and field names. */
export function modelFields(model: string, specs: readonly FieldSpec[]) {
  return specs.map(([name, label, datatype, relatedModelZUID, extra]) => ({
    ZUID: `12-${model}-${name.replaceAll('_', '-')}`,
    name,
    label,
    datatype,
    relatedModelZUID,
    ...extra,
  }));
}

/** Fulfills a Zesty list response whose page holds `data`. */
export function fulfillPage(route: Route, data: readonly unknown[]) {
  return route.fulfill({
    headers: cors,
    json: { data, _meta: { totalResults: data.length, start: 0, offset: 0, limit: data.length } },
  });
}

/**
 * Lets requests to the app through and aborts every other one, reporting it to `onBlocked`.
 * Routes added later take precedence, so fixtures add their Zesty routes after this one.
 */
export async function blockExternalRequests(
  page: Page,
  onBlocked: (request: Request) => void = () => {},
) {
  await page.route('**/*', async (route) => {
    if (new URL(route.request().url()).hostname === 'localhost') {
      await route.continue();
      return;
    }
    onBlocked(route.request());
    await route.abort('blockedbyclient');
  });
}

/** Opens the app and continues with the synthetic session token. */
export async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('Zesty session token').fill(syntheticToken);
  await page.getByRole('button', { name: 'Continue' }).click();
}

/** Opens a pasted Zesty URL from the instance picker. */
export async function pasteUrl(page: Page, url: string) {
  await page.getByLabel('Or paste a Zesty URL').fill(url);
  await page.getByLabel('Or paste a Zesty URL').press('Enter');
}
