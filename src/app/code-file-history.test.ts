import { describe, expect, it } from 'vitest';
import { buildCodeVersionOptions, formattedText, versionSource } from './code-file-history';

describe('buildCodeVersionOptions', () => {
  it('orders versions newest first and marks the latest saved and published ones', () => {
    const options = buildCodeVersionOptions({
      versions: [
        { number: 1, code: 'one', authorZuid: '5-author-one' },
        { number: 3, code: 'three' },
        { number: 2, code: 'two', authorZuid: '5-missing' },
      ],
      publishedVersion: 2,
      users: [{ id: '5-author-one', firstName: 'Ada', lastName: 'Keller' }],
      usersState: 'ready',
      upToDate: true,
    });

    expect(
      options.map((option) => [
        option.number,
        option.latestSaved,
        option.currentlyPublished,
        option.author ?? option.authorState,
      ]),
    ).toEqual([
      [3, true, false, 'unavailable'],
      [2, false, true, 'unavailable'],
      [1, false, false, 'Ada Keller'],
    ]);
  });
});

describe('versionSource', () => {
  it('colors a saved source like the Code tab, without its explanations', () => {
    const [line] = versionSource('/list.json', '{{each articles as a}}{{a.title}}{{end-each}}', {
      collections: [{ modelZuid: '6-articles01', name: 'articles', label: 'Articles' }],
      files: [],
    }).saved;
    const tokens = line?.tokens ?? [];

    expect(tokens.some((token) => token.hint !== undefined)).toBe(false);
    expect(
      tokens
        .filter(({ kind }) => kind !== 'delimiter' && kind !== 'text')
        .map(({ text, kind, ref }) => `${text} ${kind}${ref ? ` ${ref}` : ''}`),
    ).toEqual([
      'each keyword',
      'articles collection collection:6-articles01',
      'as keyword',
      'a alias collection:6-articles01',
      'a alias collection:6-articles01',
      '. operator',
      'title field collection:6-articles01',
      'end-each keyword',
    ]);
  });
});

describe('formattedText', () => {
  it('lays out JSON source the way the formatted source view shows it', () => {
    expect(
      formattedText('/list.json', '[{{each items as item}}"{{item.title}}"{{end-each}}]'),
    ).toBe(
      ['[', '  {{each items as item}}', '    "{{item.title}}"', '  {{end-each}}', ']'].join('\n'),
    );
  });
});
