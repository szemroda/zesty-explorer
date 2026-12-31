import { describe, expect, it } from 'vitest';
import type { CollectionSchema, ModelZuid } from '../domain';
import {
  analyzeParsley,
  formattedLines,
  matchingLines,
  parseParsley,
  queryParameterNames,
  savedLines,
  sourceModeFor,
  type AnalysisContext,
  type DisplayLine,
  type Step,
} from './index';

const articles = { modelZuid: '6-articles01' as ModelZuid, name: 'articles', label: 'Articles' };
const authors = { modelZuid: '6-authors001' as ModelZuid, name: 'authors', label: 'Authors' };
const categories = {
  modelZuid: '6-categories' as ModelZuid,
  name: 'categories',
  label: 'Categories',
};

const schemas: readonly CollectionSchema[] = [
  {
    modelZuid: articles.modelZuid,
    label: 'Articles',
    fields: [
      { id: '12-title0001', name: 'title', label: 'Title', kind: 'text' },
      { id: '12-published', name: 'published_at', label: 'Published at', kind: 'date' },
      { id: '12-hidden001', name: 'hidden', label: 'Hidden', kind: 'boolean' },
      {
        id: '12-category1',
        name: 'category',
        label: 'Category',
        kind: 'relationship',
        relatedModelZuid: categories.modelZuid,
      },
    ],
  },
  {
    modelZuid: authors.modelZuid,
    label: 'Authors',
    fields: [{ id: '12-fullname1', name: 'full_name', label: 'Full name', kind: 'text' }],
  },
  {
    modelZuid: categories.modelZuid,
    label: 'Categories',
    fields: [{ id: '12-cattitle1', name: 'title', label: 'Title', kind: 'text' }],
  },
];

const context: AnalysisContext = {
  collections: [articles, authors, categories],
  schemas: new Map(schemas.map((schema) => [schema.modelZuid, schema])),
  files: [{ id: '11-helpers001', fileName: 'json_helpers', type: 'snippet' }],
};

function explain(source: string, overrides: Partial<AnalysisContext> = {}) {
  const document = parseParsley(source);
  const analysis = analyzeParsley(document, { ...context, ...overrides });
  return { document, analysis };
}

function lineText(line: DisplayLine): string {
  return line.tokens.map((token) => token.text).join('');
}

// The formatted source, each line indented two spaces per level. Search and history lay it out
// without annotations, which has to give the same lines.
function format(source: string, mode?: 'json' | 'markup', fileName = '/x') {
  const { document, analysis } = explain(source);
  const layout = (annotations: typeof analysis.annotations) =>
    formattedLines(document, annotations, mode ?? sourceModeFor(fileName, document)).map(
      (line) => '  '.repeat(line.indent) + lineText(line),
    );
  const lines = layout(analysis.annotations);
  expect(layout([])).toEqual(lines);
  return lines;
}

// The messy one-line endpoint from the accepted prototype, with a relationship and a separator.
const articlesJson = `(** Blog listing. Do not rename **)
{{$limit = 12}}{{if {get_var.limit} }}{{$limit = {get_var.limit} }}{{end-if}}
[{{each articles as article where article.hidden != 1 sort by article.published_at desc, article.title limit {$limit} }}{"id":"{{article.zuid}}","title":"{{article.title.escapeForJs()}}","category":"{{article.category.title}}",
"author":{{each authors as author where author.zuid = '{article.author}' limit 1}}{"name":"{{author.full_name.escapeForJs()}}"}{{end-each}}}{{if {article._length} > {article._num} }},{{end-if}}{{end-each}}]`;

