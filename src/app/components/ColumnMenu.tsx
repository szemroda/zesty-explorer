import {
  ArrowDown,
  ArrowUp,
  Captions,
  Check,
  ChevronDown,
  EyeOff,
  FoldHorizontal,
  ListFilter,
  Pin,
  PinOff,
} from 'lucide-react';
import { useId, useRef, useState, type ReactNode } from 'react';
import { columnsMenuAttribute } from '../content-table-model';
import { cn } from '../lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';

/** A related collection that isn't in the view, whose items a relationship column points at. */
export interface NamesOffer {
  /** The collection's display name. */
  readonly collection: string;
  /** Adds it to the view, so the column shows its items' names. */
  readonly accept: () => void;
}

/** A column header as its menu sees it. */
export interface ColumnHeader {
  /** The column's label, e.g. `Workflow status`. */
  readonly label: ReactNode;
  /** Aligned right over its numbers, with the header's icons before the label. */
  readonly numeric: boolean;
  readonly canSort: boolean;
  readonly sorted: false | 'asc' | 'desc';
  readonly sort: (direction: 'asc' | 'desc') => void;
  /** The editor for a new filter on this column; undefined for a column no filter can test. */
  readonly filterEditor: ((onDone: () => void) => ReactNode) | undefined;
  /** Offers the names behind a relationship's ZUIDs; undefined once the view has them. */
  readonly namesOffer: NamesOffer | undefined;
  /** Makes the column as wide as its header and values need. */
  readonly fitToContent: (header: HTMLTableCellElement) => void;
  readonly hide: () => void;
  /** Pinned columns lead the table and, where there is room, stay in place as it scrolls sideways. */
  readonly pinned: boolean;
  /** Whether the table is wide enough for the column to stay in place, or to do so once pinned. */
  readonly hasRoomToStick: boolean;
  readonly setPinned: (pinned: boolean) => void;
}

