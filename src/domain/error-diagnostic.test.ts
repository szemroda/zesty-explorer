import { Result, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { decodeShape, safeRequestUrl } from './error-diagnostic';
import { ItemZuidSchema } from './zuid-schema';

describe('safe request diagnostics', () => {
  it('removes credentials and secret-shaped URL parameters', () => {
    expect(
      safeRequestUrl(
        'https://user:password@8-abc123.api.zesty.io/items?lang=en-US&access_token=private&api_key=secret#fragment',
      ),
    ).toBe('https://8-abc123.api.zesty.io/items?lang=en-US');
  });
});

describe('unsupported shape diagnostics', () => {
  const schema = Schema.Struct({
    meta: Schema.Struct({ ZUID: ItemZuidSchema }),
    options: Schema.NullOr(
      Schema.Union([Schema.Array(Schema.String), Schema.Record(Schema.String, Schema.Unknown)]),
    ),
  });
  const issues = (input: unknown) => {
    const decoded = decodeShape(schema, 'Unsupported.', input);
    return Result.isFailure(decoded) ? decoded.failure.diagnostic?.issues : undefined;
  };

  it.each([
    [
      'a missing key, with the type it needed',
      { meta: {}, options: null },
      { path: '$.meta.ZUID', expected: 'string matching required format', received: 'missing' },
    ],
    [
      'a union with no member of the value type, with every allowed type',
      { meta: { ZUID: '7-abcdef' }, options: 5 },
      { path: '$.options', expected: 'array or object or null', received: 'number' },
    ],
    [
      'the value inside the union member of its type',
      { meta: { ZUID: '7-abcdef' }, options: [1] },
      { path: '$.options[0]', expected: 'string', received: 'number' },
    ],
  ])('reports %s', (_, input, issue) => {
    expect(issues(input)).toEqual([issue]);
  });
});
