// The file as the checker shows it: one entry per record, blank line or unreadable line, and the
// searches that narrow it.
import { describeFileProblem, type ImportCheck, type RowCheck, type RowOutcome } from './analysis';
import type { FileProblem, ParsedCsv } from './csv';

/** One entry per physical line a record starts on, blank line, or line Zesty could not read. */
export type FileLine =
  | {
      readonly kind: 'record';
      readonly line: number;
      readonly row: RowCheck;
      readonly problem: FileProblem | undefined;
    }
  | { readonly kind: 'blank'; readonly line: number }
  | { readonly kind: 'unread'; readonly line: number; readonly problem: FileProblem | undefined };

/** Lays out every physical line but the header's. */
export function fileLines(check: ImportCheck): FileLine[] {
  const { parsed } = check;
  const covered = new Set<number>();
  const problemOn = new Map(check.fileProblems.map((problem) => [problem.line, problem]));
  const lines: FileLine[] = check.rows.map((row) => {
    const { line, lineSpan } = row.record;
    let problem: FileProblem | undefined;
    for (let offset = 0; offset < lineSpan; offset += 1) {
      covered.add(line + offset);
      problem ??= problemOn.get(line + offset);
    }
    return { kind: 'record', line, row, problem };
  });
  for (const line of parsed.skippedBlankLines) {
    covered.add(line);
    lines.push({ kind: 'blank', line });
  }
  for (let line = 1; line <= parsed.physicalLines; line += 1) {
    if (!covered.has(line) && !isHeaderLine(parsed, line))
      lines.push({ kind: 'unread', line, problem: problemOn.get(line) });
  }
  return lines.toSorted((a, b) => a.line - b.line);
}

const spanOf = (entry: FileLine) => (entry.kind === 'record' ? entry.row.record.lineSpan : 1);

/** Whether any physical line the entry takes, e.g. both lines of a two-line record, is in `lines`. */
export function takesAnyLine(entry: FileLine, lines: ReadonlySet<number>): boolean {
  for (let offset = 0; offset < spanOf(entry); offset += 1) {
    if (lines.has(entry.line + offset)) return true;
  }
  return false;
}

/** Whether there is something to fix on the line. In a rejected file, only lines at fault count. */
export function needsAttention(entry: FileLine, fileRejected: boolean): boolean {
  if (entry.kind !== 'record') return entry.kind === 'unread';
  return Boolean(entry.problem) || (!fileRejected && entry.row.outcome !== 'created');
}

/** Whether the physical line belongs to the header, which may span several. */
export function isHeaderLine({ headerLine, headerLineSpan }: ParsedCsv, line: number): boolean {
  return line >= headerLine && line < headerLine + headerLineSpan;
}

export function lineRange(row: RowCheck): string {
  const { line, lineSpan } = row.record;
  return lineSpan > 1 ? `Lines ${line}–${line + lineSpan - 1}` : `Line ${line}`;
}

export const blankLineText = 'Blank line · skipped by Zesty without a message';

export const unreadLineText = (problem: FileProblem | undefined): string =>
  problem ? describeFileProblem(problem) : 'Not read as a record.';

const outcomeWord: Readonly<Record<RowOutcome, string>> = {
  created: 'will be created',
  'at-risk': 'may fail',
  rejected: 'won’t import',
};

/** The line, what happens to it, and why, as one text for screen readers. */
export function describeLine(entry: FileLine): string {
  if (entry.kind === 'blank') return `Line ${entry.line}: ${blankLineText}`;
  if (entry.kind === 'unread') return `Line ${entry.line}: ${unreadLineText(entry.problem)}`;
  const { row } = entry;
  const why = row.primary ? `. ${row.primary.message}` : '';
  return `${lineRange(row)}, row ${row.row}: ${outcomeWord[row.outcome]}${why}`;
}

export type LineQuery =
  | { readonly kind: 'none' }
  | { readonly kind: 'line'; readonly line: number }
  | { readonly kind: 'row'; readonly row: number }
  | { readonly kind: 'text'; readonly text: string };

/** Reads `line 12` and `row 12` as positions; anything else searches cell text. */
export function parseLineQuery(input: string): LineQuery {
  const trimmed = input.trim();
  if (!trimmed) return { kind: 'none' };
  const line = /^line\s*(\d+)$/i.exec(trimmed)?.[1];
  if (line) return { kind: 'line', line: Number(line) };
  const row = /^(?:row|#)\s*(\d+)$/i.exec(trimmed)?.[1];
  if (row) return { kind: 'row', row: Number(row) };
  return { kind: 'text', text: trimmed.toLowerCase() };
}

const searchTexts = new WeakMap<RowCheck, string>();
/** A row's cells in lower case, kept so that each letter typed into a search is quick. */
function searchText(row: RowCheck): string {
  const cached = searchTexts.get(row);
  if (cached !== undefined) return cached;
  const text = row.record.cells.join('\0').toLowerCase();
  searchTexts.set(row, text);
  return text;
}

export function matchesLineQuery(entry: FileLine, query: LineQuery): boolean {
  if (query.kind === 'none') return true;
  if (query.kind === 'line') {
    return query.line >= entry.line && query.line < entry.line + spanOf(entry);
  }
  if (entry.kind !== 'record') return false;
  if (query.kind === 'row') return entry.row.row === query.row;
  return searchText(entry.row).includes(query.text);
}