/** The whole header is a button that opens the column menu: sort, filter, pin, and hide. */
export function ColumnMenuHeader({ header }: { readonly header: ColumnHeader }) {
  const [open, setOpen] = useState(false);
  // The filter editor takes the menu's place in the same popover.
  const [filtering, setFiltering] = useState(false);
  const headingId = useId();
  const trigger = useRef<HTMLButtonElement>(null);

  // Hiding removes this header, so focus moves to the next column's header, or the previous
  // one's, or, once no column is left, to the table's Columns button to bring one back.
  function hide() {
    const cell = trigger.current?.closest('th');
    const neighbor =
      [cell?.nextElementSibling, cell?.previousElementSibling]
        .map((sibling) => sibling?.querySelector('button'))
        .find((button) => button) ??
      cell?.closest('section')?.querySelector<HTMLButtonElement>(`[${columnsMenuAttribute}]`);
    setOpen(false);
    header.hide();
    requestAnimationFrame(() => neighbor?.focus());
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setFiltering(false);
        setOpen(next);
      }}
    >
      <PopoverTrigger
        ref={trigger}
        tabIndex={-1}
        className={cn(
          'group/menu relative -mx-3 -my-2 flex w-[calc(100%+1.5rem)] min-w-0 cursor-pointer items-center gap-1 px-3 py-2 text-left uppercase outline-none hover:text-content-hover focus-visible:ring-2 focus-visible:ring-ring/45 focus-visible:ring-inset',
          header.numeric && 'flex-row-reverse text-right',
        )}
      >
        <span className="truncate">{header.label}</span>
        {header.pinned ? (
          <Pin
            size={11}
            className={cn('shrink-0', header.hasRoomToStick ? 'opacity-60' : 'opacity-30')}
            aria-label={
              header.hasRoomToStick ? 'pinned' : 'pinned, scrolling until there is more room'
            }
          />
        ) : null}
        {header.sorted === 'asc' ? (
          <ArrowUp size={12} className="shrink-0" aria-label="sorted ascending" />
        ) : null}
        {header.sorted === 'desc' ? (
          <ArrowDown size={12} className="shrink-0" aria-label="sorted descending" />
        ) : null}
        <ChevronDown
          size={12}
          aria-hidden="true"
          className={cn(
            'shrink-0 opacity-0 transition-opacity group-hover/head:opacity-60 group-focus-visible/menu:opacity-60 group-data-popup-open/menu:opacity-100',
            header.numeric ? 'mr-auto' : 'ml-auto',
          )}
        />
      </PopoverTrigger>
      {filtering && header.filterEditor ? (
        <PopoverContent align="start" className="p-0">
          {header.filterEditor(() => setOpen(false))}
        </PopoverContent>
      ) : (
        <PopoverContent align="start" className="w-56 p-1" aria-labelledby={headingId}>
          <p
            id={headingId}
            className="m-0 truncate px-2 pt-1.5 pb-1 text-[10px] font-bold tracking-[0.06em] text-muted-foreground uppercase"
          >
            {header.label}
          </p>
          {header.canSort ? (
            <>
              <div role="group" aria-label="Sort">
                <MenuButton
                  icon={<ArrowUp size={14} />}
                  checked={header.sorted === 'asc'}
                  onClick={() => {
                    header.sort('asc');
                    setOpen(false);
                  }}
                >
                  Sort ascending
                </MenuButton>
                <MenuButton
                  icon={<ArrowDown size={14} />}
                  checked={header.sorted === 'desc'}
                  onClick={() => {
                    header.sort('desc');
                    setOpen(false);
                  }}
                >
                  Sort descending
                </MenuButton>
              </div>
              <MenuSeparator />
            </>
          ) : null}
          {header.filterEditor ? (
            <>
              <MenuButton icon={<ListFilter size={14} />} onClick={() => setFiltering(true)}>
                Filter by this column…
              </MenuButton>
              <MenuSeparator />
            </>
          ) : null}
          {header.namesOffer ? (
            <>
              <MenuButton
                icon={<Captions size={14} />}
                note={`Adds ${header.namesOffer.collection} to this view`}
                onClick={() => {
                  setOpen(false);
                  header.namesOffer?.accept();
                }}
              >
                Show names
              </MenuButton>
              <MenuSeparator />
            </>
          ) : null}
          <MenuButton
            icon={<FoldHorizontal size={14} />}
            onClick={() => {
              const cell = trigger.current?.closest('th');
              setOpen(false);
              if (cell) header.fitToContent(cell);
            }}
          >
            Fit to content
          </MenuButton>
          <MenuButton
            icon={header.pinned ? <PinOff size={14} /> : <Pin size={14} />}
            disabled={!header.pinned && !header.hasRoomToStick}
            note={
              header.hasRoomToStick
                ? undefined
                : header.pinned
                  ? 'Scrolls until there is more room'
                  : 'Not enough room'
            }
            onClick={() => {
              setOpen(false);
              header.setPinned(!header.pinned);
            }}
          >
            {header.pinned ? 'Unpin column' : 'Pin column'}
          </MenuButton>
          <MenuButton icon={<EyeOff size={14} />} onClick={hide}>
            Hide column
          </MenuButton>
        </PopoverContent>
      )}
    </Popover>
  );
}

function MenuSeparator() {
  return <div role="separator" className="-mx-1 my-1 h-px bg-border" />;
}

interface MenuButtonProps {
  readonly icon: ReactNode;
  /** Marks the current choice of a group, e.g. the current sort; omit for plain actions. */
  readonly checked?: boolean;
  readonly disabled?: boolean;
  /** A second line saying why the action is unavailable or has no effect yet. */
  readonly note?: string | undefined;
  readonly onClick: () => void;
  readonly children: ReactNode;
}

function MenuButton({ icon, checked, disabled, note, onClick, children }: MenuButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      disabled={disabled}
      className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 disabled:pointer-events-none text-left text-sm text-foreground outline-none hover:bg-surface-menu-hover focus-visible:bg-surface-menu-hover focus-visible:ring-2 focus-visible:ring-ring/45 [&_svg]:shrink-0 [&>svg:first-child]:text-muted-foreground"
      onClick={onClick}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate', disabled && 'opacity-50')}>{children}</span>
        {note ? <span className="block text-xs text-muted-foreground">{note}</span> : null}
      </span>
      {checked ? <Check size={14} className="text-primary" aria-hidden="true" /> : null}
    </button>
  );
}
