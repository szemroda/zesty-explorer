import { describe, expect, it } from 'vitest';
import type { CollectionSchema, ContentItem, ModelZuid } from '../domain';
import {
  checkImport,
  fileLines,
  indexExistingPaths,
  mapColumn,
  importableRowsCsv,
  markdownReport,
  matchesLineQuery,
  needsAttention,
  parseCsv,
  parseLineQuery,
  problemRowsCsv,
  summarize,
  takesAnyLine,
  suggestMapping,
  zestyPathPart,
  type ColumnCheck,
  type ImportCheck,
  type ImportMapping,
} from './index';

const countries = '6-countries' as ModelZuid;
const unreadable = String.fromCodePoint(0xfffd);

const schema: CollectionSchema = {
  modelZuid: '6-cities',
  label: 'Cities',
  fields: [
    { id: '12-title', name: 'title', label: 'Title', kind: 'text', required: true },
    { id: '12-rating', name: 'rating', label: 'Rating', kind: 'number' },
    {
      id: '12-country',
      name: 'country',
      label: 'Country',
      kind: 'relationship',
      relatedModelZuid: countries,
    },
    { id: '12-body', name: 'body', label: 'Body', kind: 'text' },
  ],
};

const existingItems: readonly ContentItem[] = [
  { id: '7-city-munich', fields: {}, metadata: {}, raw: { web: { pathPart: 'munich' } } },
  {
    id: '7-city-paris-texas',
    fields: {},
    metadata: {},
    raw: { web: { pathPart: 'paris', parentZUID: '7-country-us' } },
  },
];

const cities = [
  'title,path,rating,country,body,internal_id,body',
  'Berlin East,Berlin East,4.5,7-country-de,draft,101,"Quiet, green"',
  'Berlin East again,berlin-east,4,7-country-de,,102,Duplicate',
  ',hamburg,3,7-country-de,,103,No title',
  'Munich,Munich,5,7-country-de,,104,Already there',
  'Paris,paris,4,France,,105,"She said ""oui"", twice"',
  'Lyon,lyon,4,7-country-xx,,106,Unknown country',
  `K${unreadable}ln,koln,"4,5",7-country-de,,107,Cathedral`,
  ',,,,,,',
  'Dresden,dresden,4,7-country-de,,108,"Baroque',
  'and rebuilt"',
  'Leipzig,leipzig,n/a,Germany,,109,"Line one',
  'line two"',
].join('\n');

function check(
  csv = cities,
  collection = schema,
  unchecked: ImportCheck['unchecked'] = [],
  mapping?: ImportMapping,
): ImportCheck {
  return checkImport({
    fileName: 'cities.csv',
    parsed: parseCsv(csv),
    mapping: mapping ?? suggestMapping(parseCsv(csv).header, collection, 'pageset'),
    schema: collection,
    modelType: 'pageset',
    existingPaths: indexExistingPaths(existingItems),
    relatedItems: new Map([[countries, new Set(['7-country-de', '7-country-fr'])]]),
    unchecked,
  });
}

// What Zesty does with a column, e.g. “title → title, path part” or “body shadowed”.
function describeColumn(column: ColumnCheck): string {
  if (column.status === 'shadowed') return `${column.header} shadowed`;
  const targets = [column.field?.name, column.pathPart ? 'path part' : undefined].filter(Boolean);
  if (targets.length === 0) return `${column.header} dropped`;
  return `${column.header} → ${targets.join(', ')}`;
}

