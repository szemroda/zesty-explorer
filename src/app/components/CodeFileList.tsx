import { useEffect, useId, useState, type ComponentProps, type RefObject } from 'react';
import type { CodeFile, CodeFileZuid } from '../../domain';
import { fileTypeLabel, type CodeHit } from '../code-presentation';
import { useCutFileName } from '../hooks/useCutFileName';
import { listKeys } from '../lib/list-keys';
import { cn, plural } from '../lib/utils';
import { FileName } from './FileName';
import { TooltipTrigger } from './ui/tooltip';

/**
 * The listed files, then the ones whose code matches, as one Tab stop: the last focused file, else
 * the open one, else the first. Arrow keys, Home and End move between files; a real instance lists
 * hundreds.
 */
export function CodeFileList({
  ref,
  files,
  openId,
  filtered,
  codeHits,
  hitCounts,
  codeHitsLabel,
  onOpen,
  onLeaveTop,
}: {
  readonly ref: RefObject<HTMLDivElement | null>;
  /** Whether a filter leaves out files, which keeps the list at its first matches. */
  readonly filtered: boolean;
  /** ArrowUp on the first file, e.g. back to the filter above. */
  readonly onLeaveTop: () => void;
  readonly files: readonly Pick<CodeFile, 'id' | 'type' | 'fileName'>[];
  readonly openId: CodeFileZuid | undefined;
  /** The other files whose code matches the filter. */
  readonly codeHits: readonly CodeHit[];
  /** How often the code of any file matches the filter. */
  readonly hitCounts: ReadonlyMap<CodeFileZuid, number>;
  readonly codeHitsLabel: string;
  readonly onOpen: (id: CodeFileZuid) => void;
}) {
  // A focused file is the Tab stop only until another file opens; then the open one is.
  const [focus, setFocus] = useState<{
    readonly id: CodeFileZuid;
    readonly openId: CodeFileZuid | undefined;
  }>();
  const focusedId = focus && focus.openId === openId ? focus.id : undefined;
  const keysHint = useId();
  // A file opened from a snippet or a link, or listed again after a filter, may be far down.
  const showsFiles = files.length > 0;
  useEffect(() => {
    if (filtered || !showsFiles) return;
    ref.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [ref, openId, filtered, showsFiles]);
  const ids = [...files.map((file) => file.id), ...codeHits.map(({ file }) => file.id)];
  const tabStop = [focusedId, openId].find((id) => id && ids.includes(id)) ?? ids[0];
  const buttonProps = (file: Pick<CodeFile, 'id' | 'type' | 'fileName'>) => ({
    file,
    open: file.id === openId,
    tabIndex: file.id === tabStop ? 0 : -1,
    onFocus: () => setFocus({ id: file.id, openId }),
    onClick: () => onOpen(file.id),
    'aria-describedby': keysHint,
  });
  return (
    <>
      <span id={keysHint} hidden>
        Arrow keys move between files.
      </span>
      <div
        ref={ref}
        onKeyDown={(event) => {
          const move = listKeys[event.key];
          if (!move) return;
          const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('button')];
          const index = buttons.indexOf(event.target as HTMLElement);
          if (index < 0) return;
          event.preventDefault();
          if (index === 0 && event.key === 'ArrowUp') onLeaveTop();
          else buttons[move(index, buttons.length)]?.focus();
        }}
      >
        <ul className="grid grid-cols-1 gap-0.5">
          {files.map((file) => {
            const count = hitCounts.get(file.id);
            return (
              <li key={file.id}>
                <FileButton
                  {...buttonProps(file)}
                  note={
                    count
                      ? `${fileTypeLabel(file)} · ${plural(count, 'match', 'matches')} in code`
                      : fileTypeLabel(file)
                  }
                />
              </li>
            );
          })}
        </ul>
        {codeHits.length ? (
          <section aria-label={codeHitsLabel}>
            <h3 className="text-muted-foreground px-2 pt-3 pb-1 text-[11px] font-semibold">
              {codeHitsLabel} · {codeHits.length}
            </h3>
            <ul className="grid grid-cols-1 gap-0.5">
              {codeHits.map(({ file, count }) => (
                <li key={file.id}>
                  <FileButton {...buttonProps(file)} note={plural(count, 'match', 'matches')} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}

function FileButton({
  file,
  open,
  note,
  onFocus,
  ...props
}: Omit<ComponentProps<'button'>, 'ref'> & {
  readonly file: Pick<CodeFile, 'type' | 'fileName'>;
  readonly open: boolean;
  /** The second line, e.g. the file's type. */
  readonly note: string;
}) {
  const { cut, measure } = useCutFileName();
  return (
    <TooltipTrigger
      text={cut ? file.fileName : undefined}
      render={<button type="button" {...props} />}
      onPointerEnter={measure}
      onFocus={(event) => {
        measure(event);
        onFocus?.(event);
      }}
      aria-current={open ? 'true' : undefined}
      className={cn(
        'hover:bg-surface-menu-hover focus-visible:ring-ring/45 @container grid w-full grid-cols-1 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2',
        open && 'bg-surface-menu-hover ring-primary/40 ring-1 ring-inset',
      )}
    >
      <span className="font-mono text-xs">
        <FileName name={file.fileName} />
      </span>
      <span className="text-muted-foreground text-[11px]">{note}</span>
    </TooltipTrigger>
  );
}
