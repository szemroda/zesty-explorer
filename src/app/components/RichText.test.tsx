import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { parseRichText } from '../rich-text';
import { RichText } from './RichText';

describe('RichText', () => {
  it.each([
    {
      behavior: 'keeps formatting and flattens blocks onto one line without merging words',
      layout: 'inline',
      html:
        '<p><strong>Banana on a</strong> <span style="text-decoration: underline;">tree</span>. ' +
        'This <em>is</em> text.</p><p>Second</p>Before<div>After</div><ul><li>Parent<ul><li>Child</li></ul></li></ul>',
      rendered:
        '<strong>Banana on a</strong> <u>tree</u>. This <em>is</em> text. Second Before After Parent Child',
    },
    {
      behavior: 'keeps paragraphs and lists as blocks',
      layout: 'block',
      html: '<h2>Title</h2><ul><li>One</li><li>Two<br>lines</li></ul>',
      rendered:
        '<div class="my-2 font-semibold">Title</div> <ul> <li>One</li> <li>Two<br>lines</li> </ul>',
    },
    {
      behavior: 'keeps only the text of unknown elements, including ones named like object keys',
      layout: 'block',
      html: '<constructor>one</constructor> <toString>two</toString>',
      rendered: 'one two',
    },
    {
      behavior: 'drops attributes, scripts, and handlers from stored markup',
      layout: 'block',
      html:
        '<p onclick="alert(1)" class="x"><a href="javascript:alert(1)">link</a>' +
        '<script>alert(1)</script><img src="x" onerror="alert(1)" alt="Logo"></p>',
      rendered:
        '<p><span class="text-primary underline underline-offset-2">link</span>' +
        '<span class="text-muted-foreground">[Logo] </span></p>',
    },
  ] as const)('$behavior', ({ layout, html, rendered }) => {
    const body = parseRichText(html);
    if (!body) throw new Error('Expected visible rich text');
    const { container } = render(<RichText body={body} layout={layout} />);
    // Whitespace collapsed, as the browser displays it.
    expect(container.innerHTML.replace(/\s+/g, ' ').trim()).toBe(rendered);
  });

  it('treats markup without text or images as empty', () => {
    expect(parseRichText('<p>&nbsp;</p><p><br></p>')).toBeUndefined();
  });
});
