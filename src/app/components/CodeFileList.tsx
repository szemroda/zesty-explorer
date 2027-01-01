import { memo, useCallback, useEffect, useId, useState, type RefObject } from 'react';
import type { CodeFile, CodeFileZuid } from '../../domain';
import { fileTypeLabel } from '../code-presentation';
import { useCutFileName } from '../hooks/useCutFileName';
import { listKeys } from '../lib/list-keys';
import { cn } from '../lib/utils';
import { FileName } from './FileName';
import { TooltipTrigger } from './ui/tooltip';

type ListedFile = Pick<CodeFile, 'id' | 'type' | 'fileName'>;

/** Selects the files to move between, not those the filter leaves out. */
export const listedFileButton = 'li:not([hidden]) button';

/**
 * The listed files as one Tab stop: the last focused file, else the open one, else the first. Arrow
 * keys, Home and End move between files; a real instance lists hundreds.
 */
export function CodeFileList({
  ref,
  files,
  listedFiles,
  openId,
  onOpen,
  onLeaveTop,
}: {
  readonly ref: RefObject<HTMLDivElement | null>;
  /** ArrowUp on the first file, e.g. back to the filter above. */
  readonly onLeaveTop: () => void;
  readonly files: readonly ListedFile[];
  /** Those of `files` that the filter leaves, all of them without one. */
  readonly listedFiles: readonly ListedFile[];
  readonly openId: CodeFileZuid | undefined;
  readonly onOpen: (id: CodeFileZuid) => void;
}) {
  // A focused file is the Tab stop only until another file opens; then the open one is.
  const [focus, setFocus] = useState<{
    readonly id: CodeFileZuid;
    readonly openId: CodeFileZuid | undefined;
  }>();
  const focusedId = focus && focus.openId === openId ? focus.id : undefined;
  const focusFile = useCallback((id: CodeFileZuid) => setFocus({ id, openId }), [openId]);
  const keysHint = useId();
  const filtered = listedFiles.length < files.length;
  const showsFiles = listedFiles.length > 0;
  // A file opened from a snippet or a link, or listed again after a filter, may be far down.
  useEffect(() => {
    if (filtered || !showsFiles) return;
    ref.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [ref, openId, filtered, showsFiles]);
  const listedIds = new Set(listedFiles.map((file) => file.id));
  const tabStop = [focusedId, openId].find((id) => id && listedIds.has(id)) ?? listedFiles[0]?.id;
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
          const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>(listedFileButton)];
          const index = buttons.indexOf(event.target as HTMLElement);
          if (index < 0) return;
          event.preventDefault();
          if (index === 0 && event.key === 'ArrowUp') onLeaveTop();
          else buttons[move(index, buttons.length)]?.focus();
        }}
      >
        <ul className="grid grid-cols-1 gap-0.5">
          {files.map((file) => (
            // The browser lays out only the files in view. Those the filter leaves out stay, since
            // making hundreds again for a shorter filter would hold up typing.
            <li
              key={file.id}
              hidden={!listedIds.has(file.id)}
              className="[contain-intrinsic-block-size:auto_2.75rem] [content-visibility:auto]"
            >
              <FileButton
                file={file}
                open={file.id === openId}
                tabStop={file.id === tabStop}
                keysHint={keysHint}
                onFocus={focusFile}
                onOpen={onOpen}
              />
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

// Memoized, so typing in the filter doesn't render hundreds.
const FileButton = memo(function FileButton({
  file,
  open,
  tabStop,
  keysHint,
  onFocus,
  onOpen,
}: {
  readonly file: ListedFile;
  readonly open: boolean;
  readonly tabStop: boolean;
  /** The id of the text that says which keys move between files. */
  readonly keysHint: string;
  readonly onFocus: (id: CodeFileZuid) => void;
  readonly onOpen: (id: CodeFileZuid) => void;
}) {
  const { cut, measure } = useCutFileName();
  return (
    <TooltipTrigger
      text={cut ? file.fileName : undefined}
      render={<button type="button" />}
      tabIndex={tabStop ? 0 : -1}
      aria-describedby={keysHint}
      onPointerEnter={measure}
      onFocus={(event) => {
        measure(event);
        onFocus(file.id);
      }}
      onClick={() => onOpen(file.id)}
      aria-current={open ? 'true' : undefined}
      className={cn(
        'hover:bg-surface-menu-hover focus-visible:ring-ring/45 @container grid w-full grid-cols-1 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset',
        open && 'bg-surface-menu-hover ring-primary/40 ring-1 ring-inset',
      )}
    >
      <span className="font-mono text-xs">
        <FileName name={file.fileName} />
      </span>
      <span className="text-muted-foreground text-[11px]">{fileTypeLabel(file)}</span>
    </TooltipTrigger>
  );
});
