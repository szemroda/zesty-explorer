import {
  Check,
  ChevronsUpDown,
  CornerDownLeft,
  ListFilter,
  LoaderCircle,
  Search,
  X,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import type { CollectionField, CollectionNode, ViewFilter } from '../../domain';
import { isDateOnly } from '../../explorer-core';
import {
  describeFilter,
  filterOptions,
  isPublicationField,
  isSearchField,
  isSearchFilter,
  withFilter,
  type Condition,
  type FilterField,
  type FilterFieldGroup,
  type FilterFields,
  type FilterState,
  type MissingFields,
} from '../filter-fields';
import { matchesTerms, searchTerms } from '../picker-list';
import { suggestedNames, type RelatedName, type RelatedNameList } from '../related-names';
import { useFilterDraft, type DraftValueProps } from '../hooks/useFilterDraft';
import { cn, listNames, listText, plural } from '../lib/utils';
import { Autocomplete } from './ui/autocomplete';
import { Button } from './ui/button';
import { Checkbox, CheckboxGroup } from './ui/checkbox';
import { Combobox } from './ui/combobox';
import { Input } from './ui/input';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';

/**
 * Whether the view can tell a relationship field's items by name: their collection may be missing
 * from the tree, still being found for it, or have failed to load.
 */
export type RelatedNames =
  | { readonly kind: 'known' | 'not-in-view' | 'finding' }
  | { readonly kind: 'failed'; readonly collection: string };

interface FilterContext {
  /** Names the editor for assistive technology, e.g. `View filter`. */
  readonly label: string;
  /** The collection whose rows the filter keeps, e.g. `Articles`, used in the related-items hint. */
  readonly subject: string;
  readonly relatedNames: (field: CollectionField) => RelatedNames;
  /** The names of the items a relationship field can hold, once their collection has loaded. */
  readonly namesToSuggest: (field: CollectionField) => RelatedNameList | undefined;
  /** Says at the top of the editor what the filter affects, e.g. in a nested table. */
  readonly hint?: string | undefined;
  readonly fields: FilterFields;
  /**
   * How many rows each option would match beside the table's search and other filters, those but
   * the `edited` one; undefined while they need a collection that isn't fully loaded.
   */
  readonly countOptions: (
    field: FilterField,
    edited: ViewFilter | undefined,
  ) => OptionCounts | undefined;
}

export interface OptionCounts {
  /** Matching rows by option key. */
  readonly byOption: ReadonlyMap<string, number>;
  /** The rows counted. */
  readonly rows: number;
  /** Whether the search or other filters left out some rows. */
  readonly narrowed: boolean;
}

/** A filter context plus the filter list its controls edit. */
export interface FilterListContext extends FilterContext {
  readonly filters: readonly ViewFilter[];
  readonly onChange: (filters: readonly ViewFilter[]) => void;
  /** The collections a filter reads that couldn't load, so it may match the wrong items. */
  readonly failedFor: (filter: ViewFilter) => readonly CollectionNode[];
  /** The collections whose publication state a filter tests and that couldn't load. */
  readonly withoutPublications: (filter: ViewFilter) => readonly CollectionNode[];
}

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

/** The filter editor on its own, for a popover that is already open. Calls `onDone` once it wrote. */
export function FilterListEditor({
  filters,
  onChange,
  onDone,
  ...editor
}: FilterListContext & Pick<FilterEditorProps, 'filter' | 'field'> & { onDone: () => void }) {
  return (
    <FilterEditor
      {...editor}
      search={filters.find(isSearchFilter)}
      onSubmit={(next) => {
        if (next) onChange(withFilter(filters, next));
        else if (filters.some(isSearchFilter)) {
          onChange(filters.filter((candidate) => !isSearchFilter(candidate)));
        }
        onDone();
      }}
    />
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

  useEffect(() => {
    if (!shortcut) return;
    const openOnSlash = (event: globalThis.KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.defaultPrevented || isTyping(event.target) || !isReachable(button.current)) return;
      event.preventDefault();
      const { activeElement } = document;
      pressedFrom.current =
        activeElement instanceof HTMLElement && activeElement !== document.body
          ? activeElement
          : null;
      button.current?.scrollIntoView({ block: 'nearest' });
      setOpen(true);
    };
    document.addEventListener('keydown', openOnSlash);
    return () => document.removeEventListener('keydown', openOnSlash);
  }, [setOpen, shortcut]);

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
              {shortcut ? (
                <kbd
                  className="-mr-0.5 rounded border border-border px-1 font-mono text-[10px] text-muted-foreground"
                  aria-hidden="true"
                >
                  /
                </kbd>
              ) : null}
            </Button>
          }
        />
      }
    />
  );
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest('input, textarea, select') !== null)
  );
}

