import { describe, expect, it } from 'vitest';
import { bodyBlocks, bodyTokens, errorPageText, formattedBody } from './response-body';

describe('formattedBody', () => {
  it.each([
    ['incomplete JSON', '{"items":'],
    ['plain text', 'Parsley: unknown field'],
    ['an empty body', ''],
    ['markup nested too deep', `${'<div>'.repeat(5_000)}text`],
    ['too large markup', `<ul>${'<li>x'.repeat(200_000)}</ul>`],
  ])('leaves %s as received', (_, body) => {
    expect(formattedBody(body)).toBeUndefined();
  });

  it('indents JSON from its own text, keeping digits, repeated keys, and empty containers', () => {
    expect(formattedBody('\n\n{"id":9007199254740993,"a":1,"a":[],"b":{ },"c":[2],"s":"x\\",y"}'))
      .toBe(`{
  "id": 9007199254740993,
  "a": 1,
  "a": [],
  "b": {},
  "c": [
    2
  ],
  "s": "x\\",y"
}`);
  });

  it('keeps short runs of text on one line and nests the rest', () => {
    const html =
      '<!DOCTYPE html><html><head><title>Guides</title><meta charset="utf-8"></head>' +
      '<body>\n  <ul class="list"\n      id="articles"><li>First</li>\n<li><a href="/a">Second</a> article</li></ul>' +
      '<p>A paragraph that is long enough that it no longer fits on a single line of the formatted view, <em>with emphasis</em>.</p></body></html>';

    expect(formattedBody(html)).toBe(`<!DOCTYPE html>
<html>
  <head>
    <title>Guides</title>
    <meta charset="utf-8">
  </head>
  <body>
    <ul class="list" id="articles">
      <li>First</li>
      <li><a href="/a">Second</a> article</li>
    </ul>
    <p>
      A paragraph that is long enough that it no longer fits on a single line of the formatted view,
      <em>with emphasis</em>
      .
    </p>
  </body>
</html>`);
  });

  it('collapses only HTML whitespace and keeps the space inside inline elements', () => {
    expect(
      formattedBody('<p>\n  Hello<span> world</span>!  <b\n   class="x  y">Bye</b>\n</p>'),
    ).toBe('<p>Hello<span> world</span>!  <b class="x  y">Bye</b></p>');
  });

  it('closes implied ends and keeps stray closing tags', () => {
    const items = Array.from({ length: 12 }, (_, index) => `<li>Item ${index}`).join('');
    const formatted = formattedBody(`<ul>${items}</ul></div>`)!.split('\n');

    expect([...formatted.slice(0, 2), ...formatted.slice(12)]).toEqual([
      '<ul>',
      '  <li>Item 0',
      '  <li>Item 11',
      '</ul>',
      '</div>',
    ]);
  });

  it('keeps preformatted text exactly and re-indents scripts', () => {
    const html =
      '<div><pre>  a\n    b</pre>\n<script>\n        const a = "<b>";\n\n        if (a) run();\n</script>' +
      '<style>p{color:red}</style><!-- a\n comment --></div>';

    expect(formattedBody(html)).toBe(`<div>
  <pre>  a
    b</pre>
  <script>
    const a = "<b>";

    if (a) run();
  </script>
  <style>p{color:red}</style>
  <!-- a
 comment -->
</div>`);
  });

  it('treats every XML element as one that may have content', () => {
    const xml =
      '<?xml version="1.0"?><rss><channel><item><link>https://example.com/a-long-article-address</link>' +
      '<title>Article with a title long enough to wrap</title></item></channel></rss>';

    expect(formattedBody(xml)).toBe(`<?xml version="1.0"?>
<rss>
  <channel>
    <item>
      <link>https://example.com/a-long-article-address</link>
      <title>Article with a title long enough to wrap</title>
    </item>
  </channel>
</rss>`);
  });
});

describe('bodyTokens', () => {
  it.each([
    [
      'JSON keys, values, and punctuation',
      '{"id": -1.5e3, "ok": [true, null], "name": "a \\"b\\""}',
      'json',
      {
        'json-punctuation': ['{', ':', ',', ':', '[', ',', '],', ':', '}'],
        'json-key': ['"id"', '"ok"', '"name"'],
        number: ['-1.5e3'],
        builtin: ['true', 'null'],
        string: ['"a \\"b\\""'],
      },
    ],
    [
      'JSON that is cut off',
      '[{"title": "Unfinis',
      'json',
      { 'json-punctuation': ['[{', ':'], 'json-key': ['"title"'], string: ['"Unfinis'] },
    ],
    [
      'markup tags, attribute values, and comments',
      `<!DOCTYPE html><a href="/a?x>1" class='b'>1 < 2</a><!-- note -->`,
      'markup',
      {
        comment: ['<!DOCTYPE html>', '<!-- note -->'],
        'html-tag': ['<a href=', ' class=', '>', '</a>'],
        string: ['"/a?x>1"', "'b'"],
        text: ['1 < 2'],
      },
    ],
  ] as const)('colors %s', (_, body, format, expected) => {
    const tokens = bodyTokens(body, format);
    const runs: Record<string, string[]> = {};
    for (const { kind, text } of tokens) if (text.trim()) (runs[kind] ??= []).push(text);

    expect(runs).toEqual(expected);
    expect(tokens.map(({ text }) => text).join('')).toBe(body);
  });
});

describe('bodyBlocks', () => {
  const textOf = ({ tokens }: { readonly tokens: readonly { readonly text: string }[] }) =>
    tokens.map(({ text }) => text).join('');

  it('splits runs that span lines and keeps every character', () => {
    const body = '<p>\n<!-- a\nlong\nnote --></p>\n<b>x</b>';
    const blocks = bodyBlocks(bodyTokens(body, 'markup'), 2);
    expect(blocks.map(textOf)).toEqual(['<p>\n<!-- a\n', 'long\nnote --></p>\n', '<b>x</b>']);
    expect(blocks[1]!.tokens[0]).toEqual({ text: 'long\nnote -->', kind: 'comment' });
    expect(blocks.map(({ start, lineCount, columns }) => [start, lineCount, columns])).toEqual([
      [0, 2, 6],
      [2, 2, 12],
      [4, 1, 8],
    ]);
  });

  it('counts the empty line that a final line end leaves', () => {
    const blocks = bodyBlocks([{ text: 'a\nb\n', kind: 'text' }], 2);
    expect(blocks.map(({ start, lineCount }) => [start, lineCount])).toEqual([
      [0, 2],
      [2, 1],
    ]);
  });
});

describe('errorPageText', () => {
  it('reads the words of an error page and ignores other bodies', () => {
    expect(
      errorPageText(
        '<!doctype html><html><body><h1>WebEngine Error</h1>\n<p>Parsley: unknown field `venue.citty`</p><script>x()</script></body></html>',
      ),
    ).toBe('WebEngine Error — Parsley: unknown field `venue.citty`');
    expect(errorPageText('{"error":"bad"}')).toBeUndefined();
    expect(errorPageText('<p> </p>')).toBeUndefined();
  });
});