describe('checkImport', () => {
  it('predicts the outcome of each row of a pageset and reconciles the line count', () => {
    const result = check();

    expect(result.rows.map((row) => row.outcome)).toEqual([
      'created',
      'rejected',
      'rejected',
      'rejected',
      'rejected',
      'rejected',
      'at-risk',
      'created',
      'rejected',
    ]);
    expect(result.rows[1]).toMatchObject({
      pathPart: 'berlin-east',
      issues: [{ code: 'path-duplicate', column: 'path', relatedRow: 1, certainty: 'likely' }],
    });
    expect(result.rows[2]).toMatchObject({ issues: [{ code: 'required-empty', column: 'title' }] });
    expect(result.rows[3]).toMatchObject({ issues: [{ code: 'path-in-zesty' }] });
    expect(result.rows[3]?.issues[0]?.message).toContain('7-city-munich');
    expect(result.rows[4]).toMatchObject({
      issues: [{ code: 'relationship-not-zuid', value: 'France' }],
    });
    expect(result.rows[5]).toMatchObject({
      issues: [{ code: 'relationship-unknown', value: '7-country-xx' }],
    });
    expect(result.rows[6]).toMatchObject({
      issues: [{ code: 'number-invalid', value: '4,5', certainty: 'possible' }],
    });
    expect(result.rows[6]?.issues[0]?.message).toContain('use a dot for decimals');
    expect(result.rows[0]?.values.body).toBe('Quiet, green');
    expect(result.unreadableTextRows.map((row) => row.row)).toEqual([7]);
    expect(result.multilineRows.map((row) => row.row)).toEqual([8, 9]);
    expect(result.funnel).toEqual({
      dataLines: 12,
      continuationLines: 2,
      skippedBlankLines: 1,
      rejected: 6,
      atRisk: 1,
      created: 3,
    });
  });

  it('maps columns by name and drops unknown and shadowed ones', () => {
    const { columns } = check();

    expect(columns.map(describeColumn)).toEqual([
      'title → title',
      'path → path part',
      'rating → rating',
      'country → country',
      'body shadowed',
      'internal_id dropped',
      'body → body',
    ]);
    expect(columns[4]?.filled).toBe(1);
    expect(columns[5]?.filled).toBe(9);
  });

  it('maps a column to the field with that name before one with that label', () => {
    const fields = [
      { id: '12-heading', name: 'title', label: 'Heading', kind: 'text' },
      { id: '12-seo', name: 'seo_title', label: 'Title', kind: 'text' },
    ] as const;
    const mapping = suggestMapping(['title', 'heading'], { ...schema, fields }, 'dataset');
    expect([...mapping.fields]).toEqual([['title', '12-heading']]);
  });

  it('flags a day the calendar does not have', () => {
    const fields = [{ id: '12-day', name: 'day', label: 'Day', kind: 'date' }] as const;
    const result = check('day\n2024-02-29\n2024-02-30\n2024-02-30 10:00', { ...schema, fields });
    expect(result.rows.map((row) => row.outcome)).toEqual(['created', 'at-risk', 'at-risk']);
  });

  it('counts lines after a header that spans two lines and follows a blank one', () => {
    const result = check('\ntitle,"path\npart"\nBerlin,berlin\n');
    expect(result.funnel).toMatchObject({ dataLines: 2, skippedBlankLines: 1, created: 1 });
    expect(fileLines(result).map(({ kind, line }) => [kind, line])).toEqual([
      ['blank', 1],
      ['record', 4],
    ]);
  });

  it('checks the columns the user maps, whatever their headers', () => {
    const csv = 'Town,Link,Score\nBerlin,berlin,4.5\nBerlin again,Berlin,x\n';
    const parsed = parseCsv(csv);
    const suggested = suggestMapping(parsed.header, schema, 'pageset');

    expect(check(csv).funnel).toMatchObject({ rejected: 2, created: 0 });
    let mapping = mapColumn(suggested, 'Town', '12-title');
    mapping = mapColumn(mapping, 'Score', '12-rating');
    const result = check(csv, schema, [], { ...mapping, pathPart: 'Link' });

    expect(result.columns.map(describeColumn)).toEqual([
      'Town → title',
      'Link → path part',
      'Score → rating',
    ]);
    expect(result.rows.map((row) => row.primary?.code)).toEqual([undefined, 'path-duplicate']);
    expect(result.rows[1]?.issues.map((issue) => issue.code)).toEqual([
      'number-invalid',
      'path-duplicate',
    ]);
  });

  it('maps a field from one column at a time, and a column to one field', () => {
    const header = ['title', 'name', 'path'];
    const suggested = suggestMapping(header, schema, 'pageset');
    const moved = mapColumn(suggested, 'name', '12-title');

    expect([...suggested.fields]).toEqual([['title', '12-title']]);
    expect(suggested.pathPart).toBe('path');
    expect([...moved.fields]).toEqual([['name', '12-title']]);
    expect([...mapColumn(moved, 'name', '12-body').fields]).toEqual([['name', '12-body']]);
    expect([...mapColumn(moved, 'name', undefined).fields]).toEqual([]);
  });

  it('suggests as path part only a slug-like column that no field takes', () => {
    const withUrl = {
      ...schema,
      fields: [
        ...schema.fields,
        { id: '12-url', name: 'url', label: 'URL', kind: 'text' } as const,
      ],
    };

    expect(suggestMapping(['title', 'url', 'slug'], withUrl, 'pageset').pathPart).toBe('slug');
    expect(suggestMapping(['title', 'slug'], withUrl, 'dataset').pathPart).toBeUndefined();
  });

  it('puts a missing required field on no column, even one named like the field', () => {
    const csv = 'title,body\nBerlin,Quiet\n';
    const mapping = mapColumn(
      suggestMapping(['title', 'body'], schema, 'pageset'),
      'title',
      '12-body',
    );
    const [row] = check(csv, schema, [], mapping).rows;

    expect(row?.issues).toEqual([expect.objectContaining({ code: 'required-missing' })]);
    expect(row?.issues[0]).not.toHaveProperty('column');
  });

  it('turns a column that also fills a field into the path part', () => {
    const csv = 'title\nBerlin\nberlin\n';
    const mapping = { ...suggestMapping(['title'], schema, 'pageset'), pathPart: 'title' };
    const result = check(csv, schema, [], mapping);

    expect(result.columns.map(describeColumn)).toEqual(['title → title, path part']);
    expect(result.rows.map((row) => row.outcome)).toEqual(['created', 'rejected']);
  });

  it('reconciles when a skipped blank record spans several lines', () => {
    const result = check('title,path\nBerlin,berlin\n"\n",\nParis,paris\n');
    const { funnel } = result;

    expect(result.rows.map((row) => row.record.line)).toEqual([2, 5]);
    expect(
      funnel.dataLines - funnel.rejected - funnel.skippedBlankLines - funnel.continuationLines,
    ).toBe(funnel.created);
    expect(fileLines(result).filter((entry) => entry.kind === 'unread')).toEqual([]);
  });

  it('counts each row once, under its most certain reason', () => {
    const { reasons, funnel } = check();

    expect(reasons.map((reason) => [reason.key, reason.rows.map((row) => row.row)])).toEqual([
      ['relationship-not-zuid', [5, 9]],
      ['path-duplicate', [2]],
      ['required-empty', [3]],
      ['path-in-zesty', [4]],
      ['relationship-unknown', [6]],
      ['number-invalid', [7]],
    ]);
    expect(check().rows[8]?.issues.map((issue) => issue.code)).toEqual([
      'number-invalid',
      'relationship-not-zuid',
    ]);
    expect(reasons.reduce((sum, reason) => sum + reason.rows.length, 0)).toBe(
      funnel.rejected + funnel.atRisk,
    );
  });

  it('rejects every row when a required field has no column', () => {
    const result = check(cities, {
      ...schema,
      fields: [
        ...schema.fields,
        { id: '12-teaser', name: 'teaser', label: 'Teaser', kind: 'text', required: true },
      ],
    });

    expect(result.rows.every((row) => row.issues[0]?.code === 'required-missing')).toBe(true);
    expect(result.reasons[0]).toMatchObject({ title: 'Teaser has no column' });
    expect(result.reasons[0]?.rows).toHaveLength(9);
    expect(result.funnel).toMatchObject({ rejected: 9, atRisk: 0, created: 0 });
  });

  it('leaves a URL free when the row that uses it first won’t import', () => {
    const result = check('title,path\n,hamburg\nHamburg,Hamburg\nHamburg again,hamburg\n');

    expect(result.rows.map((row) => row.outcome)).toEqual(['rejected', 'created', 'rejected']);
    expect(result.rows[2]?.primary).toMatchObject({ code: 'path-duplicate', relatedRow: 2 });
  });

  it.each([
    [
      'a yes/no value even when the field lists options',
      { kind: 'boolean', options: [{ value: '0', label: 'No' }] },
      ['true', 'maybe'],
      [[], ['boolean-invalid']],
    ],
    [
      'dates written as YYYY-MM-DD, with an optional time',
      { kind: 'date' },
      ['2024-03-01', '2024-03-01 09:30', '42', 'TBD 5', '01/03/2024'],
      [[], [], ['date-invalid'], ['date-invalid'], ['date-invalid']],
    ],
  ] as const)('accepts only %s', (_, field, values, codes) => {
    const csv = ['title,path,extra', ...values.map((value, i) => `T${i},t${i},${value}`)].join(
      '\n',
    );
    const result = check(csv, {
      ...schema,
      fields: [...schema.fields, { id: '12-extra', name: 'extra', label: 'Extra', ...field }],
    });
    expect(result.rows.map((row) => row.issues.map((issue) => issue.code))).toEqual(codes);
  });

  it('applies Zesty’s path-part transform without collapsing dashes', () => {
    expect(zestyPathPart('  Fish & Chips! ')).toBe('fish-and-chips-');
    expect(zestyPathPart('Berlin  East')).toBe('berlin--east');
  });
});

