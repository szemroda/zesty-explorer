import { Check, SlidersHorizontal } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  columnsMenuAttribute,
  showDefaultColumns,
  type ContentTableInstance,
} from '../content-table-model';
import type { ContentItemColumn } from '../content-item-presentation';
import { matchesTerms, searchTerms } from '../picker-list';
import { Button } from './ui/button';
import { Combobox } from './ui/combobox';
import { Input } from './ui/input';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';

interface ColumnGroup {
  readonly label: string;
  readonly items: readonly ContentItemColumn[];
}

interface ContentColumnsMenuProps {
  readonly table: ContentTableInstance;
  readonly columns: readonly ContentItemColumn[];
  readonly label: string;
}

/** Toolbar button that chooses which columns a table shows. Its search finds a column by its label or API name. */
export function ContentColumnsMenu({ table, columns, label }: ContentColumnsMenuProps) {
  const search = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState('');
  const terms = searchTerms(typed);
  const visibility = table.state.columnVisibility;
  const shown = columns.filter(({ id }) => visibility[id] !== false);
  const content = columns.filter(({ technical }) => !technical);
  const groups: readonly ColumnGroup[] = [
    { label: 'Content', items: content },
    { label: 'Technical metadata', items: columns.filter(({ technical }) => technical) },
  ];
  const matching = groups
    .map((group) => ({
      ...group,
      items: group.items.filter(({ id, label }) => matchesTerms(terms, [label, id])),
    }))
    .filter(({ items }) => items.length > 0);

  function show(next: readonly ContentItemColumn[]) {
    const ids = new Set(next.map(({ id }) => id));
    table.setColumnVisibility(Object.fromEntries(columns.map(({ id }) => [id, ids.has(id)])));
  }

  return (
    <Popover onOpenChange={() => setTyped('')}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-label={label}
            {...{ [columnsMenuAttribute]: '' }}
          >
            <SlidersHorizontal size={14} /> Columns
          </Button>
        }
      />
      <PopoverContent
        align="end"
        aria-label={label}
        initialFocus={search}
        className="flex max-h-[min(34rem,var(--available-height))] w-[19rem] flex-col overflow-hidden"
      >
        <Combobox.Root
          inline
          open
          multiple
          autoHighlight
          items={groups}
          filteredItems={matching}
          onInputValueChange={(next, details) => {
            // Choosing a column keeps the search, so several of its matches can be toggled.
            if (details.reason === 'input-clear') details.cancel();
            else setTyped(next);
          }}
          value={shown}
          onValueChange={show}
          itemToStringLabel={(column: ContentItemColumn) => column.label}
          isItemEqualToValue={(left: ContentItemColumn, right: ContentItemColumn) =>
            left.id === right.id
          }
        >
          <div className="border-b border-border p-2">
            <Combobox.Input
              ref={search}
              render={<Input className="h-8" />}
              aria-label="Search columns"
              placeholder="Search columns…"
            />
          </div>
          <Combobox.Empty>
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              No columns match.
            </div>
          </Combobox.Empty>
          <Combobox.List className="min-h-0 overflow-y-auto px-1 pb-1 outline-none data-empty:hidden">
            {(group: ColumnGroup) => (
              <Combobox.Group key={group.label} items={group.items}>
                <Combobox.GroupLabel className="sticky top-0 z-1 bg-popover px-2 pt-2.5 pb-1 text-[10px] font-bold tracking-[0.06em] text-muted-foreground uppercase">
                  {group.label}
                </Combobox.GroupLabel>
                <Combobox.Collection>
                  {(column: ContentItemColumn) => (
                    <Combobox.Item
                      key={column.id}
                      value={column}
                      className="group/column flex min-h-8 scroll-mt-8 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1 text-xs outline-none select-none data-highlighted:bg-surface-menu-hover"
                    >
                      <span
                        aria-hidden="true"
                        className="inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input bg-surface-control text-primary-foreground group-data-selected/column:border-primary group-data-selected/column:bg-primary"
                      >
                        <Combobox.ItemIndicator className="flex">
                          <Check size={11} strokeWidth={3} />
                        </Combobox.ItemIndicator>
                      </span>
                      <span className="min-w-0 wrap-anywhere">{column.label}</span>
                    </Combobox.Item>
                  )}
                </Combobox.Collection>
              </Combobox.Group>
            )}
          </Combobox.List>
        </Combobox.Root>
        <div className="flex gap-1 border-t border-border p-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 text-xs"
            onClick={() => show([...shown, ...content])}
          >
            Show all content
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto h-8 text-xs"
            onClick={() => showDefaultColumns(table, columns)}
          >
            Reset to default
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
