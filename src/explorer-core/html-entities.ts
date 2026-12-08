// HTML 4 names for U+00A0 to U+00FF, in code point order.
const latin1Names =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn ' +
  'sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave ' +
  'Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ' +
  'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN ' +
  'szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave ' +
  'iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ' +
  'ucirc uuml yacute thorn yuml';

const otherCodePoints: Readonly<Record<string, number>> = {
  quot: 34,
  amp: 38,
  apos: 39,
  lt: 60,
  gt: 62,
  OElig: 338,
  oelig: 339,
  Scaron: 352,
  scaron: 353,
  Yuml: 376,
  ensp: 8194,
  emsp: 8195,
  thinsp: 8201,
  ndash: 8211,
  mdash: 8212,
  lsquo: 8216,
  rsquo: 8217,
  sbquo: 8218,
  ldquo: 8220,
  rdquo: 8221,
  bdquo: 8222,
  bull: 8226,
  hellip: 8230,
  lsaquo: 8249,
  rsaquo: 8250,
  euro: 8364,
  trade: 8482,
};

// The names WYSIWYG editors write by default. Explorer core runs without a DOM to decode the rest.
const namedEntities: ReadonlyMap<string, string> = new Map([
  ...latin1Names
    .split(' ')
    .map((name, index) => [name, String.fromCodePoint(160 + index)] as const),
  ...Object.entries(otherCodePoints).map(
    ([name, code]) => [name, String.fromCodePoint(code)] as const,
  ),
]);

// Like browsers, numeric references from 128 to 159 read as the Windows-1252 characters meant.
const windows1252 = new TextDecoder('windows-1252');

/** Decodes character references such as `&amp;`, `&eacute;` and `&#8217;`; unknown ones stay. */
export function decodeHtmlEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(
    /&(?:#(\d+)|#x([\da-f]+)|([a-z][a-z\d]*));/gi,
    (reference, decimal?: string, hex?: string, name?: string) => {
      if (name) return namedEntities.get(name) ?? reference;
      const code = decimal ? Number(decimal) : Number.parseInt(hex ?? '', 16);
      if (code >= 0x80 && code <= 0x9f) return windows1252.decode(Uint8Array.of(code));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : reference;
    },
  );
}
