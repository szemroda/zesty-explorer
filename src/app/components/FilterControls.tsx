import { ListFilter, LoaderCircle, Search, X } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { ViewFilter } from '../../domain';
import {
  describeFilter,
  isSearchFilter,
  type FilterField,
  type FilterState,
} from '../filter-fields';
import { useSlashKey } from '../hooks/useSlashKey';
import { cn, listText } from '../lib/utils';
import { Button } from './ui/button';
import { Kbd } from './ui/kbd';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { FilterListEditor, type FilterListContext } from './FilterEditor';

type FilterButtonRef = RefObject<HTMLButtonElement | null>;

interface FilterPopoverProps extends FilterListContext {
  /** The `PopoverTrigger` that opens the editor. */
  readonly trigger: ReactNode;
  /** Opens and closes the editor from outside; omit to let the trigger do it alone. */
  readonly control?: readonly [open: boolean, setOpen: (open: boolean) => void];
  readonly align: 'start' | 'end';
  /** The filter to edit; omit to add one. */
  readonly filter?: ViewFilter | undefined;
  /** The field the editor is fixed on; omit to let the user pick one. */
  readonly field?: FilterField | undefined;
  /** Takes focus when the editor closes, if set by then; otherwise the trigger does. */
  readonly returnFocus?: RefObject<HTMLElement | null>;
}

