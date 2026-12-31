// What a user can take away from a check: CSV files split by outcome and a Markdown report.
import { issueWithAdvice, type ImportCheck, type RowCheck } from './analysis';
import type { FindingGroup } from './summary';

const csvCell = (value: string) =>
  /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

const csvText = (lines: readonly (readonly string[])[]) =>
  `${lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n')}\r\n`;

const baseName = (fileName: string) => fileName.replace(/\.csv$/i, '');

export interface CsvExport {
  readonly fileName: string;
  readonly text: string;
  readonly rows: number;
}

/** Rows that won't import or may fail, with a `problem` column that says why. */
export function problemRowsCsv(check: ImportCheck): CsvExport {
  const rows = check.rows.filter((row) => row.outcome !== 'created');
  return {
    fileName: `${baseName(check.fileName)}.problems.csv`,
    rows: rows.length,
    text: csvText([
      [...check.parsed.header, 'problem'],
      ...rows.map((row) => [...row.record.cells, problemText(row)]),
    ]),
  };
}

function problemText(row: RowCheck): string {
  const prefix = row.outcome === 'rejected' ? 'Won’t import' : 'May fail';
  return `${prefix}: ${row.issues.map(issueWithAdvice).join(' ')}`;
}

/** Rows expected to import, including those that may fail, ready for Zesty's Import CSV. */
export function importableRowsCsv(check: ImportCheck): CsvExport {
  const rows = check.rows.filter((row) => row.outcome !== 'rejected');
  return {
    fileName: `${baseName(check.fileName)}.importable.csv`,
    rows: rows.length,
    text: csvText([check.parsed.header, ...rows.map((row) => row.record.cells)]),
  };
}

const listedLines = 20;

export function markdownReport(
  check: ImportCheck,
  groups: readonly FindingGroup[],
  collectionLabel: string,
): string {
  const { funnel } = check;
  const lines = [`# Import check: ${check.fileName} → ${collectionLabel}`, ''];
  if (check.fileRejected) {
    lines.push('**Zesty will reject the whole file: no items will be created.**');
  } else {
    const notEntries = funnel.skippedBlankLines + funnel.continuationLines;
    lines.push(
      `**${funnel.created} items expected** from ${funnel.dataLines} lines.`,
      '',
      `${funnel.dataLines} lines − ${funnel.rejected} won’t import − ${notEntries} lines that aren’t rows = ${funnel.created} items`,
    );
  }
  const mapped = check.columns.flatMap((column) =>
    column.status === 'kept' && column.field ? [`${column.header} → ${column.field.label}`] : [],
  );
  const pathPart =
    check.mapping.pathPart === undefined ? '' : ` Path part from ${check.mapping.pathPart}.`;
  lines.push('', `Columns: ${mapped.join(', ') || 'none mapped'}.${pathPart}`);
  for (const group of groups) {
    const deducted = group.deducted === undefined ? '' : ` (−${group.deducted})`;
    lines.push('', `## ${group.title}${deducted}`);
    for (const finding of group.findings) {
      const elsewhere = finding.countedElsewhere
        ? ` (and ${finding.countedElsewhere} counted under another finding)`
        : '';
      const count = finding.count === undefined ? '' : `: ${finding.count}${elsewhere}`;
      const numbers = [...(finding.lines ?? [])];
      const where =
        numbers.length === 0
          ? ''
          : ` — ${numbers.length === 1 ? 'line' : 'lines'} ${numbers.slice(0, listedLines).join(', ')}${numbers.length > listedLines ? ', …' : ''}`;
      lines.push(`- ${finding.label}${count}${where}. ${finding.fix}`);
    }
  }
  lines.push(
    '',
    '_Predicted by Zesty Explorer, not guaranteed: Zesty may apply rules this check doesn’t know. Nothing was written to Zesty._',
  );
  return lines.join('\n');
}
