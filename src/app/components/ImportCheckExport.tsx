import { MoreHorizontal } from 'lucide-react';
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
    description: file.rows === 1 ? '1 row' : `${file.rows} rows`,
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
  const { funnel } = check;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label="More actions" />}
      >
        <MoreHorizontal size={17} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          disabled={check.fileRejected || funnel.rejected + funnel.atRisk === 0}
          onClick={() => download(problemRowsCsv(check))}
        >
          Download rows with problems
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={check.fileRejected}
          onClick={() => download(importableRowsCsv(check))}
        >
          Download importable rows
        </DropdownMenuItem>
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