describe('Parsley presentation', () => {
  it('reproduces the source exactly as saved, including unrecognized syntax', () => {
    const sources = [
      articlesJson,
      '<ul>\n  {{each items as i}}<li>{{i.name}}</li>{{end-each}}\n</ul>\n',
      '{{ foo bar }} {{end-if}} {{ each broken }} {{ unclosed',
      '',
    ];
    for (const source of sources) {
      const { document, analysis } = explain(source);
      const lines = savedLines(document, analysis.annotations, sourceModeFor('/x.json', document));
      expect(lines.map(lineText).join('\n')).toBe(source);
    }
  });

  it('formats JSON by changing only whitespace outside string literals', () => {
    const source =
      '[{{each articles as a}}{"title" : "{{a.title}}  and   more",\n"n":  1}{{end-each}}]';
    const lines = format(source, 'json');

    expect(lines.join('').replace(/\s/g, '')).toBe(source.replace(/\s/g, ''));
    expect(lines).toEqual([
      '[',
      '  {{each articles as a}}',
      '    {',
      '      "title": "{{a.title}}  and   more",',
      '      "n": 1',
      '    }',
      '  {{end-each}}',
      ']',
    ]);
  });

  it('formats an extensionless endpoint that prints JSON as JSON', () => {
    const source = `{{if {get_var.q} }}
  {{ $q = {get_var.q} }}
{{end-if}}

{
   "items": [
{{each articles as a where a.title like '%{$q}%'}}
         {
            "title": "{{a.title}}"
         }
   {{if {a._length} != {a._num} }},{{end-if}}
{{end-each}}
    ]
}`;
    expect(sourceModeFor('/plans', parseParsley(source))).toBe('json');
    expect(format(source, undefined, '/plans')).toEqual([
      '{{if {get_var.q} }}',
      '  {{ $q = {get_var.q} }}',
      '{{end-if}}',
      '{',
      '  "items": [',
      "    {{each articles as a where a.title like '%{$q}%'}}",
      '      {',
      '        "title": "{{a.title}}"',
      '      }{{if {a._length} != {a._num} }},{{end-if}}',
      '    {{end-each}}',
      '  ]',
      '}',
    ]);
  });

  it('indents markup by its element nesting inside Parsley blocks', () => {
    const source = `<div class="root">
<div style="display:flex">
<h1>{{this.title}}</h1>
<img src="{{this.image}}">
{{if {this.note} }}
<p>{{this.note}}</p>
{{end-if}}
</div>
</div>`;
    expect(format(source, undefined, '/card.zhtml')).toEqual([
      '<div class="root">',
      '  <div style="display:flex">',
      '    <h1>{{this.title}}</h1>',
      '    <img src="{{this.image}}">',
      '    {{if {this.note} }}',
      '      <p>{{this.note}}</p>',
      '    {{end-if}}',
      '  </div>',
      '</div>',
    ]);
  });

  it('keeps blocks inside a JSON string or an HTML tag on their line', () => {
    const markup = '<a class="btn {{if x}}active{{end-if}}">Go</a>';
    expect(format('{"url": "{{if a.link}}{{a.link}}{{else}}#{{end-if}}"}', 'json')).toEqual([
      '{',
      '  "url": "{{if a.link}}{{a.link}}{{else}}#{{end-if}}"',
      '}',
    ]);
    expect(format(markup, 'markup')).toEqual([markup]);
  });

  it('keeps words apart in markup and breaks long loops at their clauses', () => {
    const source =
      '<p>Hello   world</p>\n\n\n{{each articles as article where article.hidden != 1 sort by article.title limit 25}}<b>{{article.title}}</b>{{end-each}}';
    expect(format(source, 'markup')).toEqual([
      '<p>Hello   world</p>',
      '',
      '{{each articles as article',
      '    where article.hidden != 1',
      '    sort by article.title',
      '    limit 25}}',
      '  <b>{{article.title}}</b>',
      '{{end-each}}',
    ]);
  });
});