// Opens the filter editor from `trigger` and writes the submitted filter into `filters`.
function FilterPopover({ trigger, control, align, returnFocus, ...editor }: FilterPopoverProps) {
  const own = useState(false);
  const [open, setOpen] = control ?? own;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {trigger}
      <PopoverContent align={align} className="p-0" finalFocus={() => returnFocus?.current ?? true}>
        <FilterListEditor {...editor} onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** Toolbar button that opens an empty filter editor. */
export function AddFilterButton({
  addLabel,
  buttonRef,
  ...context
}: FilterListContext & { addLabel: string; buttonRef: FilterButtonRef }) {
  return (
    <FilterPopover
      {...context}
      align="end"
      trigger={
        <PopoverTrigger
          render={
            <Button ref={buttonRef} variant="outline" size="sm" aria-label={addLabel}>
              <ListFilter size={14} /> Filter
            </Button>
          }
        />
      }
    />
  );
}

/**
 * Toolbar button that searches the whole table, on the field "Any field". With `shortcut`, "/"
 * opens it from anywhere on the page but a text field or an open panel, scrolling back to it. Escape
 * then returns to where "/" was pressed.
 */
export function SearchButton({
  shortcut = false,
  searchLabel,
  ...context
}: FilterListContext & { searchLabel: string; shortcut?: boolean }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pressedFrom = useRef<HTMLElement>(null);
  const field = context.fields.search;

  useSlashKey(button, shortcut, () => {
    const { activeElement } = document;
    pressedFrom.current =
      activeElement instanceof HTMLElement && activeElement !== document.body
        ? activeElement
        : null;
    button.current?.scrollIntoView({ block: 'nearest' });
    setOpen(true);
  });

  if (!field) return null;
  return (
    <FilterPopover
      {...context}
      control={[
        open,
        (next) => {
          if (next) pressedFrom.current = null;
          setOpen(next);
        },
      ]}
      returnFocus={pressedFrom}
      onChange={(filters) => {
        pressedFrom.current = null;
        context.onChange(filters);
      }}
      align="end"
      field={field}
      filter={context.filters.find(isSearchFilter)}
      trigger={
        <PopoverTrigger
          render={
            <Button
              ref={button}
              variant="outline"
              size="sm"
              className="scroll-mt-24"
              aria-label={searchLabel}
              aria-keyshortcuts={shortcut ? '/' : undefined}
            >
              <Search size={14} aria-hidden="true" /> Search
              {shortcut ? <Kbd className="-mr-0.5">/</Kbd> : null}
            </Button>
          }
        />
      }
    />
  );
}

const chipClassNames: Readonly<Record<FilterState, string>> = {
  editable:
    'border-primary/25 bg-primary/8 text-foreground hover:border-primary/45 hover:bg-primary/12',
  loading: 'border-border bg-surface-control text-muted-foreground',
  failed: 'border-warning-border bg-warning text-warning-foreground',
  stale: 'border-destructive/30 bg-destructive/10 text-destructive',
};

const chipNotes: Readonly<Record<Exclude<FilterState, 'editable'>, string>> = {
  loading: 'its collection is loading',
  failed: 'its collection couldn’t load',
  stale: 'cannot be edited here',
};

/** Marks the remove button of a chip, so focus can move on to the one beside it. */
const removeButton = '[data-remove-filter]';

/**
 * An active filter as a readable pill: the text edits the filter, and ×, Delete, or Backspace
 * removes it. Focus moves to the next chip, then the previous one, then the Filter button.
 */
function FilterChip({
  filter,
  filterButton,
  ...context
}: FilterListContext & { filter: ViewFilter; filterButton: FilterButtonRef }) {
  const chip = useRef<HTMLSpanElement>(null);
  const description = describeFilter(filter, context.fields);
  const problems = [
    ...context.failedFor(filter).map(({ name }) => name),
    ...context.withoutPublications(filter).map(({ name }) => `${name} publication status`),
  ];
  const { state } = description;

  function remove() {
    const neighbour =
      chip.current?.nextElementSibling?.querySelector<HTMLElement>(removeButton) ??
      chip.current?.previousElementSibling?.querySelector<HTMLElement>(removeButton);
    (neighbour ?? filterButton.current)?.focus();
    context.onChange(context.filters.filter(({ id }) => id !== filter.id));
  }

  function removeOnKey(event: KeyboardEvent) {
    if ((event.key !== 'Delete' && event.key !== 'Backspace') || event.repeat) return;
    event.preventDefault();
    remove();
  }

  const summary = description.scope
    ? `${description.scope}: ${description.text}`
    : description.text;
  return (
    <span
      ref={chip}
      className={cn(
        'inline-flex h-7 max-w-full items-center rounded-full border text-xs font-medium transition-colors',
        chipClassNames[problems.length > 0 ? 'failed' : state],
      )}
    >
      <FilterPopover
        {...context}
        onChange={(filters) => {
          // Emptying the search removes its chip.
          if (!filters.some(({ id }) => id === filter.id)) filterButton.current?.focus();
          context.onChange(filters);
        }}
        align="start"
        filter={filter}
        field={description.field}
        trigger={
          <PopoverTrigger
            disabled={state !== 'editable'}
            onKeyDown={removeOnKey}
            className="flex min-w-0 cursor-pointer items-center gap-1 rounded-l-full py-1 pr-1 pl-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/45 disabled:cursor-default"
            aria-label={
              state !== 'editable'
                ? `${summary} (${chipNotes[state]})`
                : problems.length > 0
                  ? `Edit filter ${summary} (${listText(problems)} couldn’t load)`
                  : `Edit filter ${summary}`
            }
          >
            {state === 'loading' ? (
              <LoaderCircle
                size={12}
                className="shrink-0 motion-safe:animate-spin"
                aria-hidden="true"
              />
            ) : null}
            {description.scope ? (
              <span className={state === 'editable' ? 'text-muted-foreground' : undefined}>
                {description.scope}:
              </span>
            ) : null}
            <span className="truncate">{description.text}</span>
          </PopoverTrigger>
        }
      />
      <button
        type="button"
        data-remove-filter
        className="mr-0.5 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-surface-menu-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/45"
        aria-label={`Remove filter ${summary}`}
        onClick={remove}
        onKeyDown={removeOnKey}
      >
        <X size={12} />
      </button>
    </span>
  );
}

interface FilterChipRowProps extends FilterListContext {
  /** Leads the row, e.g. `View filters`. */
  readonly heading: string;
  /** The table's Filter button, which takes focus once the last chip leaves. */
  readonly filterButton: FilterButtonRef;
}

/** The strip under a table toolbar with a chip for each filter; nothing while there are none. */
export function FilterChipRow({ heading, filterButton, ...context }: FilterChipRowProps) {
  const headingId = useId();
  if (context.filters.length === 0) return null;

  function clearAll() {
    filterButton.current?.focus();
    context.onChange([]);
  }

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 border-b border-border bg-surface-subtle/60 px-3.5 py-2"
      aria-labelledby={headingId}
      role="group"
    >
      <span
        id={headingId}
        className="mr-1 text-[10px] font-bold tracking-[0.06em] text-muted-foreground uppercase"
      >
        {heading}
      </span>
      {context.filters.map((filter) => (
        <FilterChip key={filter.id} {...context} filter={filter} filterButton={filterButton} />
      ))}
      <Button
        variant="ghost"
        size="sm"
        className="h-7 px-2 text-xs text-muted-foreground"
        onClick={clearAll}
      >
        Clear all
      </Button>
    </div>
  );
}
