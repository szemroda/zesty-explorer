import { describe, expect, it } from 'vitest';
import {
  completeZestyUrl,
  instanceReferenceFor,
  parseCollectionReference,
  parseInstanceReference,
} from './index';

const apiBaseUrl = {
  production: 'https://8-abc123.api.zesty.io/v1',
  stage: 'https://8-abc123.api.stage.zesty.io/v1',
  development: 'http://8-abc123.api.dev.zesty.io/v1',
} as const;
type Deployment = keyof typeof apiBaseUrl;

describe('InstanceReferenceParser', () => {
  it('normalizes instance ZUIDs and hosts when building a reference', () => {
    expect(instanceReferenceFor('8-ABC123', 'stage')).toEqual({
      instanceZuid: '8-abc123',
      deployment: 'stage',
      apiBaseUrl: apiBaseUrl.stage,
      managerBaseUrl: 'https://8-abc123.manager.stage.zesty.io',
    });
  });

  it.each<[string, Deployment, string?]>([
    ['https://8-abc123.manager.zesty.io/', 'production'],
    [
      'https://8-abc123.manager.zesty.io/schema/6-model123/fields?tab=settings#panel',
      'production',
      '6-model123',
    ],
    ['https://8-abc123.api.stage.zesty.io/v1/content/models', 'stage'],
    [
      'https://8-abc123.api.zesty.io/v1/content/models/6-model123/fields?lang=en-US',
      'production',
      '6-model123',
    ],
    ['http://8-abc123.api.dev.zesty.io/v1/content/models/6-model123', 'development', '6-model123'],
  ])('accepts %s', (input, deployment, suggestedModelZuid) => {
    const parsed = parseInstanceReference(input);
    expect(parsed).toMatchObject({
      ok: true,
      value: { instanceZuid: '8-abc123', deployment, apiBaseUrl: apiBaseUrl[deployment] },
    });
    expect(parsed.ok && parsed.value.suggestedModelZuid).toBe(suggestedModelZuid);
  });

  it.each([
    'https://evil.example/content/6-model123',
    'https://8-abc123.api.zesty.io/',
    'https://8-abc123.api.zesty.io/v2/content/models',
    'https://8-abc123.api.zesty.io/v1/content/items',
  ])('rejects %s without returning a request target', (input) => {
    const parsed = parseInstanceReference(input);
    expect(parsed.ok).toBe(false);
    expect(JSON.stringify(parsed)).not.toContain('apiBaseUrl');
  });
});

describe('completeZestyUrl', () => {
  it.each([
    [' 8-abc123.manager.zesty.io/content ', 'https://8-abc123.manager.zesty.io/content'],
    ['8-abc123.Manager.dev.zesty.io', 'http://8-abc123.Manager.dev.zesty.io:8080'],
    ['8-abc123.manager.dev.zesty.io:8080/', 'http://8-abc123.manager.dev.zesty.io:8080/'],
    ['8-abc123.api.dev.zesty.io/v1', 'http://8-abc123.api.dev.zesty.io/v1'],
    ['8-abc123.manager.zesty.iodine', '8-abc123.manager.zesty.iodine'],
    ['stories', 'stories'],
  ])('completes %s', (text, url) => {
    expect(completeZestyUrl(text)).toBe(url);
  });
});

describe('CollectionReferenceParser', () => {
  it.each<[string, Deployment, string, string?]>([
    [
      'https://8-abc123.manager.zesty.io/content/6-model123/7-item123/edit?ignored=yes#panel',
      'production',
      'content',
      '7-item123',
    ],
    ['https://8-abc123.cms.stage.content.one/blocks/6-model123/', 'stage', 'blocks'],
    ['http://8-abc123.manager.dev.zesty.io:8080/content/6-model123', 'development', 'content'],
    [
      'https://8-abc123.api.zesty.io/v1/content/models/6-model123/items?limit=20',
      'production',
      'content',
    ],
  ])('accepts %s', (input, deployment, area, itemZuid) => {
    const parsed = parseCollectionReference(input);
    expect(parsed).toMatchObject({
      ok: true,
      value: { modelZuid: '6-model123', deployment, area, apiBaseUrl: apiBaseUrl[deployment] },
    });
    expect(parsed.ok && parsed.value.itemZuid).toBe(itemZuid);
  });

  it.each([
    'https://evil.example/content/6-model123',
    'https://8-abc123.manager.zesty.io/content',
    'https://8-abc123.manager.zesty.io/content/new',
    'https://8-abc123.manager.zesty.io/content/import',
    'https://8-abc123.manager.zesty.io/content/7-item123',
    'https://8-abc123.api.zesty.io/v1/content/models/6-model123/items/7-item123',
    'javascript:alert(1)',
    'https://8-abc123.manager.zesty.io/content/6-model123/%E0%A4%A',
  ])('rejects %s without returning a request target', (input) => {
    const parsed = parseCollectionReference(input);
    expect(parsed.ok).toBe(false);
    expect(JSON.stringify(parsed)).not.toContain('apiBaseUrl');
  });
});
