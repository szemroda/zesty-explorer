import { Download } from 'lucide-react';
import { useId } from 'react';
import { toast } from 'sonner';
import {
  importableRowsCsv,
  markdownReport,
  problemRowsCsv,
  type CsvExport,
  type FindingGroup,
  type ImportCheck as Check,
} from '../../import-check';
import { copyText } from '../copy-text';
import { formatCount, plural } from '../lib/utils';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';

function download(file: CsvExport) {
  const url = URL.createObjectURL(new Blob([file.text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.fileName;
  link.click();
  URL.revokeObjectURL(url);
  toast.success(`Downloaded ${file.fileName}`, {
    description: plural(file.rows, 'row', 'rows'),
  });
}

/** What to take away from the check: the rows by outcome, and a report. */
export function ImportCheckExport({
  check,
  groups,
  collectionLabel,
}: {
  readonly check: Check;
  readonly groups: readonly FindingGroup[];
  readonly collectionLabel: string;
}) {
  const note = useId();
  const { rejected, atRisk, created } = check.funnel;
  const files = [
    { label: 'Rows with problems', rows: rejected + atRisk, csv: problemRowsCsv },
    { label: 'Importable rows', rows: created, csv: importableRowsCsv },
  ];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" />}>
        <Download size={15} /> Export
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {/* Whatever the table shows now. */}
        <p className="text-muted-foreground px-2 py-1.5 text-xs">From the entire file, as CSV</p>
        {files.map(({ label, rows, csv }) => (
          <DropdownMenuItem
            key={label}
            disabled={rows === 0}
            aria-describedby={atRisk > 0 ? note : undefined}
            onClick={() => download(csv(check))}
          >
            {label}{' '}
            <span className="text-muted-foreground ml-auto tabular-nums">
              {check.fileRejected ? 'Fix the file first' : rows === 0 ? 'None' : formatCount(rows)}
            </span>
          </DropdownMenuItem>
        ))}
        {atRisk > 0 ? (
          <p id={note} className="text-muted-foreground px-2 pt-1 pb-1.5 text-xs">
            {atRisk === 1
              ? 'Both include 1 row that may fail.'
              : `Both include ${formatCount(atRisk)} rows that may fail.`}
          </p>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() =>
            void copyText(markdownReport(check, groups, collectionLabel), 'Report copied')
          }
        >
          Copy report
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