describe('summarize', () => {
  it('groups findings so the deductions add up to the funnel', () => {
    const groups = summarize(check());

    expect(groups.map((group) => [group.id, group.deducted])).toEqual([
      ['file', undefined],
      ['rejected', 6],
      ['not-entries', 3],
      ['possible', undefined],
      ['ignored', undefined],
    ]);
    const [file, rejected, notEntries, possible, ignored] = groups;
    expect(file?.findings.map((finding) => finding.id)).toEqual(['encoding']);
    expect(file?.findings[0]?.lines).toEqual(new Set([8]));
    expect(rejected?.findings.map((finding) => finding.count)).toEqual([2, 1, 1, 1, 1]);
    expect(notEntries?.findings).toMatchObject([
      { id: 'blank', count: 1, lines: new Set([9]) },
      { id: 'multiline', count: 2, lines: new Set([10, 12]) },
    ]);
    expect(possible?.findings).toMatchObject([{ id: 'number-invalid', tone: 'at-risk' }]);
    expect(ignored?.findings.map((finding) => finding.column)).toEqual([4, 5]);
  });

  it('finds every row with a problem, also where another problem decides the outcome', () => {
    const csv = 'title,path,rating,country\n,a,x,7-country-de\nB,b,y,Germany\nC,c,z,\n';
    const groupOf = (text: string, id: string) =>
      summarize(check(text)).find((group) => group.id === id)?.findings;

    expect(groupOf(csv, 'possible')).toMatchObject([
      { label: 'Not a number', count: 1, countedElsewhere: 2, lines: new Set([2, 3, 4]) },
    ]);
    // Without the row it decides, the problem is still listed, outside the subtraction.
    const withoutLast = csv.replace('C,c,z,\n', '');
    expect(groupOf(withoutLast, 'possible')).toBeUndefined();
    expect(groupOf(withoutLast, 'additional')).toMatchObject([{ label: 'Not a number', count: 2 }]);
  });

  it('shows only the file problems when Zesty would reject the whole file', () => {
    const result = check('title,path\nBerlin,berlin\nParis,paris,extra\n');

    expect(result.fileRejected).toBe(true);
    expect(result.rows.map((row) => row.outcome)).toEqual(['rejected']);
    expect(result.funnel).toMatchObject({ rejected: 0, created: 0 });
    expect(summarize(result)).toMatchObject([
      {
        id: 'file-rejected',
        findings: [{ label: 'Line 3 has 3 columns; the header has 2.', lines: new Set([3]) }],
      },
    ]);
  });

  it('sums up many unreadable lines of a kind, after the quotes that may have caused them', () => {
    const [group] = summarize(check(`title,path\n${'Berlin\n'.repeat(120)}Par"is,paris\n`));
    expect(group?.findings).toMatchObject([
      { id: 'file-stray-quote-122', lines: new Set([122]) },
      { label: 'Wrong number of columns', count: 120 },
    ]);
  });

  it('asks about the file and collection when no column fills a field', () => {
    const [file] = summarize(check('sku,price\nA1,20\n'));
    expect(file?.findings[0]?.label).toBe('No column fills a field of this collection');
  });

  it('names a semicolon delimiter as the cause when it breaks the line structure', () => {
    const result = check(['title;path', 'Berlin;berlin', 'Café;4,5'].join('\n'));

    expect(summarize(result)).toMatchObject([
      {
        id: 'file-rejected',
        findings: [
          { id: 'delimiter', label: 'Columns are separated by semicolons' },
          { label: 'Line 3 has 2 columns; the header has 1.' },
        ],
      },
    ]);
  });

  it('names each collection that could not be compared, and why', () => {
    const [file] = summarize(
      check('title,path\nBerlin,berlin', schema, [
        { label: 'Cities', target: true, because: 'item-limit' },
        { label: 'Countries', target: false, because: 'failed' },
      ]),
    );

    expect(file?.findings.map(({ label, fix }) => `${label}. ${fix}`)).toEqual([
      'Cities was read only in part. Only 200,000 of its items can be read, so a URL already in use can go unnoticed.',
      'Countries couldn’t be read. Its ZUIDs weren’t checked.',
    ]);
  });
});