describe('Parsley analysis', () => {
  it('explains nested loops, conditions, assignments, and comments in source order', () => {
    const { analysis } = explain(articlesJson);

    expect(analysis.steps.map((s) => [s.number, s.depth, s.title])).toEqual([
      ['', 0, 'Blog listing. Do not rename'],
      ['1', 0, 'Set $limit to 12'],
      ['2', 0, 'Only if ?limit is set'],
      ['2.1', 1, 'Set $limit to ?limit'],
      ['3', 0, 'Loop over Articles as “article”'],
      ['3.1', 1, 'Loop over Authors as “author”'],
    ]);
    expect(analysis.steps[4]?.details).toEqual([
      'Only where Articles › Hidden ≠ 1',
      'Sorted by Articles › Published at (newest first), then Articles › Title (A → Z)',
      'At most $limit items',
      'Outputs id, title, category, author',
    ]);
    expect(analysis.steps[5]?.details).toEqual([
      'Only where Authors › ZUID = Articles › author',
      'Only the first match',
      'Outputs name',
    ]);
    expect(analysis.gaps).toBe(0);
  });

  it('lists collections, fields, relationships, inputs, and variables it uses', () => {
    const { analysis } = explain(articlesJson);

    expect(
      analysis.usage.collections.map(({ collection, fields, access }) => ({
        name: collection.name,
        fields: fields.map((field) => field.name),
        access,
      })),
    ).toEqual([
      {
        name: 'articles',
        fields: ['title', 'published_at', 'hidden', 'category'],
        access: ['loop'],
      },
      { name: 'categories', fields: ['title'], access: ['relationship'] },
      { name: 'authors', fields: ['full_name'], access: ['loop'] },
    ]);
    expect(analysis.usage.inputs).toEqual([{ target: 'input:query:limit', label: '?limit' }]);
    expect(analysis.usage.variables.map((entry) => entry.label)).toEqual(['$limit']);
  });

  it('reports a field missing from the schema as unrecognized, not as an error', () => {
    const { analysis } = explain('{{each articles as a}}{{a.sponsor}}{{end-each}}');

    const [entry, ...others] = analysis.usage.unrecognized;
    expect(others).toEqual([]);
    expect(entry).toMatchObject({
      target: `unrecognized-field:${articles.modelZuid}:sponsor`,
      label: 'Articles › sponsor',
    });
    expect(entry?.detail).toContain('may be metadata or a field this session cannot see');
    const token = analysis.annotations.find(
      (annotation) => annotation.kind === 'unrecognized-reference',
    );
    expect(token?.hint).not.toMatch(/error|invalid/i);
    expect(analysis.gaps).toBe(0);
  });

  it('recognizes a collection whose name starts with a digit', () => {
    const { analysis } = explain(
      '{{each 210_plans as plan where plan.title != 1 limit 2}}{{plan.title}}{{end-each}}',
      { collections: [{ ...articles, name: '210_plans' }] },
    );

    expect(
      analysis.usage.collections.map(({ collection, fields, access }) => ({
        name: collection.name,
        fields: fields.map((field) => field.name),
        access,
      })),
    ).toEqual([{ name: '210_plans', fields: ['title'], access: ['loop'] }]);
    expect(analysis.usage.unrecognized).toEqual([]);
    expect(analysis.gaps).toBe(0);
  });

  it('keeps a bare ZUID argument whole instead of reading it as subtraction', () => {
    const unrecognized = (source: string) =>
      explain(source).analysis.usage.unrecognized.map((entry) => entry.label);

    expect(unrecognized('{{articles.filter(7-273868-0s0prv).title}}')).toEqual([]);
    expect(unrecognized('{{articles.filter(7-273868-abcdef).title}}')).toEqual([]);
    expect(unrecognized('{{articles.filter(7 - abcdef).title}}')).toEqual(['abcdef']);
  });

  it('explains a value piped through a filter such as `| lowercase`', () => {
    const { analysis } = explain(
      '{{each articles as a}}{{a.title.escapeForJs() | lowercase}}{{a.zuid | truncate(8)}}{{end-each}}',
    );

    expect(analysis.steps[0]?.details).toEqual([
      'Prints Articles › Title (escaped for JSON, lowercased); Articles › ZUID (truncate(8))',
    ]);
    expect(analysis.usage.unrecognized).toEqual([]);
    expect(analysis.gaps).toBe(0);
  });

  it('keeps a pipe in a bare-text value as text', () => {
    const { analysis } = explain('{{$title = Home | Blog}}');

    expect(analysis.steps[0]?.title).toBe('Set $title to Home | Blog');
  });

  it.each([
    ["not like '%news%'", 'does not contain news'],
    ["not like 'news%'", 'does not start with news'],
    ["not like '%news'", 'does not end with news'],
    ["not like 'news'", 'does not match news'],
    ['like "%news%"', 'contains news'],
  ])('explains the condition %s', (condition, text) => {
    const { steps } = explain(
      `{{each articles as a where a.title ${condition}}}{{end-each}}`,
    ).analysis;
    expect(steps[0]?.details).toContain(`Only where Articles › Title ${text}`);
  });

  it('counts an unreadable argument of a built-in function once', () => {
    expect(explain('{{if find_in_set($a.b ?? c, $list)}}{{end-if}}').analysis.gaps).toBe(1);
  });

  it('keeps an uncatalogued loop source neutral and does not describe its fields', () => {
    const { analysis } = explain('{{each sponsors as s}}{{s.name}}{{end-each}}');

    expect(analysis.steps[0]).toMatchObject({
      title: 'Loop over “sponsors” as “s”',
      details: [
        'Not matched to the collection catalog, so its fields are not described.',
        'Prints “sponsors” › name',
      ],
    });
    expect(analysis.usage.unrecognized.map((entry) => entry.target)).toEqual([
      'unrecognized:sponsors',
    ]);
    expect(analysis.usage.collections).toEqual([]);
  });

  it('follows method chains and keeps unknown calls visible with their arguments', () => {
    const { analysis } = explain(
      "{{articles.filter(z.hidden = 0).first().title}} {{articles.filter(title like '%parsley%').toJSON()}} {{articles.first().title.truncate(40)}}",
    );
    const functions = analysis.annotations.filter((annotation) => annotation.kind === 'function');

    expect(functions.map((annotation) => annotation.hint)).toEqual([
      'Keeps only the items that match the condition',
      'Picks the first item',
      'Keeps only the items that match the condition',
      expect.stringContaining('Serializes'),
      'Picks the first item',
      'Parsley method truncate(); its result is not explained here',
    ]);
    const fieldHints = analysis.annotations
      .filter((annotation) => annotation.kind === 'field')
      .map((annotation) => annotation.hint);
    expect(fieldHints).toEqual([
      'Articles › Hidden (yes/no)',
      'Articles › Title (text)',
      'Articles › Title (text)',
      'Articles › Title (text)',
    ]);
    expect(analysis.usage.unrecognized).toEqual([]);
  });

  it('distinguishes page, session, and cookie variables and request inputs', () => {
    const { analysis } = explain(
      '{{$_seen = 1}}{{@theme = dark}}{{post_var.email}}{{request.queryParam(city)}}{{request.pathPart(2)}}{{request.fullpath()}}{{$_seen}}',
    );

    expect(analysis.steps.map((s) => s.title)).toEqual([
      'Set session variable $_seen to 1',
      'Set cookie @theme to dark',
    ]);
    expect(explain('{{$format = Y-m-d}}').analysis.usage.unrecognized).toEqual([]);
    expect(analysis.usage.inputs.map((entry) => entry.label)).toEqual([
      'posted email',
      '?city',
      'URL path segment 2',
      'full request path with query',
    ]);
    expect(analysis.usage.variables.map((entry) => entry.label)).toEqual(['$_seen', '@theme']);
  });

  it('links a static include to its snippet and keeps a dynamic include unresolved', () => {
    const { analysis } = explain(
      '{{include json_helpers}}{{include footer}}{{include {get_var.part} }}',
    );

    expect(analysis.steps.map((s) => [s.title, s.snippet?.fileId])).toEqual([
      ['Insert the “json_helpers” snippet', '11-helpers001'],
      ['Insert the “footer” snippet', undefined],
      ['Insert a file chosen at runtime: ?part', undefined],
    ]);
    expect(analysis.steps[0]?.details).toEqual([
      'Its code is not analyzed here. Open the snippet to see its explanation.',
    ]);
  });

  it('marks remote requests as dependencies without describing their response', () => {
    const { analysis } = explain(
      '{{each api.json.get(https://api.example.test/v1?city={request.queryParam(city)}) as day limit 3}}{{day.summary}}{{end-each}}',
    );

    expect(analysis.usage.remote).toEqual([
      {
        target: 'remote:https://api.example.test/v1?city={request.queryParam(city)}',
        label: 'https://api.example.test/v1?city={request.queryParam(city)}',
        detail: 'api.json.get()',
      },
    ]);
    expect(analysis.steps[0]?.details).toEqual([
      'Fetches https://api.example.test/v1?city={request.queryParam(city)}',
      'The remote response is not described.',
      'At most 3 items',
      'Prints remote JSON › summary',
    ]);
    expect(analysis.usage.inputs.map((entry) => entry.label)).toEqual(['?city']);
  });

  it('binds `this` only in a view generated from a model', () => {
    const unbound = explain('{{this.title}}').analysis;
    expect(unbound.usage.unrecognized.map((entry) => entry.target)).toEqual(['unrecognized:this']);

    const bound = explain('{{this.title}}', { boundModelZuid: articles.modelZuid }).analysis;
    expect(bound.usage.unrecognized).toEqual([]);
    expect(bound.usage.collections[0]).toMatchObject({ access: ['bound'] });
  });

  it('marks unrecognized syntax and broken block structure as gaps', () => {
    const { analysis } = explain(
      '{{ foo bar }}{{end-if}}{{each articles as a whre a.x}}{{if {a.title}}}x{{end-each}}{{ unclosed',
    );

    expect(analysis.steps.map((s) => [s.kind, s.title])).toEqual([
      ['unrecognized', 'Not recognized: {{ foo bar }}'],
      ['unrecognized', 'Unmatched {{end-if}}'],
      ['loop', 'Loop over Articles as “a”'],
      ['condition', 'Only if Articles › Title is set'],
      ['unrecognized', 'Not recognized: {{'],
    ]);
    expect(analysis.steps[2]?.details).toContain('Not recognized: whre a.x');
    expect(analysis.steps[3]?.details).toContain('This condition is never closed with {{end-if}}.');
    expect(analysis.gaps).toBe(5);
  });

  it.each<[string, string, object, Partial<AnalysisContext>?]>([
    [
      'loop clauses in any order as filter, sort, limit',
      '{{each articles as a limit 10,20 order by rand()}}{{end-each}}{{each articles as b sort by b.title desc limit 0,5}}{{end-each}}',
      {
        steps: [
          { details: ['In random order', 'At most 20 items, skipping the first 10'] },
          { details: ['Sorted by Articles › Title (Z → A)', 'At most 5 items'] },
        ],
      },
    ],
    [
      'clause keywords only as whole words, in any case',
      '{{each articles AS a where a.limit > 3}}{{end-each}}',
      { steps: [{ details: ['Only where Articles › limit > 3'] }] },
    ],
    [
      'alternative closing tags',
      '{{each articles as a}}{{if {a.title}}}x{{endif}}{{/each}}',
      {
        gaps: 0,
        steps: [
          { title: 'Loop over Articles as “a”' },
          { title: 'Only if Articles › Title is set' },
        ],
      },
    ],
    [
      'a loop without its comma separators',
      '[{{each articles as a}}"{{a.title}}"{{if {a._length} > {a._num} }},{{end-if}}{{end-each}}]',
      { steps: [{ title: 'Loop over Articles as “a”' }] },
    ],
    [
      'a quoted `}}` inside its tag',
      '{{$x = "}}" }}after',
      { steps: [{ title: 'Set $x to "}}"' }] },
    ],
    [
      'an escaped quote and the `}}` after it inside the tag',
      '{{$x = "a\\"}}" }}after',
      { steps: [{ title: 'Set $x to "a\\"}}"' }] },
    ],
    [
      'an assignment whose value is only partly recognized',
      '{{$x = a.b ?? c}}',
      { steps: [{ details: ['Part of this value is not recognized.'] }] },
    ],
    [
      'an include named by a variable or interpolation as dynamic',
      '{{include $part}}{{include header_{get_var.lang}}}',
      { usage: { snippets: [{ dynamic: true }, { dynamic: true }] } },
    ],
    [
      'code it cannot parse inside call arguments as a gap, not text',
      '{{articles.filter(z.title ?? request.queryParam(q)).first().title}}',
      {
        gaps: 1,
        usage: {
          unrecognized: [{ label: '{{articles.filter(z.title ?? request.queryParam(q)).first…' }],
        },
      },
    ],
    [
      'a method chain on an interpolated value',
      '{{each {this.json_object}.json(arr) as item}}{{item.name}}{{end-each}}',
      { steps: [{ title: 'Loop over this Articles item › json_object (json(arr)) as “item”' }] },
      { boundModelZuid: articles.modelZuid },
    ],
  ])('reads %s', (_, source, expected, overrides) => {
    expect(explain(source, overrides).analysis).toMatchObject(expected);
  });

  it('asks for the schemas it needs to follow relationships', () => {
    const { analysis } = explain('{{each articles as a}}{{a.category.title}}{{end-each}}', {
      schemas: new Map([[articles.modelZuid, schemas[0]!]]),
    });
    expect(analysis.wantedModels).toEqual([categories.modelZuid]);
  });
});

