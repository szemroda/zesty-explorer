import { ArrowLeft, ArrowUpRight, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import {
  describeFileProblem,
  isDropped,
  issueCopy,
  lineRange,
  type FileLine,
  type ImportCheck as Check,
} from '../../import-check';
import { cn } from '../lib/utils';
import { toneDot } from '../import-check-tones';
import { Button } from './ui/button';

/** Explains one line of the file: its problems, what to do about them, and its whole cells. */
export function ImportCheckDetails({
  entry,
  check,
  onClose,
  onJump,
  back,
}: {
  readonly entry: FileLine;
  readonly check: Check;
  readonly onClose: () => void;
  readonly onJump: (row: number) => void;
  /** Set after Go to row, to return to the line it was followed from. */
  readonly back?: { readonly line: number; readonly onBack: () => void };
}) {
  // Lines lead, as in the table's gutter and the user's editor; Zesty's messages count rows.
  const heading =
    entry.kind === 'record'
      ? `${lineRange(entry.row)} · row ${entry.row.row}`
      : `Line ${entry.line}`;
  // Opened from a row's button, focus follows into the panel; a click on the row leaves it.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (document.activeElement?.closest('tr[data-line]')) headingRef.current?.focus();
  }, [entry]);
  // Below `xl` the panel slides over the bottom of the page instead of taking a column.
  return (
    <aside
      className="border-border bg-card max-xl:shadow-panel min-h-0 overflow-y-auto border-t p-4 max-xl:fixed max-xl:inset-x-0 max-xl:bottom-0 max-xl:z-40 max-xl:max-h-[50vh] xl:border-t-0 xl:border-l"
      aria-label="Line details"
    >
      <div className="flex items-center gap-2">
        <h3 ref={headingRef} tabIndex={-1} className="font-semibold outline-none">
          {heading}
        </h3>
        <Button
          variant="ghost"
          size="icon-xs"
          className="ml-auto"
          aria-label="Close line details"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      {back ? (
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground -ml-2 h-7"
          onClick={back.onBack}
        >
          <ArrowLeft size={13} /> Back to line {back.line}
        </Button>
      ) : null}
      {/* Long values break anywhere, so a URL cannot widen the panel. */}
      <div className="mt-3 grid gap-4 text-sm [overflow-wrap:anywhere] [&>*]:min-w-0">
        <DetailsBody entry={entry} check={check} onJump={onJump} />
      </div>
    </aside>
  );
}

function DetailsBody({
  entry,
  check,
  onJump,
}: {
  readonly entry: FileLine;
  readonly check: Check;
  readonly onJump: (row: number) => void;
}) {
  if (entry.kind === 'blank') {
    return <p className="text-muted-foreground">A blank line. Zesty skips it without a message.</p>;
  }
  if (entry.kind === 'unread') {
    return (
      <p className="text-destructive">
        {entry.problem ? describeFileProblem(entry.problem) : 'This line could not be read.'}
      </p>
    );
  }
  const { row } = entry;
  const notes: string[] = [];
  if (row.record.lineSpan > 1) {
    notes.push(`Spans ${row.record.lineSpan} lines because a cell contains a line break.`);
  }
  if (row.pathPart !== undefined) notes.push(`Becomes the URL /${row.pathPart}.`);
  return (
    <>
      {entry.problem ? (
        <p className="text-destructive">{describeFileProblem(entry.problem)}</p>
      ) : null}
      {check.fileRejected && !entry.problem ? (
        <p className="text-muted-foreground">
          Zesty rejects the whole file, so this row isn’t imported either.
        </p>
      ) : null}
      {row.issues.length === 0 && !check.fileRejected ? (
        <p className="text-emerald-400">Zesty should import this row.</p>
      ) : (
        row.issues.map((issue, index) => {
          const related =
            issue.relatedRow === undefined ? undefined : check.rows[issue.relatedRow - 1];
          const possible = issue.certainty === 'possible';
          return (
            <div key={index} className="grid gap-1.5">
              <p className="flex items-center gap-2 font-medium">
                <span
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    possible ? toneDot['at-risk'] : toneDot.rejected,
                  )}
                  aria-hidden="true"
                />
                {possible ? 'May fail' : 'Won’t import'}
              </p>
              <p>{issue.message}</p>
              <p className="text-muted-foreground">{issueCopy[issue.code].fix}</p>
              {related ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="justify-start"
                  onClick={() => onJump(related.row)}
                >
                  <ArrowUpRight size={13} /> Go to {lineRange(related).toLowerCase()} · row{' '}
                  {related.row}
                </Button>
              ) : null}
            </div>
          );
        })
      )}
      {notes.map((note) => (
        <p key={note} className="text-muted-foreground text-xs">
          {note}
        </p>
      ))}
      {/* Cells are cut off in the table; here every value reads in full. */}
      <section className="border-border grid gap-2 border-t pt-3" aria-labelledby="line-cells">
        <h4 id="line-cells" className="text-muted-foreground text-xs font-medium">
          Cells
        </h4>
        <dl className="grid gap-2 text-xs">
          {check.columns.map((column) => {
            const value = row.record.cells[column.index] ?? '';
            const kept = column.status === 'kept' ? column : undefined;
            const issue = kept && row.issues.find((item) => item.column === column.header);
            const tone = issue
              ? issue.certainty === 'possible'
                ? 'at-risk'
                : 'rejected'
              : undefined;
            // Where the cell goes: a field, the URL, or nowhere.
            const target = kept?.field?.label ?? (kept?.pathPart ? 'URL' : 'not imported');
            return (
              <div
                key={column.index}
                className={cn('grid gap-0.5', isDropped(column) && 'opacity-60')}
              >
                <dt className="text-muted-foreground flex items-center gap-1.5">
                  {tone ? (
                    <span
                      className={cn('size-2 shrink-0 rounded-full', toneDot[tone])}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="font-mono">{column.header}</span>
                  <span aria-hidden="true">→</span>
                  <span className="sr-only">goes to</span>
                  <span>{target}</span>
                </dt>
                <dd
                  className={cn(
                    'whitespace-pre-wrap',
                    tone === 'rejected' && 'text-rose-200',
                    tone === 'at-risk' && 'text-amber-200',
                  )}
                >
                  {value.trim() === '' ? (
                    <span className="text-muted-foreground italic">empty</span>
                  ) : (
                    value
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>
    </>
  );
}
