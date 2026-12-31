// The checker's summary: groups of findings that reconcile the file's line count with the items
// expected (lines − won't import − lines that aren't rows = items).
import { collectionItemLimit } from '../domain';
import {
  describeFileProblem,
  isDropped,
  issueKey,
  type ImportCheck,
  type ReasonGroup,
  type UncheckedCollection,
} from './analysis';
import type { FileProblem } from './csv';

export type FindingTone = 'rejected' | 'at-risk' | 'quiet';

/** One finding; its `lines` are the physical lines it concerns, or every line when absent. */
export interface Finding {
  readonly id: string;
  readonly label: string;
  readonly count?: number;
  /** Lines it also concerns that are counted under another finding. */
  readonly countedElsewhere?: number;
  readonly fix: string;
  readonly tone: FindingTone;
  readonly lines?: ReadonlySet<number>;
  /** The column a finding is about, as a header index. */
  readonly column?: number;
  /** The cells it concerns: those with an issue that has this `issueKey`. */
  readonly issueKey?: string;
}

export interface FindingGroup {
  readonly id: string;
  readonly title: string;
  /** What the group takes off the line count, e.g. 28 for "−28". */
  readonly deducted?: number;
  readonly findings: readonly Finding[];
}

const delimiterName = { ';': 'semicolons', '\t': 'tabs', '|': 'pipes' } as const;

function reasonFinding(reason: ReasonGroup, tone: FindingTone): Finding {
  // A reason that decides no row's outcome is listed apart, with every row it concerns.
  const count = reason.rows.length || reason.affected.length;
  const countedElsewhere = reason.affected.length - count;
  return {
    id: reason.key,
    label: reason.title,
    count,
    ...(countedElsewhere > 0 ? { countedElsewhere } : {}),
    fix: reason.fix,
    tone,
    lines: new Set(reason.affected.map((row) => row.record.line)),
    issueKey: reason.key,
  };
}

function delimiterFindings(check: ImportCheck): Finding[] {
  const delimiter = check.parsed.suspectedDelimiter;
  if (!delimiter) return [];
  return [
    {
      id: 'delimiter',
      label: `Columns are separated by ${delimiterName[delimiter]}`,
      fix: 'Zesty only splits on commas, so each line arrives as one column. Export the file again as “CSV (comma delimited)”.',
      tone: 'rejected',
    },
  ];
}

function uncheckedFinding({ label, target, because }: UncheckedCollection, index: number): Finding {
  const base = { id: `unchecked-${index}`, tone: 'at-risk' } as const;
  if (because === 'failed') {
    return { ...base, label: `${label} couldn’t be read`, fix: 'Its ZUIDs weren’t checked.' };
  }
  const limit = collectionItemLimit.toLocaleString('en-US');
  const effect = target ? 'a URL already in use can go unnoticed' : 'its ZUIDs weren’t checked';
  return {
    ...base,
    label: `${label} was read only in part`,
    fix: `Only ${limit} of its items can be read, so ${effect}.`,
  };
}

/** Whether the file and the collection share anything; a column for the URL alone says little. */
const fillsAnyField = (check: ImportCheck): boolean =>
  check.columns.some((column) => column.status === 'kept' && column.field !== undefined);

function fileFindings(check: ImportCheck): Finding[] {
  const findings = delimiterFindings(check);
  if (findings.length === 0 && check.parsed.header.length > 0 && !fillsAnyField(check)) {
    findings.push({
      id: 'no-field',
      label: 'No column fills a field of this collection',
      fix: 'Check that this is the right file and collection, or choose fields in the column headers.',
      tone: 'rejected',
    });
  }
  findings.push(...check.unchecked.map(uncheckedFinding));
  if (check.unreadableTextRows.length > 0) {
    findings.push({
      id: 'encoding',
      label: 'Text that isn’t UTF-8',
      count: check.unreadableTextRows.length,
      fix: 'Zesty reads the file as UTF-8, so characters such as umlauts arrive as “�”. Save the file as “CSV UTF-8” and check it again.',
      tone: 'at-risk',
      lines: new Set(check.unreadableTextRows.map((row) => row.record.line)),
    });
  }
  return findings;
}

// More lines of one kind than this are one finding.
const listedFileProblems = 5;

/** The kinds of file problems, likely causes before their effects. */
const fileProblemKinds: readonly {
  readonly kind: FileProblem['kind'];
  readonly title: string;
}[] = [
  { kind: 'unclosed-quote', title: 'Unclosed quotes' },
  { kind: 'stray-quote', title: 'Quotes in the wrong place' },
  { kind: 'column-count', title: 'Wrong number of columns' },
];