describe('Parsley highlighting', () => {
  it('keeps repeated identical statements distinguishable', () => {
    const source =
      '{{if {get_var.a}}}\n{{$x = 1}}\n{{else}}\n{{$x = 1}}\n{{end-if}}\n{{if {get_var.b}}}\n{{$x = 1}}\n{{else}}\n{{$x = 1}}\n{{end-if}}';
    const { document, analysis } = explain(source);
    const assignments = analysis.steps.filter((s) => s.kind === 'assignment');
    const otherwise = analysis.steps.filter((s) => s.title === 'Otherwise');

    expect(new Set(assignments.map((s) => s.target)).size).toBe(4);
    expect(new Set(otherwise.map((s) => s.target)).size).toBe(2);
    const lines = savedLines(document, analysis.annotations, 'markup');
    expect([...matchingLines(lines, assignments[2]!.target)]).toEqual([6]);
    expect([...matchingLines(lines, otherwise[0]!.target)]).toEqual([2, 3, 4]);
  });

  it('highlights a loop and a collection in both presentations of a long file', () => {
    const filler = Array.from({ length: 60 }, (_, index) => `<p>Line ${index}</p>`).join('\n');
    const source = `${filler}\n{{each articles as article}}\n<h2>{{article.title}}</h2>\n{{end-each}}`;
    const { document, analysis } = explain(source);
    const [loop] = analysis.steps as [Step];
    const saved = savedLines(document, analysis.annotations, 'markup');
    const formatted = formattedLines(document, analysis.annotations, 'markup');

    expect([...matchingLines(saved, loop.target)]).toEqual([60, 61, 62]);
    expect([...matchingLines(formatted, loop.target)]).toEqual([60, 61, 62]);
    expect([...matchingLines(saved, `collection:${articles.modelZuid}`)]).toEqual([60, 61]);
    expect(formatted[61]?.indent).toBe(1);
  });
});