// Not on a hidden tab, and not behind a dialog, panel, or menu.
function isReachable(element: HTMLElement | null): boolean {
  if (!element || element.closest('[hidden], [inert], [aria-hidden=true]')) return false;
  return !document.querySelector(':is([role=dialog], [role=alertdialog], [role=menu])[data-open]');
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

function fieldText(field: FilterField): string {
  return field.scope ? `${field.scope} › ${field.field.label}` : field.field.label;
}

interface FilterEditorProps extends FilterContext {
  /** The table's search, which choosing "Any field" edits rather than adds to. */
  readonly search: ViewFilter | undefined;
  readonly filter?: ViewFilter | undefined;
  readonly field?: FilterField | undefined;
  /** Receives the written filter, or undefined for an emptied search. */
  readonly onSubmit: (filter: ViewFilter | undefined) => void;
}

// One filter, written as `field · condition · value`. Enter in a value input applies it.
function FilterEditor({
  label,
  subject,
  relatedNames,
  namesToSuggest,
  hint,
  fields,
  countOptions,
  search,
  filter,
  field: fixedField,
  onSubmit,
}: FilterEditorProps) {
  const [field, setField] = useState(fixedField);
  const {
    draft,
    conditions,
    condition,
    message,
    valueProps,
    submitButton,
    submit,
    chooseCondition,
    changeField,
  } = useFilterDraft(field, filter, onSubmit);

  function chooseField(next: FilterField) {
    changeField(next, isSearchField(next.field) ? search : undefined);
    setField(next);
  }

  const searches = field !== undefined && isSearchField(field.field);

  const submitLabel = !searches
    ? filter
      ? 'Update'
      : 'Add filter'
    : !search
      ? 'Search'
      : draft.value.trim()
        ? 'Update search'
        : 'Clear search';
  const names = field ? relatedNames(field.field) : undefined;
  const zuidsOnly = names !== undefined && names.kind !== 'known';
  // "is, or a related item is" needs a wider condition menu than the other conditions.
  const offersOrBelow = conditions.some((candidate) => candidate.id === 'one-of-or-below');

  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(0,1fr)] gap-3 p-3',
        condition?.id === 'between' && condition.input === 'date'
          ? 'w-[min(620px,calc(100vw-2rem))]'
          : offersOrBelow
            ? 'w-[min(580px,calc(100vw-2rem))]'
            : 'w-[min(480px,calc(100vw-2rem))]',
      )}
      role="group"
      aria-label={label}
    >
      {hint ? <p className="m-0 text-[11px] leading-snug text-muted-foreground">{hint}</p> : null}
      {/* A chip already names the field, so only the toolbar editor picks one. */}
      {fixedField ? (
        <p className="m-0 min-w-0 truncate text-sm">
          <span className="text-muted-foreground">{searches ? 'Search ' : 'Filter by '}</span>
          <strong className="font-semibold">{searches ? subject : fieldText(fixedField)}</strong>
        </p>
      ) : (
        <FieldPicker
          label={label}
          groups={fields.groups}
          missing={fields.missing}
          field={field}
          onChoose={chooseField}
        />
      )}
      {searches ? (
        <p className="-mt-1 m-0 text-[11px] leading-snug text-muted-foreground">
          Finds {subject} that hold every word, in their fields or their related items’. Use quotes
          for an &quot;exact phrase&quot;.
        </p>
      ) : null}
      {field?.scope ? (
        <p className="-mt-1 m-0 text-[11px] leading-snug text-muted-foreground">
          Keeps only {subject} with at least one matching item in{' '}
          <span className="text-foreground/80">{field.scope}</span>.
        </p>
      ) : null}
      {names && names.kind !== 'known' && condition?.input === 'text' ? (
        <p className="-mt-1 m-0 text-[11px] leading-snug text-muted-foreground">
          {names.kind === 'failed'
            ? `${names.collection} couldn’t load, so this matches ZUIDs only.`
            : names.kind === 'finding'
              ? 'Matches ZUIDs only until the view has found its related collections.'
              : 'This view doesn’t include the collection that names these items, so this matches ZUIDs only. Add that collection to the tree to match names.'}
        </p>
      ) : null}
      {condition?.id === 'not-equal' ? (
        <p className="-mt-1 m-0 text-[11px] leading-snug text-muted-foreground">
          Includes items with no value.
        </p>
      ) : null}
      {condition?.id === 'one-of-or-below' ? (
        <p className="-mt-1 m-0 text-[11px] leading-snug text-muted-foreground">
          Also keeps {subject} with a matching related item at any level below.
        </p>
      ) : null}
      {field ? (
        <div className="flex flex-wrap items-start gap-2">
          {/* A search only ever looks for text. */}
          {searches ? null : (
            <Select
              items={conditions.map((candidate) => ({
                label: candidate.label,
                value: candidate.id,
              }))}
              value={draft.condition}
              onValueChange={(next) => {
                if (next !== null) chooseCondition(next);
              }}
            >
              <SelectTrigger
                className={cn('shrink-0', offersOrBelow ? 'w-48' : 'w-32')}
                aria-label={`${label} condition`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {conditions.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id}>
                    {candidate.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <div className="min-w-0 flex-1">
            {condition ? (
              <ValueControl
                {...valueProps}
                label={label}
                field={field}
                condition={condition}
                zuidsOnly={zuidsOnly}
                namesToSuggest={namesToSuggest}
                countOptions={(counted) => countOptions(counted, filter)}
              />
            ) : null}
          </div>
          <Button ref={submitButton} type="button" className="shrink-0" onClick={submit}>
            {submitLabel}
            <CornerDownLeft className="size-3 opacity-60" aria-hidden="true" />
          </Button>
        </div>
      ) : null}
      {message ? (
        <p className="-mt-1 m-0 text-xs text-destructive" role="alert">
          {message}
        </p>
      ) : null}
    </div>
  );
}

interface FieldPickerProps {
  readonly label: string;
  readonly groups: readonly FilterFieldGroup[];
  readonly missing: readonly MissingFields[];
  readonly field: FilterField | undefined;
  readonly onChoose: (field: FilterField) => void;
}

/**
 * One group of the fields that hold every term in their label, API name, or collection path, those
 * that match by their own names first.
 */
function matchingFields(
  groups: readonly FilterFieldGroup[],
  terms: readonly string[],
): readonly FilterFieldGroup[] {
  const matches = groups.flatMap(({ items }) =>
    items.filter(({ field, scope, node }) =>
      matchesTerms(terms, [field.label, field.name, scope ?? node.name]),
    ),
  );
  const own = matches.filter(({ field }) => matchesTerms(terms, [field.label, field.name]));
  const others = matches.filter((candidate) => !own.includes(candidate));
  return matches.length > 0 ? [{ label: 'Matching fields', items: [...own, ...others] }] : [];
}

// Searchable field list for a new filter, grouped by collection; it opens as soon as it mounts.
// Enter on the empty input picks the first field, which nothing highlights until the user types.
function FieldPicker({ label, groups, missing, field, onChoose }: FieldPickerProps) {
  const highlighted = useRef<FilterField | undefined>(undefined);
  const [typed, setTyped] = useState('');
  // Choosing a field writes its name into the input, which then searches for nothing.
  const terms = field && typed === fieldText(field) ? [] : searchTerms(typed);
  return (
    <Combobox.Root
      items={groups}
      filteredItems={terms.length > 0 ? matchingFields(groups, terms) : groups}
      onInputValueChange={setTyped}
      value={field ?? null}
      onValueChange={(next) => {
        if (next) onChoose(next);
      }}
      onItemHighlighted={(next) => {
        highlighted.current = next;
      }}
      itemToStringLabel={fieldText}
      isItemEqualToValue={(left, right) => left.key === right.key}
      defaultOpen
      openOnInputClick
      autoHighlight
    >
      <Combobox.InputGroup className="relative flex items-center">
        <Combobox.Input
          render={<Input className="pr-9" />}
          autoFocus
          aria-label={`${label} field`}
          placeholder="Search fields…"
          onKeyDown={(event) => {
            const first = groups[0]?.items[0];
            if (event.key !== 'Enter' || event.currentTarget.value !== '') return;
            if (highlighted.current || !first) return;
            event.preventDefault();
            onChoose(first);
          }}
        />
        <Combobox.Trigger
          className="absolute right-1 inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-surface-menu-hover hover:text-foreground"
          aria-label="Show fields"
        >
          <ChevronsUpDown size={14} />
        </Combobox.Trigger>
      </Combobox.InputGroup>
      <Combobox.Portal>
        <Combobox.Positioner className="isolate z-50" sideOffset={4}>
          <Combobox.Popup className="flex max-h-[min(22rem,var(--available-height))] w-[var(--anchor-width)] flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-xl">
            <Combobox.Empty>
              <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                No fields match.
              </div>
            </Combobox.Empty>
            <Combobox.List className="min-h-0 overflow-y-auto px-1 pb-1 outline-none">
              {(group: FilterFieldGroup) => (
                <Combobox.Group key={group.label} items={group.items} className="pb-1">
                  <Combobox.GroupLabel className="sticky top-0 z-1 bg-popover px-2 pt-2 pb-1 text-[10px] font-bold tracking-[0.06em] text-muted-foreground uppercase">
                    {group.label}
                  </Combobox.GroupLabel>
                  <Combobox.Collection>
                    {(candidate: FilterField) => (
                      <Combobox.Item
                        key={candidate.key}
                        value={candidate}
                        className="flex cursor-pointer scroll-mt-7 items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none data-highlighted:bg-surface-menu-hover"
                      >
                        <span className="flex size-3.5 shrink-0 items-center justify-center text-primary">
                          <Combobox.ItemIndicator className="flex">
                            <Check size={13} />
                          </Combobox.ItemIndicator>
                        </span>
                        <span className="min-w-0 flex-1 wrap-anywhere">
                          {terms.length > 0 && candidate.scope ? (
                            <span className="text-muted-foreground">{candidate.scope} › </span>
                          ) : null}
                          {candidate.field.label}
                        </span>
                        {isSearchField(candidate.field) ? (
                          <Search
                            size={12}
                            className="shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                        ) : (
                          <span className="shrink-0 text-[10px] text-muted-foreground">
                            {candidate.field.options?.length ? 'options' : candidate.field.kind}
                          </span>
                        )}
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
            <MissingFieldsNote missing={missing} />
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

// Names the collections whose fields the list lacks for now.
function MissingFieldsNote({ missing }: Pick<FieldPickerProps, 'missing'>) {
  const loading = missing.filter(({ failed }) => !failed);
  const failed = missing.filter((collection) => collection.failed);
  if (missing.length === 0) return null;
  return (
    <div
      className="grid gap-1 border-t border-border px-3 py-2 text-xs text-muted-foreground"
      role="status"
    >
      {loading.length > 0 ? (
        <span className="flex items-center gap-1.5">
          <LoaderCircle
            size={12}
            className="shrink-0 motion-safe:animate-spin"
            aria-hidden="true"
          />
          Loading the fields of {listNames(loading)}…
        </span>
      ) : null}
      {failed.length > 0 ? (
        <span className="text-warning-foreground">
          {listNames(failed)} couldn’t load, so {failed.length === 1 ? 'its' : 'their'} fields are
          missing.
        </span>
      ) : null}
    </div>
  );
}

interface ValueControlProps extends DraftValueProps {
  readonly label: string;
  readonly field: FilterField;
  readonly condition: Condition;
  /** The view lacks the collection that names the related items this field holds. */
  readonly zuidsOnly: boolean;
  readonly namesToSuggest: FilterContext['namesToSuggest'];
  readonly countOptions: (field: FilterField) => OptionCounts | undefined;
}

function valuePlaceholder(condition: Condition, zuidsOnly: boolean, { field }: FilterField) {
  if (condition.input === 'number') return 'Number';
  if (isSearchField(field)) return 'Text to find';
  if (field.kind !== 'relationship') return 'Value';
  return zuidsOnly ? 'ZUID' : 'Name or ZUID';
}

/** The value input(s) a condition needs: text, number, date, a range, or option checkboxes. */
function ValueControl({
  label,
  field,
  condition,
  zuidsOnly,
  namesToSuggest,
  draft,
  problemInput,
  countOptions,
  controlRef,
  upperRef,
  onChange,
  onKeyDown,
}: ValueControlProps) {
  const optionIdPrefix = useId();
  const invalid = problemInput === 'value' || undefined;
  if (condition.input === 'none') return null;
  if (condition.input === 'options') {
    // Counts read item content, which doesn't hold the publication state.
    const counts = isPublicationField(field.field) ? undefined : countOptions(field);
    return (
      <div className="grid gap-1">
        <CheckboxGroup
          aria-label={`${label} value`}
          aria-invalid={invalid}
          className="grid max-h-52 auto-rows-max overflow-y-auto rounded-lg border border-input bg-input/30 p-1 aria-invalid:border-destructive/60"
          value={[...draft.options]}
          onValueChange={(options) => onChange({ options })}
          onKeyDown={onKeyDown}
        >
          {filterOptions(field.field).map((option, index) => {
            const count = counts?.byOption.get(option.key);
            return (
              <label
                key={option.key}
                className="flex min-h-7 cursor-pointer items-center gap-2 rounded-md px-2 py-0.5 text-sm hover:bg-surface-menu-hover has-focus-visible:bg-surface-menu-hover"
              >
                <Checkbox
                  ref={index === 0 ? controlRef : undefined}
                  value={option.key}
                  aria-labelledby={`${optionIdPrefix}-${index}`}
                />
                {/* Names the checkbox in one phrase, e.g. `In review (12)`. */}
                <span id={`${optionIdPrefix}-${index}`} className="sr-only">
                  {count === undefined ? option.label : `${option.label} (${count})`}
                </span>
                <span className="min-w-0 flex-1 wrap-anywhere" aria-hidden="true">
                  {option.label}
                </span>
                {count === undefined ? null : (
                  <span
                    className={`text-[11px] tabular-nums ${count === 0 ? 'text-muted-foreground/70' : 'text-foreground/80'}`}
                    aria-hidden="true"
                  >
                    {count}
                  </span>
                )}
              </label>
            );
          })}
        </CheckboxGroup>
        {counts ? (
          <span className="px-1 text-[10px] text-muted-foreground">
            Of{' '}
            {counts.narrowed
              ? plural(counts.rows, 'filtered item', 'filtered items')
              : plural(counts.rows, 'item', 'items')}
          </span>
        ) : null}
      </div>
    );
  }
  // A date picker cannot show a timestamp, e.g. from an older link, so that edits as text.
  const operands = condition.id === 'between' ? [draft.value, draft.upper] : [draft.value];
  const datePicker =
    condition.input === 'date' &&
    operands.every((operand) => operand === '' || isDateOnly(operand));
  const type = datePicker ? 'date' : 'text';
  const inputMode = condition.input === 'number' ? 'decimal' : undefined;
  if (condition.id === 'between') {
    return (
      <div className="flex items-center gap-1.5">
        <Input
          ref={controlRef}
          type={type}
          inputMode={inputMode}
          aria-label={`${label} lower value`}
          aria-invalid={invalid}
          placeholder="From"
          value={draft.value}
          onChange={(event) => onChange({ value: event.target.value })}
          onKeyDown={onKeyDown}
        />
        <span className="text-xs text-muted-foreground">and</span>
        <Input
          ref={upperRef}
          type={type}
          inputMode={inputMode}
          aria-label={`${label} upper value`}
          aria-invalid={problemInput === 'upper' || undefined}
          placeholder="To"
          value={draft.upper}
          onChange={(event) => onChange({ upper: event.target.value })}
          onKeyDown={onKeyDown}
        />
      </div>
    );
  }
  const inputProps = {
    ref: controlRef,
    type,
    inputMode,
    'aria-label': `${label} value`,
    'aria-invalid': invalid,
    placeholder: valuePlaceholder(condition, zuidsOnly, field),
    onKeyDown,
  } as const;
  // Only a whole name can match these conditions, so they suggest the names there are.
  const takesName = condition.id === 'equals' || condition.id === 'not-equal';
  if (takesName && field.field.kind === 'relationship') {
    return (
      <NameInput
        {...inputProps}
        nameList={namesToSuggest(field.field)}
        value={draft.value}
        onValueChange={(value) => onChange({ value })}
      />
    );
  }
  return (
    <Input
      {...inputProps}
      value={draft.value}
      onChange={(event) => onChange({ value: event.target.value })}
    />
  );
}

const suggestionLimit = 8;

interface NameInputProps extends Omit<ComponentProps<typeof Input>, 'onChange'> {
  /** Undefined until the related items have loaded. */
  readonly nameList: RelatedNameList | undefined;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
}

/**
 * Suggests the names of related items under the value input. Any text is taken: Enter submits
 * what was typed, unless the arrow keys chose a suggestion, which it then fills in.
 */
function NameInput({ nameList, value, onValueChange, onKeyDown, ...props }: NameInputProps) {
  const chosen = useRef<RelatedName | undefined>(undefined);
  const suggestions = nameList ? suggestedNames(nameList, value, suggestionLimit) : [];
  return (
    <Autocomplete.Root
      items={suggestions}
      mode="none"
      value={value}
      onValueChange={onValueChange}
      onItemHighlighted={(next) => {
        chosen.current = next;
      }}
      itemToStringValue={({ name }) => name}
      highlightItemOnHover={false}
      openOnInputClick
    >
      <Autocomplete.Input
        {...props}
        render={<Input />}
        onKeyDown={(event) => {
          // With no suggestions open, Escape closes the editor rather than emptying the input.
          if (event.key === 'Escape' && event.currentTarget.ariaExpanded !== 'true') {
            event.preventBaseUIHandler();
          }
          if (event.key !== 'Enter' || !chosen.current) onKeyDown?.(event);
        }}
      />
      {nameList && value.trim() !== '' && !nameList.recognizes(value) ? (
        <p
          className="mx-1 mt-1.5 mb-0 text-[11px] leading-snug text-muted-foreground"
          role="status"
        >
          No exact name found. Choose a suggestion or try “contains”.
        </p>
      ) : null}
      <Autocomplete.Portal>
        <Autocomplete.Positioner className="isolate z-50" sideOffset={4}>
          <Autocomplete.Popup className="max-h-56 w-[var(--anchor-width)] overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl data-empty:hidden">
            <Autocomplete.List className="outline-none">
              {(suggestion: RelatedName) => (
                <Autocomplete.Item
                  key={suggestion.name}
                  value={suggestion}
                  className="flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm outline-none select-none hover:bg-surface-menu-hover data-highlighted:bg-surface-menu-hover"
                >
                  <span className="min-w-0 flex-1 truncate">{suggestion.name}</span>
                  {suggestion.itemCount > 1 ? (
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {plural(suggestion.itemCount, 'item', 'items')}
                    </span>
                  ) : null}
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}