function fileProblemFindings(problems: ImportCheck['fileProblems']): Finding[] {
  return fileProblemKinds.flatMap(({ kind, title }): Finding[] => {
    const ofKind = problems.filter((problem) => problem.kind === kind);
    if (ofKind.length > listedFileProblems) {
      return [
        {
          id: `file-${kind}`,
          label: title,
          count: ofKind.length,
          fix: 'Fix these lines; Zesty imports nothing until every line can be read.',
          tone: 'rejected',
          lines: new Set(ofKind.map((problem) => problem.line)),
        },
      ];
    }
    return ofKind.map((problem) => ({
      id: `file-${kind}-${problem.line}`,
      label: describeFileProblem(problem),
      fix: 'Fix this line; Zesty imports nothing until every line can be read.',
      tone: 'rejected',
      lines: new Set([problem.line]),
    }));
  });
}

/** The columns whose cells a finding is about, as header indexes. */
export function findingColumns(
  check: ImportCheck,
  { column, issueKey: key }: Finding,
): ReadonlySet<number> {
  if (column !== undefined) return new Set([column]);
  const affected = check.reasons.find((reason) => reason.key === key)?.affected ?? [];
  const headers = new Set(
    affected
      .flatMap((row) => row.issues.filter((issue) => issueKey(issue) === key))
      .map((issue) => issue.column),
  );
  return new Set(
    check.columns
      .filter((candidate) => candidate.status === 'kept' && headers.has(candidate.header))
      .map(({ index }) => index),
  );
}

/**
 * What to look into besides rows: findings about the file, and columns whose values Zesty drops.
 */
export function findingsBesideRows(check: ImportCheck, groups: readonly FindingGroup[]): Finding[] {
  return groups
    .filter(({ id }) => id === 'file' || id === 'ignored')
    .flatMap(({ findings }) => findings)
    .filter(({ column }) => column === undefined || check.columns[column]?.filled !== 0);
}

function droppedValues(filled: number): string {
  if (filled === 0) return 'It has no values, so nothing is lost.';
  const values = filled === 1 ? 'value' : `${filled.toLocaleString('en-US')} values`;
  return `Zesty drops its ${values} without a warning.`;
}

export function summarize(check: ImportCheck): FindingGroup[] {
  if (check.fileRejected) {
    return [
      {
        id: 'file-rejected',
        title: 'Zesty will reject the whole file',
        // A wrong delimiter is usually why the lines don't line up, so it comes first.
        findings: [...delimiterFindings(check), ...fileProblemFindings(check.fileProblems)],
      },
    ];
  }
  const { funnel } = check;
  const deciding = check.reasons.filter((reason) => reason.rows.length > 0);
  const notEntries: Finding[] = [];
  if (funnel.skippedBlankLines > 0) {
    notEntries.push({
      id: 'blank',
      label: 'Blank lines',
      count: funnel.skippedBlankLines,
      fix: 'Zesty skips them without a message. Nothing to do.',
      tone: 'quiet',
      lines: new Set(check.parsed.skippedBlankLines),
    });
  }
  if (funnel.continuationLines > 0) {
    notEntries.push({
      id: 'multiline',
      label: 'Extra lines from line breaks in cells',
      count: funnel.continuationLines,
      fix: 'A line break inside a cell continues its row on the next line. Each row is still one item. Nothing to do.',
      tone: 'quiet',
      lines: new Set(check.multilineRows.map((row) => row.record.line)),
    });
  }
  const groups: FindingGroup[] = [
    { id: 'file', title: 'About the file', findings: fileFindings(check) },
    {
      id: 'rejected',
      title: 'Won’t import',
      deducted: funnel.rejected,
      findings: deciding
        .filter((reason) => reason.certainty === 'likely')
        .map((reason) => reasonFinding(reason, 'rejected')),
    },
    {
      id: 'not-entries',
      title: 'Lines that aren’t rows',
      deducted: funnel.skippedBlankLines + funnel.continuationLines,
      findings: notEntries,
    },
    {
      id: 'possible',
      title: 'May fail (counted as imported)',
      findings: deciding
        .filter((reason) => reason.certainty === 'possible')
        .map((reason) => reasonFinding(reason, 'at-risk')),
    },
    {
      id: 'additional',
      title: 'Additional problems (rows counted above)',
      findings: check.reasons
        .filter((reason) => reason.rows.length === 0)
        .map((reason) =>
          reasonFinding(reason, reason.certainty === 'likely' ? 'rejected' : 'at-risk'),
        ),
    },
    {
      id: 'ignored',
      title: 'Columns that aren’t imported',
      // With no field filled, the finding about the file already says why.
      findings: (fillsAnyField(check) ? check.columns.filter(isDropped) : []).map((column) => ({
        id: `column-${column.index}`,
        label: column.header,
        fix:
          column.status === 'shadowed'
            ? 'A later column has the same name, so Zesty drops this one.'
            : `No field is chosen for this column. ${droppedValues(column.filled)}`,
        tone: 'quiet',
        column: column.index,
      })),
    },
  ];
  return groups.filter((group) => group.findings.length > 0);
}