describe('Includes in published code', () => {
  it('resolves published names, and explains names that only latest files have', () => {
    const files = [{ id: '11-part', fileName: 'previous', type: 'snippet' }] as const;
    const latestFiles = [
      { id: '11-part', fileName: 'renamed', type: 'snippet' },
      { id: '11-draft', fileName: 'draft', type: 'snippet' },
    ] as const;
    const { analysis } = explain(
      '{{include previous}}{{include renamed}}{{include draft}}{{include nope}}',
      { files, latestFiles },
    );
    expect(
      analysis.usage.snippets.map(({ name, fileId, latestFileId, detail }) => [
        name,
        fileId ?? latestFileId,
        detail,
      ]),
    ).toEqual([
      ['previous', '11-part', undefined],
      ['renamed', '11-part', 'Published as “previous”'],
      ['draft', '11-draft', 'Not published'],
      ['nope', undefined, 'Not found in this instance’s files'],
    ]);
  });
});

describe('Query parameter discovery', () => {
  const file = (id: `11-${string}`, fileName: string, code: string, type = 'snippet') => ({
    id,
    fileName,
    type,
    code,
  });

  it('follows the given static includes recursively and names each parameter once', () => {
    const endpoint = file(
      '11-endpoint',
      '/api/list.json',
      '{{get_var.limit}}{{include helpers}}{{request.queryParam(tag)}}{{include {get_var.part} }}{{post_var.email}}',
      'ajax-json',
    );
    const helpers = file(
      '11-helpers',
      'helpers',
      '{{get_var.debug}}{{include nested}}{{get_var.limit}}',
    );
    const nested = file('11-nested', 'nested', '{{get_var.page}}{{include helpers}}');

    expect(queryParameterNames(endpoint, [endpoint, helpers, nested])).toEqual([
      'limit',
      'tag',
      'part',
      'debug',
      'page',
    ]);
    // Only the files it is given resolve.
    expect(queryParameterNames(endpoint, [endpoint])).toEqual(['limit', 'tag', 'part']);
  });
});