describe('file lines', () => {
  it('finds lines by position inside multi-line records, by row, by text, and by finding', () => {
    const result = check();
    const lines = fileLines(result);
    const find = (query: string) =>
      lines
        .filter((entry) => matchesLineQuery(entry, parseLineQuery(query)))
        .map((entry) => entry.line);

    expect(lines.map((entry) => [entry.line, entry.kind])).toContainEqual([9, 'blank']);
    expect(
      lines.filter((entry) => needsAttention(entry, false)).map((entry) => entry.line),
    ).toEqual([3, 4, 5, 6, 7, 8, 12]);
    expect(parseLineQuery(' Line 11 ')).toEqual({ kind: 'line', line: 11 });
    expect(find('line 11')).toEqual([10]);
    expect(find('line 9')).toEqual([9]);
    expect(find('row 7')).toEqual([8]);
    expect(find('#9')).toEqual([12]);
    expect(find('BERLIN')).toEqual([2, 3]);
    expect(find('')).toHaveLength(lines.length);
    expect(lines.filter((entry) => takesAnyLine(entry, new Set([11]))).map((e) => e.line)).toEqual([
      10,
    ]);
  });
});

describe('exports', () => {
  it('writes problem rows as valid CSV with a problem column', () => {
    const result = check();
    const problems = problemRowsCsv(result);
    const reparsed = parseCsv(problems.text);

    expect(problems).toMatchObject({ fileName: 'cities.problems.csv', rows: 7 });
    expect(problems.text).toContain('"4,5"');
    expect(problems.text).toContain('"She said ""oui"", twice"');
    expect(problems.text).toContain('"Line one\nline two"');
    expect(reparsed.fileProblems).toEqual([]);
    expect(reparsed.header).toEqual([...result.parsed.header, 'problem']);
    expect(reparsed.records.map((record) => record.cells.slice(0, -1))).toEqual(
      result.rows.filter((row) => row.outcome !== 'created').map((row) => row.record.cells),
    );
    expect(reparsed.records[0]?.cells.at(-1)).toMatch(/^Won.t import: .*like row 1\.$/);
    expect(reparsed.records[5]?.cells.at(-1)).toMatch(/^May fail: /);
    expect(importableRowsCsv(result).rows).toBe(3);
  });

  it('states the reconciliation in the Markdown report', () => {
    const result = check();
    const report = markdownReport(result, summarize(result), 'Cities');

    expect(report).toContain('# Import check: cities.csv → Cities');
    expect(report).toContain('**3 items expected** from 12 lines.');
    expect(report).toContain('12 lines − 6 won’t import − 3 lines that aren’t rows = 3 items');
    expect(report).toContain('## Won’t import (−6)');
    expect(report).toContain(
      'Columns: title → Title, rating → Rating, country → Country, body → Body. Path part from path.',
    );
  });
});
